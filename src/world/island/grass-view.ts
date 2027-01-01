import { BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { abs, attribute, float, max, mix, normalize, positionGeometry, select, sin, smoothstep, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import { wetness } from '../../render/materials/wet';
import type { Vec3 } from '../../core/math';
import type { LandTextures } from '../../render/materials/land';
import { eyeOnMap, sunThrough, windForce, windTime } from '../../render/materials/trees';
import { NEAR_LAYER } from '../../render/world-place';
import type { NightLights } from '../../render/night';
import { plantBed, STRIDE, type Beds } from './grass';
import type { Land } from './land';

type Vec3Node = Node<'vec3'>;

/** Milliseconds per frame for planting new beds. */
const BUDGET = 0.8;

/** Grass around the camera, planted while driving. */
export class GrassView {
  readonly mesh: Mesh;
  private readonly buffer: InstancedInterleavedBuffer;
  /** Which bed lies in each slot. */
  private readonly slots: string[];
  private readonly across: number;
  /** Tufts in each bed: fewer on slower machines. */
  private tufts: number;

  constructor(
    private readonly land: Land,
    private readonly beds: Beds,
    maps: LandTextures,
    night: NightLights,
  ) {
    this.across = beds.reach * 2 + 1;
    this.tufts = beds.tufts;
    this.slots = new Array(this.across ** 2).fill('');
    this.buffer = new InstancedInterleavedBuffer(new Float32Array(this.across ** 2 * beds.tufts * STRIDE), STRIDE, 1);
    this.buffer.setUsage(DynamicDrawUsage);
    const geometry = tuft(beds.blades, beds.joints);
    geometry.setAttribute('place', new InterleavedBufferAttribute(this.buffer, 4, 0));
    geometry.setAttribute('look', new InterleavedBufferAttribute(this.buffer, 4, 4));
    geometry.instanceCount = this.across ** 2 * beds.tufts;
    this.mesh = new Mesh(geometry, this.createMaterial(maps, night));
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    // Too small to see in a mirror.
    this.mesh.layers.set(NEAR_LAYER);
  }

  /** Plants only a share of the grass. */
  thin(share: number): void {
    this.tufts = Math.round(this.beds.tufts * share);
    this.slots.fill('');
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.across ** 2 * this.tufts;
    this.mesh.visible = this.tufts > 0;
  }

  /** Plants what came into reach. `all` ignores the time that takes. */
  update(eye: Vec3, all = false): void {
    const { across, tufts } = this;
    if (tufts === 0) return;
    const { size, reach } = this.beds;
    const [ci, cj] = [Math.floor(eye.x / size), Math.floor(eye.z / size)];
    const started = performance.now();
    this.buffer.clearUpdateRanges();
    // From the middle outward, so that the nearest grass comes first.
    for (let ring = 0; ring <= reach; ring++) {
      for (let j = cj - ring; j <= cj + ring; j++) {
        for (let i = ci - ring; i <= ci + ring; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== ring) continue;
          // Each square always goes into the same slot, and pushes out the one that left on the other side.
          const slot = (((j % across) + across) % across) * across + (((i % across) + across) % across);
          const key = `${i}/${j}`;
          if (this.slots[slot] === key) continue;
          if (!all && performance.now() - started > BUDGET) return;
          this.slots[slot] = key;
          const start = slot * tufts * STRIDE;
          const array = this.buffer.array as Float32Array;
          const count = plantBed(this.land, { ...this.beds, tufts }, i, j, array, start);
          // Empty places keep a size of zero.
          for (let k = count; k < tufts; k++) array[start + k * STRIDE + 3] = 0;
          this.buffer.addUpdateRange(start, tufts * STRIDE);
          this.buffer.needsUpdate = true;
        }
      }
    }
  }

  private createMaterial(maps: LandTextures, night: NightLights): MeshStandardNodeMaterial {
    const place = attribute<'vec4'>('place', 'vec4');
    const look = attribute<'vec4'>('look', 'vec4');
    // How far up its blade a point is, and a number for each blade.
    const blade = attribute<'vec2'>('blade', 'vec2');
    const kind = look.z;
    const is = (k: number) => select(abs(kind.sub(k)).lessThan(0.5), 1, 0) as unknown as Node<'float'>;

    const material = new MeshStandardNodeMaterial({ roughness: 0.85, side: DoubleSide });
    material.name = 'grass';
    const wide = mix(float(1), float(2.6), is(4).add(is(5)));
    const p = positionGeometry.mul(vec3(wide, float(1).add(is(5).mul(1.6)), wide));
    const turned = vec3(p.x.mul(look.y).add(p.z.mul(look.x)), p.y, p.z.mul(look.y).sub(p.x.mul(look.x)));
    // Thinner with distance: each tuft gives up at a distance of its own.
    const away = vec2(place.x.sub(eyeOnMap.x), place.z.sub(eyeOnMap.z)).length();
    const limit = float(this.beds.reach * this.beds.size - 1).mul(look.w.mul(0.7).add(0.3));
    const size = place.w.mul(smoothstep(limit, limit.mul(0.82), away));
    const gust = sin(windTime.mul(1.7).add(place.x.mul(0.21)).add(place.z.mul(0.16))).mul(0.6).add(sin(windTime.mul(3.9).add(place.x.mul(0.9)).add(blade.y)).mul(0.4));
    const lean = vec3(gust.add(0.5).mul(0.11), 0, gust.mul(0.05)).mul(windForce.min(2.6)).mul(blade.x.mul(blade.x));
    material.positionNode = turned.add(lean).mul(size).add(place.xyz);

    const root = [[0.022, 0.042, 0.01], [0.1, 0.074, 0.032], [0.17, 0.12, 0.04], [0.05, 0.062, 0.03], [0.02, 0.034, 0.012], [0.03, 0.045, 0.012], [0.032, 0.058, 0.014]] as const;
    const tip = [[0.135, 0.215, 0.045], [0.38, 0.29, 0.13], [0.55, 0.4, 0.15], [0.22, 0.12, 0.42], [0.07, 0.125, 0.03], [0.12, 0.185, 0.04], [0.12, 0.17, 0.05]] as const;
    const pick = (list: readonly (readonly [number, number, number])[]) => {
      let out = vec3(...list[0]!) as unknown as Vec3Node;
      list.forEach((color, k) => k > 0 && (out = mix(out, vec3(...color), is(k)) as unknown as Vec3Node));
      return out;
    };
    const up = varying(blade.x);
    // Purple only at the top of lavender. Petals sit on the ends of a few blades of the flowers.
    const [low, high] = [varying(pick(root)), varying(pick(tip))];
    const shadeOf = varying(look.w.mul(0.5).add(blade.y.mul(0.04).fract()).add(0.72));
    const petal = varying(is(6).mul(select(blade.y.lessThan(3.5), 1, 0) as unknown as Node<'float'>));
    const bloom = varying(select(look.w.lessThan(0.33), vec3(0.62, 0.05, 0.02), select(look.w.lessThan(0.66), vec3(0.62, 0.44, 0.04), vec3(0.6, 0.6, 0.56))));
    const patch = texture(maps.noise, varying(place.xz.add(0.5)).div(48)).r.sub(0.5).mul(0.7).add(1);
    const green = mix(low, high, smoothstep(0, 0.95, up)).mul(shadeOf).mul(patch);
    const color = mix(green, bloom as unknown as Vec3Node, petal.mul(smoothstep(0.72, 0.8, up))).mul(wetness.mul(0.2).oneMinus()).toVar() as unknown as Vec3Node;
    material.colorNode = color;
    material.roughnessNode = wetness.mul(-0.4).add(0.85);
    material.aoNode = smoothstep(-0.2, 0.7, up);
    // Lit like the ground it stands on, so that a meadow has one tone and not a thousand.
    const side = varying(vec3(look.y, 0, look.x.negate()));
    material.normalNode = transformNormalToView(normalize(vec3(0, 1, 0).add(side.mul(0.28))));
    const through = max(sunThrough.toward.y, 0.2).mul(0.1).mul(up);
    material.emissiveNode = night.shine(color, { toCar: 0.4 }).add(color.mul(sunThrough.light).mul(through).div(Math.PI));
    return material;
  }
}

/** A handful of bent blades around the middle. */
function tuft(count: number, joints: number): InstancedBufferGeometry {
  const positions: number[] = [];
  const blades: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < count; b++) {
    const angle = b * 2.39996;
    const far = 0.025 + 0.11 * Math.sqrt(b / count);
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const tall = 0.3 * (0.72 + 0.5 * ((b * 0.618) % 1));
    const lean = 0.35 + 0.35 * ((b * 0.37) % 1);
    const first = positions.length / 3;
    const steps = joints ? [0, 0.55, 1] : [0, 1];
    steps.forEach((t, i) => {
      const half = 0.0185 * (joints ? 1 : 1.3) * (1 - t * t * 0.9);
      const out = far + lean * tall * t * t;
      for (const s of i === steps.length - 1 ? [0] : [-1, 1]) {
        positions.push(dx * out - dz * half * s, tall * (t - 0.18 * t * t), dz * out + dx * half * s);
        normals.push(0, 1, 0);
        blades.push(t, b);
      }
    });
    for (let i = 0; i < joints; i++) index.push(first + i * 2, first + i * 2 + 1, first + i * 2 + 2, first + i * 2 + 1, first + i * 2 + 3, first + i * 2 + 2);
    index.push(first + joints * 2, first + joints * 2 + 1, first + joints * 2 + 2);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute('blade', new BufferAttribute(new Float32Array(blades), 2));
  geometry.setIndex(index);
  return geometry;
}
