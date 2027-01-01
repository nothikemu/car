import { BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, SRGBColorSpace, Vector3, type Node, type Texture } from 'three/webgpu';
import { abs, attribute, clamp, float, floor, fract, max, mix, positionLocal, select, sin, smoothstep, step, texture, time, uv, varying, vec2, vec3 } from 'three/tsl';
import { uniform } from './uniforms';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { wrapAngle } from '../core/math';
import type { RacingLine } from '../race/racing-line';
import type { Route } from '../race/route';
import { createGroundPoint, type Obstacle } from '../sim/ground';
import type { Land } from '../world/island/land';
import type { NightLights } from './night';

/** The line on the road: how wide, and how far ahead of the car it begins and ends, in meters. */
const LINE = { half: 0.45, from: 4, to: 170, step: 2, lift: 0.03 };
/** Gates stand about this far apart, and this many are up at a time. */
const APART = 380;
const UP_AT_ONCE = 3;
/** Clear height below an arch, and the height of its beam. */
const CLEAR = 5.6;
const BEAM = 1.5;

/** Where a gate or an arch stands: a spot in the middle of the road, and how wide the road is there. */
export interface Crossing {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** From the middle to the left and to the right end of the flat strip. */
  left: number;
  right: number;
}

export function crossingAt({ path, left, right }: Route, s: number): Crossing {
  const p = path.pointAt(s);
  const k = Math.round(path.wrap(s) / 4) % path.count;
  const shoulder = p.flat - p.half;
  return { x: p.x, y: p.y, z: p.z, heading: p.heading, left: left[k]! + shoulder, right: right[k]! + shoulder };
}

/** Puts a point given to the right, up and back of a crossing into the world. */
function from({ x, y, z, heading }: Crossing, right: number, up: number, back: number): Vector3 {
  const [s, c] = [Math.sin(heading), Math.cos(heading)];
  return new Vector3(x + c * right + s * back, y + up, z - s * right + c * back);
}

/** A steel arch over the road with a banner on both sides of its beam. */
export function createArch(land: Land, crossing: Crossing, banner: Texture, night: NightLights): Mesh[] {
  const [a, b] = [-crossing.left - 0.9, crossing.right + 0.9];
  const parts: BufferGeometry[] = [];
  const ground = createGroundPoint();
  const bar = (p: Vector3, q: Vector3, thick: number) => {
    const long = p.distanceTo(q);
    const geometry = new BoxGeometry(thick, long, thick).toNonIndexed();
    const way = q.clone().sub(p).normalize();
    // Boxes stand upright. Lean them along the bar.
    const mesh = new Mesh(geometry);
    mesh.position.copy(p).lerp(q, 0.5);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), way);
    mesh.updateMatrix();
    parts.push(geometry.applyMatrix4(mesh.matrix));
  };
  /** A lattice of four chords between two points, `w` apart, along `up` or across. */
  const top = CLEAR + BEAM + 0.25;
  const w = 0.24;
  const lattice = (at: (along: number, i: number, j: number) => Vector3, long: number) => {
    const bays = Math.max(Math.round(long / 0.62), 2);
    for (const i of [-1, 1]) for (const j of [-1, 1]) bar(at(0, i, j), at(long, i, j), 0.06);
    for (let k = 0; k < bays; k++) {
      const [p, q] = [(long * k) / bays, (long * (k + 1)) / bays];
      const flip = k % 2 ? 1 : -1;
      for (const j of [-1, 1]) bar(at(p, flip, j), at(q, -flip, j), 0.03);
      for (const i of [-1, 1]) bar(at(p, i, flip), at(q, i, -flip), 0.03);
    }
  };
  for (const side of [a, b]) {
    const foot = from(crossing, side, 0, 0);
    const low = Math.min(land.at(foot.x, foot.z, crossing.y + 2, ground).height, crossing.y) - crossing.y - 0.3;
    lattice((along, i, j) => from(crossing, side + i * w, low + along, j * w), top - low);
    const base = new BoxGeometry(1.1, 0.5, 1.1).toNonIndexed();
    base.rotateY(crossing.heading).translate(foot.x, crossing.y + low + 0.4, foot.z);
    parts.push(base);
  }
  lattice((along, i, j) => from(crossing, a + along, top - 0.05 + i * w, j * w), b - a);
  lattice((along, i, j) => from(crossing, a + along, CLEAR + 0.05 + i * w, j * w), b - a);

  const steel = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.3, 0.305, 0.31), roughness: 0.45, metalness: 0.5 });
  steel.emissiveNode = night.shine(vec3(0.16, 0.165, 0.17) as never, { toCar: 0.3 });
  const { x, y, z } = crossing;
  const frame = new Mesh(mergeGeometries(parts)!.translate(-x, -y, -z), steel);
  frame.position.set(x, y, z);
  frame.castShadow = frame.receiveShadow = true;

  // The banner is as wide as the beam and shows its picture unstretched, over and over if need be.
  const cloth = new MeshStandardNodeMaterial({ roughness: 0.7, side: DoubleSide });
  const { width, height } = banner.image as HTMLCanvasElement;
  const repeats = Math.max(Math.round((b - a) / ((BEAM * width) / height)), 1);
  const color = texture(banner, vec2(fract(uv().x.mul(repeats)), uv().y)).rgb;
  cloth.colorNode = color.mul(0.85);
  // Floodlit at night, and readable against the sun by day.
  cloth.emissiveNode = color.mul(mix(float(0.12), float(0.22), night.on));
  const sides = [1, -1].map((face) => {
    const [p, q] = face > 0 ? [a + 0.3, b - 0.3] : [b - 0.3, a + 0.3];
    const corners = [from(crossing, p, CLEAR, face * 0.31), from(crossing, q, CLEAR, face * 0.31), from(crossing, p, CLEAR + BEAM, face * 0.31), from(crossing, q, CLEAR + BEAM, face * 0.31)];
    const shape = new BufferGeometry();
    shape.setAttribute('position', new BufferAttribute(new Float32Array(corners.flatMap((c) => [c.x - x, c.y - y, c.z - z])), 3));
    shape.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    shape.setIndex([0, 1, 2, 1, 3, 2]);
    shape.computeVertexNormals();
    return shape;
  });
  const signs = new Mesh(mergeGeometries(sides)!, cloth);
  signs.position.set(x, y, z);
  signs.castShadow = true;
  return [frame, signs];
}

