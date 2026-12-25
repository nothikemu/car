import { BufferAttribute, DynamicDrawUsage, Frustum, Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Sphere, Vector3, type Material, type PerspectiveCamera } from 'three/webgpu';
import type { Vec3 } from '../../core/math';
import type { NightLights } from '../../render/night';
import { createTreeCardMaterial, createTreeMaterial, treeLimits, type TreeTextures } from '../../render/materials/trees';
import { SHADOW_LAYER } from '../sky';
import { KINDS, type Forest } from './forest';
import type { TreeModels, TreeShape } from './trees-model';

const BUSH = KINDS.indexOf('bush');
/** Trees in the distance are drawn in blocks of this size, in meters, and up to this far away. */
const BLOCK = 512;
const FARTHEST = 3000;
/** Distances at which the finer model and then the lighter one give way, with everything turned up. */
const NEAR = 48;
const MIDDLE = 165;
/** Behind the camera, trees this close are drawn as well, for the mirrors. */
const ALL_AROUND = 48;
/** How far from the camera trees throw shadows, in meters. */
const SHADES = 235;

/** Room for so many trees of one kind in each form. */
const MOST = [110, 1100] as const;
const MOST_SHADOWS = 3600;

/** Trees of one kind in one form, refilled as the camera moves. */
class Crowd {
  readonly mesh: Mesh;
  count = 0;
  private readonly place: InstancedBufferAttribute;
  private readonly look: InstancedBufferAttribute;
  private readonly half: InstancedBufferAttribute | undefined;

