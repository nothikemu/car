import { BoxGeometry, BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial, Quaternion, Vector3, type Material } from 'three/webgpu';
import { attribute, normalize, texture, transformNormalToView, uv, varying, vec2, vec3 } from 'three/tsl';
import type { Obstacle } from '../../sim/ground';
import type { Assets } from '../../render/assets';
import type { LandTextures } from '../../render/materials/land';
import { gather } from '../../render/gather';
import { still } from '../../render/still';
import { LAYER } from '../../render/materials/land';
import { createDirtMaterial, createPavementMaterial, createRunwayMaterial, createShoulderMaterial, createSlabMaterial, PIECE } from '../../render/materials/roads';
import type { NightLights } from '../../render/night';
import { isSquare, type Land } from './land';
import { Ribbons, VERGE, type Strip } from './ribbons';
import type { Road } from './road';

/** Height of a curb, and of gravel and dirt above the ground they are spread on. */
const CURB = 0.13;
const SPREAD = 0.015;
/** Everything within one square of this size is drawn together, in meters. */
const SQUARE = 640;

type Shape = Omit<Strip, 'marks' | 'rights'> & Partial<Pick<Strip, 'marks' | 'rights'>>;

/** Joins strips into one shape. */
function join(strips: Shape[]): Shape {
  const [first] = strips as [Shape];
  if (strips.length === 1) return first;
  const total = strips.reduce((sum, s) => sum + s.positions.length / 3, 0);
  const out: Shape = {
    origin: first.origin,
    positions: new Float32Array(total * 3),
    normals: new Float32Array(total * 3),
    uvs: new Float32Array(total * 2),
    indices: new Uint32Array(strips.reduce((sum, s) => sum + s.indices.length, 0)),
    ...(first.marks && { marks: new Float32Array(total * 4), rights: new Float32Array(total * 3) }),
  };
  let [v, i] = [0, 0];
  for (const strip of strips) {
    const [dx, dy, dz] = [strip.origin.x - first.origin.x, strip.origin.y - first.origin.y, strip.origin.z - first.origin.z];
    for (let k = 0; k < strip.positions.length; k += 3) out.positions.set([strip.positions[k]! + dx, strip.positions[k + 1]! + dy, strip.positions[k + 2]! + dz], v * 3 + k);
    out.normals.set(strip.normals, v * 3);
    out.uvs.set(strip.uvs, v * 2);
    if (strip.marks) out.marks!.set(strip.marks, v * 4);
    if (strip.rights) out.rights!.set(strip.rights, v * 3);
    out.indices.set(strip.indices.map((n) => n + v), i);
    v += strip.positions.length / 3;
    i += strip.indices.length;
  }
  return out;
}