/** The two legs of an arch, as things to run into. */
export function archLegs(crossing: Crossing): Obstacle[] {
  return [-crossing.left - 0.9, crossing.right + 0.9].map((side) => {
    const { x, z } = from(crossing, side, 0, 0);
    return { kind: 'post', x, z, radius: 0.5, bottom: crossing.y - 3, top: crossing.y + 8 };
  });
}

/** A banner in the colors of road signs: the name of a race, or a checkered flag. */
export function drawBanner(text: string | null): CanvasTexture {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 128 });
  const pen = canvas.getContext('2d')!;
  if (text === null) {
    for (let i = 0; i < 32; i++) {
      for (let j = 0; j < 4; j++) {
        pen.fillStyle = (i + j) % 2 ? '#0c0c0c' : '#f2f2ee';
        pen.fillRect(i * 32, j * 32, 32, 32);
      }
    }
  } else {
    pen.fillStyle = '#ffcc00';
    pen.fillRect(0, 0, 1024, 128);
    pen.fillStyle = '#111';
    // Chevrons on both ends, as on the boards beside a bend.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        pen.save();
        pen.translate(512 + side * (478 - i * 46), 64);
        pen.scale(-side, 1);
        pen.beginPath();
        for (const [x, y] of [[-16, -48], [4, -48], [28, 0], [4, 48], [-16, 48], [8, 0]] as const) pen.lineTo(x, y);
        pen.fill();
        pen.restore();
      }
    }
    pen.font = "800 86px 'Overpass Variable', sans-serif";
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(text, 512, 72, 640);
  }
  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = 8;
  return picture;
}

/** What a race puts on the road: the racing line, flags at the next gates, and an arch over the finish. */
export class RaceView {
  /** In world meters. */
  readonly group = new Group();
  /** Things on the group that the car can hit. */
  readonly solid: Obstacle[];
  private readonly here = uniform(0);
  private readonly speed = uniform(0);
  /** Share of the speeds on a dry road that rain leaves. */
  private readonly rained = uniform(1);
  private readonly line: Mesh;
  private readonly gates: { progress: number; crossing: Crossing; turn: number }[] = [];
  private readonly flags: Flags[];