  constructor(geometry: InstancedBufferGeometry, material: Material, readonly most: number, asCards: boolean) {
    this.place = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    this.look = new InstancedBufferAttribute(new Float32Array(most * 4), 4);
    this.place.setUsage(DynamicDrawUsage);
    this.look.setUsage(DynamicDrawUsage);
    geometry.setAttribute('place', this.place);
    geometry.setAttribute('look', this.look);
    if (asCards) {
      this.half = new InstancedBufferAttribute(new Float32Array(most), 1);
      this.half.setUsage(DynamicDrawUsage);
      geometry.setAttribute('extent', this.half);
    }
    geometry.instanceCount = 0;
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  add(x: number, y: number, z: number, scale: number, a: number, b: number, c: number, d: number, half = 0): void {
    if (this.count >= this.most) return;
    const k = this.count++ * 4;
    const [place, look] = [this.place.array, this.look.array];
    [place[k], place[k + 1], place[k + 2], place[k + 3]] = [x, y, z, scale];
    [look[k], look[k + 1], look[k + 2], look[k + 3]] = [a, b, c, d];
    if (this.half) this.half.array[k / 4] = half;
  }

  /** Hands the trees added since the last time to the graphics card. */
  send(): void {
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    for (const attribute of [this.place, this.look, this.half]) {
      if (!attribute) continue;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

/** Draws the forest: models close by, pictures farther away, and cards that only throw shadows. */
export class ForestView {
  readonly group = new Group();
  private readonly crowds: [Crowd, Crowd][];
  private readonly shadows: Crowd;
  private readonly blocks: { mesh: Mesh; x: number; z: number }[] = [];
  private readonly frustum = new Frustum();
  private farthest = FARTHEST;
  private readonly ball = new Sphere();

  constructor(
    private readonly forest: Forest,
    private readonly models: TreeModels,
    maps: TreeTextures,
    night: NightLights,
  ) {
    this.group.name = 'forest';
    const near = [createTreeMaterial(maps, night, 0), createTreeMaterial(maps, night, 1)] as const;
    this.crowds = KINDS.map((kind) => {
      const { lods } = models.trees[kind]!;
      return [0, 1].map((level) => {
        const crowd = new Crowd(toGeometry(lods[level]!), near[level]!, MOST[level]!, false);
        crowd.mesh.receiveShadow = true;
        this.group.add(crowd.mesh);
        return crowd;
      }) as [Crowd, Crowd];
    });

    const cards = createTreeCardMaterial(maps, night, KINDS.length, models.rises, false);
    this.addBlocks(cards);

    this.shadows = new Crowd(card(), createTreeCardMaterial(maps, night, KINDS.length, models.rises, true), MOST_SHADOWS, true);
    this.shadows.mesh.castShadow = true;
    this.shadows.mesh.layers.set(SHADOW_LAYER);
    this.group.add(this.shadows.mesh);
  }

  /** Shares of the full distances: for models, and for trees at all. */
  setReach(models: number, all: number): void {
    treeLimits.near.value = NEAR * models;
    treeLimits.middle.value = MIDDLE * models;
    this.farthest = FARTHEST * all;
  }

  /** Every tree except bushes as a picture, in blocks that never change. */
  private addBlocks(material: Material): void {
    const { forest, models } = this;
    const blocks = new Map<string, number[]>();
    for (let k = 0; k < forest.count; k++) {
      if (forest.kind[k] === BUSH) continue;
      const key = `${Math.floor(forest.x[k]! / BLOCK)}/${Math.floor(forest.z[k]! / BLOCK)}`;
      const list = blocks.get(key);
      if (list) list.push(k);
      else blocks.set(key, [k]);
    }
    for (const [key, trees] of blocks) {
      const [bx, bz] = key.split('/').map((v) => (Number(v) + 0.5) * BLOCK) as [number, number];
      const geometry = card();
      const [place, look, half] = [new Float32Array(trees.length * 4), new Float32Array(trees.length * 4), new Float32Array(trees.length)];
      let [low, high] = [Infinity, -Infinity];
      trees.forEach((k, i) => {
        const model = models.trees[KINDS[forest.kind[k]!]!]!;
        place.set([forest.x[k]!, forest.y[k]!, forest.z[k]!, forest.scale[k]!], i * 4);
        look.set([forest.turn[k]!, forest.tint[k]!, forest.kind[k]!, model.middle], i * 4);
        half[i] = model.half;
        low = Math.min(low, forest.y[k]!);
        high = Math.max(high, forest.y[k]! + 20);
      });
      geometry.setAttribute('place', new InstancedBufferAttribute(place, 4));
      geometry.setAttribute('look', new InstancedBufferAttribute(look, 4));
      geometry.setAttribute('extent', new InstancedBufferAttribute(half, 1));
      geometry.instanceCount = trees.length;
      geometry.boundingSphere = new Sphere(new Vector3(bx, (low + high) / 2, bz), Math.hypot(BLOCK / Math.SQRT2 + 10, (high - low) / 2));
      const mesh = new Mesh(geometry, material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.blocks.push({ mesh, x: bx, z: bz });
    }
  }

  /** Picks the trees around the camera. `eye` is in world meters, `shift` the way from there to the renderer's coordinates. */
  update(eye: Vec3, camera: PerspectiveCamera, shift: { x: number; z: number }): void {
    const { forest, models, crowds, shadows, frustum, ball } = this;
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    for (const pair of crowds) for (const crowd of pair) crowd.count = 0;
    shadows.count = 0;
    const [near, middle] = [treeLimits.near.value + 3, treeLimits.middle.value];
    const reach = Math.max(middle, SHADES);
    forest.around(eye.x, eye.z, reach, (k) => {
      const [x, y, z, scale, kind] = [forest.x[k]!, forest.y[k]!, forest.z[k]!, forest.scale[k]!, forest.kind[k]!];
      const away = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
      if (away > reach) return;
      const model = models.trees[KINDS[kind]!]!;
      const [turn, tint] = [forest.turn[k]!, forest.tint[k]!];
      if (away < SHADES) shadows.add(x, y, z, scale, turn, tint, kind, model.middle, model.half);
      if (away > middle || (kind === BUSH && away > middle * 0.7)) return;
      if (away > ALL_AROUND) {
        ball.center.set(x + shift.x, y + model.middle * scale, z + shift.z);
        ball.radius = model.half * scale;
        if (!frustum.intersectsSphere(ball)) return;
      }
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      if (away < near) crowds[kind]![0].add(x, y, z, scale, s, c, tint, 0);
      if (away > near - 8) crowds[kind]![1].add(x, y, z, scale, s, c, tint, 0);
    });
    for (const pair of crowds) for (const crowd of pair) crowd.send();
    shadows.send();
    for (const { mesh, x, z } of this.blocks) mesh.visible = Math.hypot(x - eye.x, z - eye.z) < this.farthest;
  }
}

function toGeometry({ position, normal, uv, extra, index }: TreeShape): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setAttribute('extra', new BufferAttribute(extra, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** A square from -1 to 1 that the shader turns and places. */
function card(): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
  geometry.setIndex([0, 1, 2, 1, 3, 2]);
  return geometry;
}