/** `base` is taken off the distance along the road, so that the numbers in the shader stay small and exact. */
function toMesh(shape: Shape, material: Material, base = 0): Mesh {
  const geometry = new BufferGeometry();
  const uvs = base ? shape.uvs.map((value, k) => (k % 2 ? value - base : value)) : shape.uvs;
  geometry.setAttribute('position', new BufferAttribute(shape.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(shape.normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  if (shape.rights) geometry.setAttribute('roadRight', new BufferAttribute(shape.rights, 3));
  if (shape.marks) geometry.setAttribute('marks', new BufferAttribute(shape.marks, 4));
  geometry.setIndex(new BufferAttribute(shape.positions.length / 3 > 65535 ? shape.indices : Uint16Array.from(shape.indices), 1));
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.position.set(shape.origin.x, shape.origin.y, shape.origin.z);
  mesh.receiveShadow = true;
  return mesh;
}

/** The verge is drawn with the land's own material, which wants a color channel for closeness to a road. */
function asLand(mesh: Mesh): Mesh {
  const { geometry } = mesh;
  const normal = geometry.getAttribute('normal');
  const packed = new Int8Array(normal.count * 4);
  for (let i = 0; i < normal.count; i++) packed.set([normal.getX(i) * 127, normal.getY(i) * 127, normal.getZ(i) * 127, 127], i * 4);
  geometry.setAttribute('normal', new BufferAttribute(packed, 4, true));
  mesh.renderOrder = 1;
  return mesh;
}

/** Every road of the island: pavement, shoulders, verges, curbs and rails, in pieces that are drawn when in view. */
export class RoadsView {
  readonly group = new Group();
  readonly ribbons: Ribbons;

  constructor(
    private readonly land: Land,
    assets: Assets,
    maps: LandTextures,
    landMaterial: Material,
    night: NightLights,
  ) {
    this.group.name = 'roads';
    this.ribbons = new Ribbons(land);
    const pavement = Object.fromEntries((['highway', 'coast', 'pass', 'lane', 'street'] as const).map((kind) => [kind, createPavementMaterial(assets, kind, night)]));
    const shoulder = createShoulderMaterial(assets, night);
    const dirt = createDirtMaterial(assets, maps, night);
    const slabs = createSlabMaterial(assets, night);
    const runway = land.road('Runway');
    const concrete = createRunwayMaterial(assets, night, runway.length, runway.pointAt(100).half);

    for (const road of land.roads) {
      const [first, last] = this.ribbons.drawn(road);
      const size = road.kind === 'runway' ? 6000 : PIECE;
      for (let n = Math.floor(first / size); n * size < last; n++) {
        const [from, to] = [Math.max(n * size, first), Math.min((n + 1) * size, last)];
        if (to - from < 0.5) continue;
        const base = n * size;
        const material = road.kind === 'runway' ? concrete : pavement[road.kind];
        if (material) this.group.add(toMesh(this.paved(road, from, to), material, base));
        this.group.add(asLand(toMesh(this.verge(road, from, to), landMaterial)));
        if (road.kind === 'dirt') {
          const track = this.ribbons.build(road, from, to, (half, flat) => [-flat, -half * 0.5, 0, half * 0.5, flat], () => SPREAD);
          this.group.add(overlay(toMesh(track, dirt, base)));
        } else if (road.kind === 'street') {
          this.group.add(toMesh(this.sidewalks(road, from, to), slabs, base));
        } else if (road.kind !== 'runway') {
          const sides = [this.ribbons.build(road, from, to, (half, flat) => [-flat - 0.8, -half + 0.05], () => SPREAD), this.ribbons.build(road, from, to, (half, flat) => [half - 0.05, flat + 0.8], () => SPREAD)];
          this.group.add(overlay(toMesh(join(sides), shoulder, base)));
        }
      }
    }
    this.addQuay(slabs);
    this.addRails(maps, night);
    this.addBridges(slabs);
    gather(this.group, SQUARE);
    still(this.group);
  }

  /** The hard surface. Where a side road opens, it reaches out to meet it. */
  private paved(road: Road, from: number, to: number): Shape {
    return this.ribbons.build(road, from, to, (half, flat, left, right) => [left ? -flat - 0.03 : -half, -half * 0.45, 0, half * 0.45, right ? flat + 0.03 : half], () => 0);
  }

  /** Ground beside the pavement and a little beyond, following the road's edge exactly where the land's own patches cannot. */
  private verge(road: Road, from: number, to: number): Shape {
    if (road.kind === 'dirt') return this.ribbons.build(road, from, to, (_half, flat) => [-flat - VERGE, -flat - 1.2, -flat, 0, flat, flat + 1.2, flat + VERGE], (line) => (line === 3 ? 0 : line === 2 || line === 4 ? 0 : null));
    const lift = (line: number) => (line === 2 || line === 3 ? 0 : null);
    const left = this.ribbons.build(road, from, to, (half, flat) => [-flat - VERGE, -flat - 1.2, -flat, -half + 0.1], lift);
    const right = this.ribbons.build(road, from, to, (half, flat) => [half - 0.1, flat, flat + 1.2, flat + VERGE], (line) => (line < 2 ? 0 : null));
    // Just under the pavement, so that the two never flicker through each other where they overlap.
    for (const strip of [left, right]) for (let k = 1; k < strip.positions.length; k += 3) strip.positions[k]! -= 0.012;
    return join([left, right]);
  }

  /** Raised slabs on both sides of a street, let down where another road opens. */
  private sidewalks(road: Road, from: number, to: number): Shape {
    const right = this.ribbons.build(road, from, to, (half, flat, _l, open) => (open ? [flat, flat, flat, flat] : [half, half + 0.01, half + 0.16, flat + 0.35]), (line, _l, open) => (open || line === 0 ? -0.06 : CURB));
    const left = this.ribbons.build(road, from, to, (half, flat, open) => (open ? [-flat, -flat, -flat, -flat] : [-flat - 0.35, -half - 0.16, -half - 0.01, -half]), (line, open) => (open || line === 3 ? -0.06 : CURB));
    return join([left, right]);
  }

  /** The paved square along the harbor, with a wall down into the water, and sidewalks in front of the houses. */
  private addQuay(slabs: Material): void {
    const ring = this.land.road('Ring Road');
    const inside = Array.from({ length: ring.count }, (_, k) => k * 4).filter((s) => isSquare(ring, s));
    const [first, last] = [inside[0]!, inside.at(-1)!];
    for (let from = first; from < last; from += PIECE) {
      const to = Math.min(from + PIECE, last);
      const wide = ring.record.square![Math.round(first / 4)]!;
      const square = this.ribbons.build(ring, from, to, (half) => [-wide, -wide + 0.6, -wide * 0.5, -half - 0.16, -half - 0.01, -half], (line) => (line === 5 ? -0.06 : line === 0 || line === 1 ? CURB + 0.3 * Number(line === 0) : CURB));
      const walk = this.ribbons.build(ring, from, to, (half, flat, _l, open) => (open ? [flat, flat, flat, flat] : [half, half + 0.01, half + 0.16, flat + 0.45]), (line, _l, open) => (open || line === 0 ? -0.06 : CURB));
      this.group.add(toMesh(join([square, walk]), slabs, from));
      const down = toMesh(this.ribbons.extrude(ring, -1, from, to, [[wide - ring.pointAt(from).flat, CURB + 0.3], [wide - ring.pointAt(from).flat + 0.3, CURB + 0.3], [wide - ring.pointAt(from).flat + 0.3, -9]], 8), slabs);
      this.group.add(down);
    }
  }

  private addRails(maps: LandTextures, night: NightLights): void {
    const steel = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.42, 0.43, 0.435), metalness: 0.75, roughness: 0.42 });
    steel.name = 'rail';
    steel.emissiveNode = night.shine(vec3(0.3, 0.31, 0.32), { toCar: 0.35 });
    const stone = new MeshStandardNodeMaterial({ roughness: 0.92 });
    stone.name = 'stone wall';
    const at = vec2(uv().y, uv().x.negate()).div(2.4);
    const layer = (map: 'color' | 'shape') => texture(maps[map] as never, at).depth(LAYER.rock as never);
    const rock = layer('color').rgb.mul(vec3(2.1, 2, 1.85));
    stone.colorNode = rock;
    const face = varying(attribute<'vec3'>('normal', 'vec3'));
    stone.normalNode = transformNormalToView(normalize(face.add(vec3(0, layer('shape').g.mul(2).sub(1).mul(0.6), 0))));
    stone.aoNode = layer('shape').b.mul(0.6).add(0.4);
    stone.emissiveNode = night.shine(rock as never, { toCar: 0.3 });

    // A steel band with two waves pressed into it, seen from both sides, and a wall of rough blocks.
    const band = [[0.1, 0.42], [0.02, 0.46], [0.02, 0.53], [0.09, 0.57], [0.02, 0.61], [0.02, 0.68], [0.1, 0.72]] as const;
    const back = band.map(([out, up]) => [out + 0.012, up] as const).reverse();
    const wall = [[0.12, -0.5], [0.12, 0.62], [0.17, 0.7], [0.5, 0.7], [0.55, 0.62], [0.55, -2.6]] as const;
    const posts: { x: number; y: number; z: number; heading: number }[] = [];
    for (const { road: index, side, from, to, stone: isStone } of this.land.data.rails) {
      const road = this.land.roads[index]!;
      for (let a = from; a < to; a += PIECE) {
        const b = Math.min(a + PIECE, to);
        const step = road.kind === 'pass' || road.kind === 'lane' ? 2 : 4;
        const shapes = isStone ? [this.ribbons.extrude(road, side, a, b, wall, step)] : [this.ribbons.extrude(road, side, a, b, band, step), this.ribbons.extrude(road, side, a, b, back, step)];
        const mesh = toMesh(join(shapes), isStone ? stone : steel);
        mesh.castShadow = true;
        this.group.add(mesh);
      }
      if (isStone) continue;
      for (let s = from + 1; s < to; s += 4) {
        const p = road.offsetAt(s, side * (road.pointAt(s).flat + 0.2));
        posts.push(p);
      }
    }
    const post = new InstancedMesh(new BoxGeometry(0.09, 1.3, 0.13).translate(0, 0.02, 0), steel, posts.length);
    const [matrix, turn, one] = [new Matrix4(), new Quaternion(), new Vector3(1, 1, 1)];
    posts.forEach(({ x, y, z, heading }, i) => post.setMatrixAt(i, matrix.compose(new Vector3(x, y, z), turn.setFromAxisAngle(new Vector3(0, 1, 0), heading), one)));
    post.frustumCulled = false;
    post.receiveShadow = true;
    this.group.add(post);
    this.land.solid.push(railObstacles(this.land));
  }

  /** Decks, parapets and piers for the stretches that cross water. */
  private addBridges(slabs: Material): void {
    for (const road of this.land.roads) {
      const { bridge } = road.record;
      const first = bridge.indexOf(1);
      if (first < 0) continue;
      const [from, to] = [first * 4 - 6, bridge.lastIndexOf(1) * 4 + 6];
      for (const side of [-1, 1] as const) {
        const parapet = [[-0.02, 0.1], [0, 0.95], [0.28, 0.95], [0.34, 0.75], [0.34, -1.5], [-1.2, -2.1], [-9, -2.1]] as const;
        const mesh = toMesh(this.ribbons.extrude(road, side, from, to, parapet, 4), slabs);
        mesh.castShadow = true;
        this.group.add(mesh);
      }
      for (let s = from + 26; s < to - 14; s += 34) {
        const p = road.pointAt(s);
        const foot = Math.min(this.land.stored(p.x, p.z), 0) - 3;
        const tall = p.y - 2 - foot;
        const pier = new Mesh(new BoxGeometry(5.4, tall, 1.7), slabs);
        pier.position.set(p.x, foot + tall / 2, p.z);
        pier.rotation.y = p.heading;
        pier.castShadow = pier.receiveShadow = true;
        this.group.add(pier);
      }
    }
  }
}