  constructor(land: Land, night: NightLights, route: Route, line: RacingLine, startAt: number, distance: number) {
    this.group.name = 'race';
    this.line = new Mesh(layLine(land, line), this.createLineMaterial(route, night));
    this.line.frustumCulled = false;
    this.line.renderOrder = 2;
    this.group.add(this.line);

    const finish = crossingAt(route, startAt + distance);
    // A loop ends where it began, under the arch that already stands there.
    this.solid = route.closed ? [] : archLegs(finish);
    if (!route.closed) this.group.add(...createArch(land, finish, drawBanner(null), night));

    const count = Math.max(Math.round(distance / APART), 1);
    for (let i = 1; i < count; i++) {
      const progress = (distance * i) / count;
      const s = startAt + progress;
      // Where the road goes next, so that the flags can say so.
      const turn = wrapAngle(route.path.pointAt(s + 95).heading - route.path.pointAt(s).heading);
      this.gates.push({ progress, crossing: crossingAt(route, s), turn: Math.abs(turn) > 0.6 ? Math.sign(turn) : 0 });
    }
    const cloth = drawFlags();
    this.flags = Array.from({ length: UP_AT_ONCE }, () => new Flags(cloth, night));
    for (const flags of this.flags) this.group.add(flags.group);
  }

  set showLine(yes: boolean) {
    this.line.visible = yes;
  }

  /** `s` is the player's place on the route and `progress` the way since the start. `hold` is the share of its grip that rain leaves the car. */
  update(s: number, progress: number, speed: number, hold = 1): void {
    this.here.value = s;
    this.speed.value = speed;
    this.rained.value = Math.sqrt(hold);
    const next = this.gates.findIndex((gate) => gate.progress > progress);
    this.flags.forEach((flags, i) => flags.stand(next < 0 ? undefined : this.gates[next + i], i === 0));
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) material.dispose();
    });
  }

  /** Arrows that turn from blue over yellow to red the harder one has to brake for what comes. */
  private createLineMaterial({ closed, length }: Route, night: NightLights): MeshBasicNodeMaterial {
    const material = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    material.fog = false;
    const spot = varying(attribute<'vec3'>('spot', 'vec3'));
    const gap = spot.y.sub(this.here);
    const ahead = closed ? gap.sub(floor(gap.div(length)).mul(length)) : gap;
    const { speed } = this;
    const there = spot.z.mul(this.rained);
    // The same hard pedal slows less on a wet road.
    const brake = speed.mul(speed).sub(there.mul(there)).div(this.rained.mul(this.rained)).div(max(ahead, 6).mul(2));
    const [easy, mind, hard] = [vec3(0.05, 0.42, 0.95), vec3(1, 0.72, 0.03), vec3(1, 0.06, 0.02)];
    const color = mix(mix(easy, mind, smoothstep(0.8, 3.4, brake)), hard, smoothstep(4.6, 8.2, brake));
    material.colorNode = color.mul(mix(float(1.7), float(0.34), night.on));
    const arrows = step(fract(ahead.negate().sub(abs(spot.x).mul(0.42)).sub(this.here).div(2.4)), 0.46);
    const edge = smoothstep(1, 0.86, abs(spot.x));
    material.opacityNode = clamp(smoothstep(LINE.from, LINE.from + 7, ahead).mul(smoothstep(LINE.to, LINE.to * 0.6, ahead)), 0, 1).mul(arrows).mul(edge).mul(0.85);
    return material;
  }
}

