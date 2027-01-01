import { AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, SphereGeometry, type Material, type Texture } from 'three/webgpu';
import { cameraPosition, float, max, positionWorld, smoothstep, uv, vec3 } from 'three/tsl';
import { uniform } from '../../render/uniforms';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../../core/math';
import { createPaintedMaterial, createRoofMaterial, createWallMaterial } from '../../render/materials/buildings';
import { gather } from '../../render/gather';
import { still } from '../../render/still';
import type { NightLights } from '../../render/night';
import { NEAR_LAYER } from '../../render/world-place';
import type { Obstacle } from '../../sim/ground';
import type { Land } from './land';
import { createPiles, Mason, type Pile, type Piles } from './mason';

/** Buildings within one square of this size are drawn together, and their small parts within a block. */
const SQUARE = 450;
const BLOCK = 150;
/** Balconies and awnings are drawn up to this far away, in meters. */
const DETAILS = 210;
/** Turns of a wind turbine and of the lighthouse's lamp, in radians per second. */
const WIND_SPEED = 1.15;
const BEAM_SPEED = 0.62;

/** Every building of the island: houses in blocks, and the parts that move. */
export class TownView {
  readonly group = new Group();
  private readonly details: { mesh: Mesh; x: number; z: number }[] = [];
  private readonly rotors: Group[] = [];
  private readonly beams: Group[] = [];
  private readonly blink = uniform(0);
  private time = 0;

  constructor(land: Land, noise: Texture, private readonly night: NightLights) {
    this.group.name = 'town';
    const materials: Record<keyof Piles, Material> = {
      walls: createWallMaterial(noise, night),
      roofs: createRoofMaterial(noise, night),
      painted: createPaintedMaterial(night),
      detail: createPaintedMaterial(night),
    };
    const mason = new Mason();
    const blocks = new Map<string, Piles>();
    for (const place of land.data.places) {
      const key = `${Math.floor(place.x / BLOCK)}/${Math.floor(place.z / BLOCK)}`;
      let piles = blocks.get(key);
      if (!piles) blocks.set(key, (piles = createPiles()));
      const [ox, oz] = originOf(key);
      mason.build(place, piles, ox, oz);
    }
    const near = new Group();
    for (const [key, piles] of blocks) {
      const [ox, oz] = originOf(key);
      for (const name of ['walls', 'roofs', 'painted', 'detail'] as const) {
        const pile = piles[name];
        if (pile.index.length === 0) continue;
        const mesh = new Mesh(toGeometry(pile), materials[name]);
        mesh.position.set(ox, 0, oz);
        mesh.receiveShadow = true;
        mesh.castShadow = name !== 'detail';
        if (name !== 'detail') this.group.add(mesh);
        else {
          near.add(mesh);
          mesh.layers.set(NEAR_LAYER);
          this.details.push({ mesh, x: ox + BLOCK / 2, z: oz + BLOCK / 2 });
        }
      }
    }
    gather(this.group, SQUARE);
    this.group.add(near);
    still(this.group);
    for (const extra of mason.extras) {
      const part = extra.kind === 'rotor' ? this.rotor() : extra.kind === 'beacon' ? this.beacon() : this.warning();
      part.position.set(extra.x, extra.y, extra.z);
      part.rotation.y = extra.heading;
      this.group.add(part);
    }
    land.solid.push(wallsOf(mason.solid));
  }

  update(eye: Vec3, dt: number): void {
    this.time += dt;
    for (const { mesh, x, z } of this.details) mesh.visible = Math.hypot(x - eye.x, z - eye.z) < DETAILS;
    this.rotors.forEach((rotor, i) => (rotor.rotation.z = this.time * WIND_SPEED * (1 + 0.06 * Math.sin(i * 2.4)) + i * 0.7));
    for (const beam of this.beams) {
      beam.rotation.y = this.time * BEAM_SPEED;
      beam.visible = this.night.on.value > 0.5;
    }
    this.blink.value = Math.max(0, Math.sin(this.time * 2.6)) ** 3;
  }