function overlay(mesh: Mesh): Mesh {
  mesh.renderOrder = 2;
  return mesh;
}

/** Rails and parapets as walls to run into, found again quickly by where they are. */
function railObstacles(land: Land): (x: number, z: number, radius: number, out: Obstacle[]) => void {
  const size = 24;
  const squares = new Map<number, Obstacle[]>();
  const keyOf = (x: number, z: number) => Math.floor(x / size) * 8192 + Math.floor(z / size);
  const add = (road: Road, side: -1 | 1, from: number, to: number, tall: number) => {
    const spot = (s: number) => road.offsetAt(s, side * (road.pointAt(s).flat + 0.08));
    let a = spot(from);
    for (let s = from; s < to; ) {
      s = Math.min(s + 4, to);
      const b = spot(s);
      const wall: Obstacle = { kind: 'wall', ax: a.x, az: a.z, bx: b.x, bz: b.z, bottom: Math.min(a.y, b.y) - 0.6, top: Math.max(a.y, b.y) + tall };
      for (const key of new Set([keyOf(a.x, a.z), keyOf(b.x, b.z)])) {
        const list = squares.get(key);
        if (list) list.push(wall);
        else squares.set(key, [wall]);
      }
      a = b;
    }
  };
  for (const { road, side, from, to } of land.data.rails) add(land.roads[road]!, side, from, to, 0.75);
  for (const road of land.roads) {
    const { bridge } = road.record;
    const first = bridge.indexOf(1);
    if (first >= 0) for (const side of [-1, 1] as const) add(road, side, first * 4 - 6, bridge.lastIndexOf(1) * 4 + 6, 0.95);
  }
  return (x, z, radius, out) => {
    const reach = Math.ceil(radius / size);
    const found = new Set<Obstacle>();
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) for (const wall of squares.get(keyOf(x + i * size, z + j * size)) ?? []) found.add(wall);
    out.push(...found);
  };
}