/** A ribbon along the racing line, just above the road. Each point knows how far along it lies and how fast to be there. */
function layLine(land: Land, line: RacingLine): BufferGeometry {
  const { route } = line;
  const { path, closed } = route;
  const count = Math.floor(route.length / LINE.step) + (closed ? 1 : 0);
  const [positions, spots] = [new Float32Array(count * 2 * 3), new Float32Array(count * 2 * 3)];
  const index = new Uint32Array((count - 1) * 6);
  const ground = createGroundPoint();
  for (let k = 0; k < count; k++) {
    const s = k * LINE.step;
    const lateral = line.lateralAt(s);
    for (const [i, side] of [-1, 1].entries()) {
      const p = path.offsetAt(s, lateral + side * LINE.half);
      const at = (k * 2 + i) * 3;
      positions.set([p.x, land.at(p.x, p.z, p.y + 1, ground).height + LINE.lift, p.z], at);
      spots.set([side, s, line.speedAt(s)], at);
    }
    if (k < count - 1) index.set([k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2], k * 6);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('spot', new BufferAttribute(spots, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

const FLAG = { tall: 3.7, wide: 0.82, rows: 10 };

/** A pair of tall flags, one on each side of the road. */
class Flags {
  readonly group = new Group();
  private readonly pair: Mesh[];
  private readonly isNext = uniform(0);
  private readonly way = uniform(0);

  constructor(cloth: Texture, night: NightLights) {
    const material = new MeshStandardNodeMaterial({ roughness: 0.75, side: DoubleSide });
    // Which of the three pictures: straight on, left, right.
    const at = vec2(uv().x.add(this.way).div(3), uv().y);
    const ink = texture(cloth, at).r;
    const yellow = mix(vec3(0.75, 0.75, 0.72), vec3(1, 0.6, 0.01), this.isNext);
    const color = mix(vec3(0.02), yellow, ink);
    material.colorNode = select(uv().y.lessThan(0), vec3(0.05), color.mul(0.8));
    material.emissiveNode = select(uv().y.lessThan(0), vec3(0), color.mul(mix(mix(float(0.1), float(0.3), this.isNext), float(0.16), night.on)));
    // Wind takes the free edge more than the one on the pole.
    const free = uv().x.mul(smoothstep(0, 0.2, uv().y));
    material.positionNode = positionLocal.add(vec3(0, 0, sin(time.mul(5.2).sub(uv().x.mul(3.6)).add(uv().y.mul(2.4))).mul(0.09).mul(free))) as unknown as Node<'vec3'>;
    const geometry = flag();
    this.pair = [0, 1].map(() => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = true;
      this.group.add(mesh);
      return mesh;
    });
    this.group.visible = false;
  }

  stand(gate: { crossing: Crossing; turn: number } | undefined, isNext: boolean): void {
    this.group.visible = gate !== undefined;
    if (!gate) return;
    this.isNext.value = isNext ? 1 : 0;
    // Left is positive for headings.
    this.way.value = gate.turn === 0 ? 0 : gate.turn > 0 ? 1 : 2;
    this.pair.forEach((mesh, i) => {
      const { crossing } = gate;
      mesh.position.copy(from(crossing, i ? crossing.right + 0.55 : -crossing.left - 0.55, 0, 0));
      mesh.rotation.y = crossing.heading;
      // Mirrored, so that both lean toward the road without turning their arrows around.
      mesh.scale.x = 1;
    });
  }
}

/** A narrow flag on a pole whose top bends over. The pole's part of the picture lies below zero. */
function flag(): BufferGeometry {
  const { tall, wide, rows } = FLAG;
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    const y = 0.55 + (tall - 0.55) * v;
    // Round at the top, cut off at the bottom.
    const width = wide * Math.sqrt(Math.max(1 - Math.max((v - 0.72) / 0.3, 0) ** 2, 0.02));
    for (let i = 0; i <= 4; i++) {
      const u = i / 4;
      positions.push(-wide / 2 + width * u, y, 0);
      uvs.push((width * u) / wide, v);
    }
    if (j < rows) for (let i = 0; i < 4; i++) {
      const a = j * 5 + i;
      index.push(a, a + 1, a + 5, a + 1, a + 6, a + 5);
    }
  }
  const cloth = new BufferGeometry();
  cloth.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  cloth.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  cloth.setIndex(index);
  cloth.computeVertexNormals();
  const pole = new CylinderGeometry(0.022, 0.034, tall + 0.4, 7).translate(-wide / 2 - 0.02, tall / 2 - 0.15, 0);
  const dark = pole.getAttribute('uv');
  for (let i = 0; i < dark.count; i++) dark.setXY(i, 0, -1);
  return mergeGeometries([cloth.toNonIndexed(), pole.toNonIndexed()])!;
}

/** Three pictures side by side: an arrow up, one to the left and one to the right. White is cloth, black is ink. */
function drawFlags(): CanvasTexture {
  const canvas = Object.assign(document.createElement('canvas'), { width: 384, height: 512 });
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, 384, 512);
  pen.strokeStyle = '#000';
  pen.lineWidth = 19;
  pen.lineJoin = 'miter';
  for (let way = 0; way < 3; way++) {
    for (let k = 0; k < 4; k++) {
      pen.save();
      pen.translate(way * 128 + 64, 140 + k * 92);
      pen.rotate([0, -Math.PI / 2, Math.PI / 2][way]!);
      pen.beginPath();
      pen.moveTo(-34, 16);
      pen.lineTo(0, -18);
      pen.lineTo(34, 16);
      pen.stroke();
      pen.restore();
    }
  }
  const picture = new CanvasTexture(canvas);
  picture.anisotropy = 4;
  return picture;
}