  private rotor(): Group {
    const white = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.62, 0.62, 0.6), roughness: 0.4 });
    white.colorNode = vec3(0.62, 0.62, 0.6);
    const blade = new BoxGeometry(1, 31, 0.28, 1, 8).translate(0, 16.2, 0);
    // Broad near the hub, narrow at the tip, and twisted along the way.
    const at = blade.getAttribute('position') as BufferAttribute;
    for (let i = 0; i < at.count; i++) {
      const t = (at.getY(i) - 0.7) / 31;
      const wide = (0.75 + 2.3 * Math.min(t * 7, 1) * (1 - t)) * at.getX(i) * 1.25;
      const twist = 0.5 * (1 - t);
      at.setXYZ(i, wide * Math.cos(twist) - at.getZ(i) * Math.sin(twist), at.getY(i), wide * Math.sin(twist) + at.getZ(i) * Math.cos(twist));
    }
    blade.computeVertexNormals();
    const hub = new SphereGeometry(1.35, 14, 10);
    const all = mergeGeometries([0, 1, 2].map((k) => blade.clone().rotateZ((k * 2 * Math.PI) / 3)).concat(hub.toNonIndexed() as never).map((g) => (g.index ? g.toNonIndexed() : g)))!;
    const mesh = new Mesh(all, white);
    mesh.castShadow = true;
    const spin = new Group().add(mesh);
    this.rotors.push(spin);
    return new Group().add(spin);
  }

  /** The lamp of the lighthouse, with two beams in the haze at night. */
  private beacon(): Group {
    const glow = new MeshBasicNodeMaterial();
    glow.colorNode = vec3(1, 0.86, 0.62).mul(this.night.on.mul(60).add(2));
    const lamp = new Mesh(new SphereGeometry(0.55, 14, 10), glow);
    const air = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
    // From afar the beam is a faint brush over the sky, not a line.
    air.colorNode = vec3(1, 0.86, 0.62).mul(0.016).mul(float(500).div(max(positionWorld.sub(cameraPosition).length(), 500)));
    air.opacityNode = smoothstep(0, 1, uv().y).pow(2.2);
    // It only adds light. Haze on top of it would be added too.
    air.fog = false;
    const beams = new Group();
    for (const side of [0, Math.PI]) {
      const cone = new Mesh(new ConeGeometry(16, 420, 20, 1, true).translate(0, -210, 0).rotateX(-Math.PI / 2 - 0.012), air);
      cone.rotation.y = side;
      cone.renderOrder = 1;
      beams.add(cone);
    }
    this.beams.push(beams);
    return new Group().add(lamp, beams);
  }

  private warning(): Group {
    const red = new MeshBasicNodeMaterial();
    red.colorNode = vec3(1, 0.06, 0.03).mul(this.blink.mul(this.night.on.mul(22).add(1.5)).add(0.1));
    return new Group().add(new Mesh(new SphereGeometry(0.28, 8, 6), red));
  }
}

function originOf(key: string): [number, number] {
  const [i, j] = key.split('/').map(Number) as [number, number];
  return [i * BLOCK, j * BLOCK];
}

function toGeometry({ position, normal, uv: uvs, data, index }: Pile): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(normal), 3));
  geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(uvs), 2));
  geometry.setAttribute('data', new BufferAttribute(Float32Array.from(data), 4));
  geometry.setIndex(new BufferAttribute(position.length / 3 > 65535 ? Uint32Array.from(index) : Uint16Array.from(index), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Walls to run into, found again quickly by where they are. */
function wallsOf(solid: readonly Obstacle[]): (x: number, z: number, radius: number, out: Obstacle[]) => void {
  const size = 32;
  const squares = new Map<number, Obstacle[]>();
  const keyOf = (i: number, j: number) => i * 8192 + j;
  for (const wall of solid) {
    if (wall.kind !== 'wall') continue;
    const [x0, x1] = [Math.min(wall.ax, wall.bx), Math.max(wall.ax, wall.bx)].map((v) => Math.floor(v / size)) as [number, number];
    const [z0, z1] = [Math.min(wall.az, wall.bz), Math.max(wall.az, wall.bz)].map((v) => Math.floor(v / size)) as [number, number];
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const list = squares.get(keyOf(i, j));
        if (list) list.push(wall);
        else squares.set(keyOf(i, j), [wall]);
      }
    }
  }
  return (x, z, radius, out) => {
    const found = new Set<Obstacle>();
    for (let i = Math.floor((x - radius) / size); i <= Math.floor((x + radius) / size); i++) {
      for (let j = Math.floor((z - radius) / size); j <= Math.floor((z + radius) / size); j++) for (const wall of squares.get(keyOf(i, j)) ?? []) found.add(wall);
    }
    out.push(...found);
  };
}
