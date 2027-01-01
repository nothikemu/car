import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector3, Vector4, type Node } from 'three/webgpu';
import { abs, clamp, cross, float, Fn, If, max, min, normalLocal, positionGeometry, sin, texture3D, varying, vec3 } from 'three/tsl';
import { uniform } from './uniforms';
import { smoothstep } from '../core/math';
import type { Blow, Damage } from '../sim/damage';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Points at which the body can give way: across, up and along. In between it bends from one to the next. */
const POINTS = [11, 7, 21] as const;
/** Nothing gives more than this, in meters. */
const MOST = 0.42;
/** Room around the car that the points cover as well. */
const MARGIN = 0.12;
/** A lamp breaks when the metal around it moved this far, in meters. */
const BREAKS = 0.05;

/** How the body of a car is bent: a loose net of points around it, each with the way it was pushed and how much paint is gone there. */
export class Dents {
  /** Push in meters (XYZ) and share of the paint gone, for the points of the net. */
  readonly field = new Float32Array(POINTS[0] * POINTS[1] * POINTS[2] * 4);
  private seen = '';
  private half: readonly [number, number, number] = [1, 1.3, 2.4];
  private done = 0;
  private last = 0;

  /** Sets the size of the car: half its width, its height and half its length. */
  fit(width: number, height: number, length: number): void {
    this.half = [width + MARGIN, height + MARGIN, length + MARGIN];
    this.seen = '';
  }

  /** The net in the car's frame: from its lowest corner to its highest. */
  get box(): { low: [number, number, number]; size: [number, number, number] } {
    const [x, y, z] = this.half;
    return { low: [-x, -MARGIN, -z], size: [2 * x, y + MARGIN, 2 * z] };
  }

  /** Brings the net up to date. Returns whether anything changed. */
  update({ blows, count }: Pick<Damage, 'blows' | 'count'>): boolean {
    const now = `${count}:${count ? blows[count - 1]!.id : 0}`;
    if (now === this.seen) return false;
    // New blows are added. Whoever went back in time starts over.
    if (this.seen === '' || count < this.done || (this.done > 0 && blows[this.done - 1]!.id !== this.last)) {
      this.field.fill(0);
      this.done = 0;
    }
    for (; this.done < count; this.done++) this.bend(blows[this.done]!);
    this.last = count ? blows[count - 1]!.id : 0;
    this.seen = now;
    return true;
  }

  private bend({ x, y, z, nx, ny, nz, deep, wide, scratch }: Blow): void {
    const { low, size } = this.box;
    const [n, m, l] = POINTS;
    for (let k = 0; k < l; k++) {
      const dz = low[2] + (size[2] * k) / (l - 1) - z;
      if (Math.abs(dz) > wide * 1.7) continue;
      for (let j = 0; j < m; j++) {
        // Bodywork folds more along its length than in its height.
        const dy = (low[1] + (size[1] * j) / (m - 1) - y) * 1.15;
        for (let i = 0; i < n; i++) {
          const dx = low[0] + (size[0] * i) / (n - 1) - x;
          const away = Math.hypot(dx, dy, dz);
          const at = (k * m * n + j * n + i) * 4;
          const near = smoothstep(wide * 1.25, wide * 0.15, away);
          if (near === 0) continue;
          // No two points give way alike, or dents would look like thumbprints in clay.
          const own = 0.62 + 0.76 * luck(i * 7 + j * 31 + k * 101);
          const { field } = this;
          for (const [c, push] of [nx, ny, nz].entries()) field[at + c]! += push * deep * near * own;
          const far = Math.hypot(field[at]!, field[at + 1]!, field[at + 2]!);
          if (far > MOST) for (let c = 0; c < 3; c++) field[at + c]! *= MOST / far;
          field[at + 3] = Math.min(field[at + 3]! + scratch * smoothstep(wide * 1.1, wide * 0.1, away) * own, 1);
        }
      }
    }
  }

  /** How far the metal moved at a place in the car's frame, in meters. */
  at(x: number, y: number, z: number): number {
    const { low, size } = this.box;
    const [n, m, l] = POINTS;
    const place = [x, y, z].map((v, c) => Math.min(Math.max(((v - low[c]!) / size[c]!) * (POINTS[c]! - 1), 0), POINTS[c]! - 1.001));
    const [i, j, k] = place.map(Math.floor) as [number, number, number];
    const [s, t, u] = [place[0]! - i, place[1]! - j, place[2]! - k];
    const sum = [0, 0, 0];
    for (let c = 0; c < 8; c++) {
      const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
      const weight = (a ? s : 1 - s) * (b ? t : 1 - t) * (d ? u : 1 - u);
      const at = ((Math.min(k + d, l - 1) * m + Math.min(j + b, m - 1)) * n + Math.min(i + a, n - 1)) * 4;
      for (let v = 0; v < 3; v++) sum[v]! += this.field[at + v]! * weight;
    }
    return Math.hypot(...(sum as [number, number, number]));
  }
}

const luck = (seed: number): number => {
  const v = Math.sin(seed * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Where a point of a body is once the net around it has moved, and which way it faces then. `read` looks into the net.
 * `creased` is how strong the creases are: a mesh with few points cannot follow the finest ones.
 */
function crumpled(at: Vec3Node, n: Vec3Node, read: (p: Vec3Node) => Node<'vec4'>, creased = 1): { place: Vec3Node; normal: Vec3Node } {
  // Sheet metal does not bend smoothly, it creases.
  const pushed = (p: Vec3Node): Vec3Node => {
    const d = read(p).xyz;
    const far = max(max(abs(d.x), abs(d.y)), abs(d.z));
    const crease = sin(p.x.mul(41).add(p.y.mul(23))).mul(sin(p.z.mul(37).sub(p.y.mul(31)))).add(sin(p.z.mul(71).add(p.x.mul(53))).mul(0.5));
    return d.mul(crease.mul(0.2 * creased).add(1)).add(vec3(0.3, 0.5, 0.2).mul(crease).mul(min(far, 0.12)).mul(0.16 * creased)) as unknown as Vec3Node;
  };
  const across = cross(n, abs(n.y).lessThan(0.9).select(vec3(0, 1, 0), vec3(1, 0, 0))).normalize().toVar() as unknown as Vec3Node;
  const along = cross(n, across).toVar() as unknown as Vec3Node;
  const step = 0.02;
  const here = pushed(at).toVar() as unknown as Vec3Node;
  const a = across.mul(step).add(pushed(at.add(across.mul(step)) as unknown as Vec3Node)).sub(here);
  const b = along.mul(step).add(pushed(at.add(along.mul(step)) as unknown as Vec3Node)).sub(here);
  return { place: at.add(here) as unknown as Vec3Node, normal: cross(a, b).normalize() as unknown as Vec3Node };
}

/** Writes a net where the graphics card can read it. */
function copyNet(field: Float32Array, to: Uint16Array, from: number): void {
  for (let i = 0; i < field.length; i++) to[from + i] = DataUtils.toHalfFloat(field[i]!);
}

function netTexture(layers: number): Data3DTexture {
  const [n, m, l] = POINTS;
  const map = new Data3DTexture(new Uint16Array(n * m * l * 4 * layers), n, m, l * layers);
  map.format = RGBAFormat;
  map.type = HalfFloatType;
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** The dents of the player's car on the graphics card, and lamps that broke with them. */
export class DentedBody {
  readonly dents = new Dents();
  /** What is left of the lamps: left and right in front, left and right behind. */
  readonly lamps = uniform(new Vector4(1, 1, 1, 1));
  private readonly map: Data3DTexture;
  private readonly low = uniform(new Vector3());
  private readonly size = uniform(new Vector3(1, 1, 1));
  private readonly bent = uniform(0);
  /** Share of the paint that is gone where a point of the surface lies. */
  readonly scratched: FloatNode;
  private places: readonly [number, number, number][] = [];

  constructor() {
    this.map = netTexture(1);
    this.scratched = varying(this.read(positionGeometry as unknown as Vec3Node).w.mul(this.bent)) as unknown as FloatNode;
  }

  private read(at: Vec3Node): Node<'vec4'> {
    const counts = vec3(...POINTS);
    // From the middle of the first point to the middle of the last.
    const place = clamp(at.sub(this.low).div(this.size), 0, 1).mul(counts.sub(1)).add(0.5).div(counts);
    return texture3D(this.map, place, float(0) as never) as unknown as Node<'vec4'>;
  }

  /** Where a point of the body is now. Turns its normal along. For `positionNode`. */
  readonly bend = (): Vec3Node =>
    Fn(() => {
      const at = positionGeometry.toVar();
      If(this.bent.greaterThan(0), () => {
        const { place, normal } = crumpled(at as unknown as Vec3Node, normalLocal as unknown as Vec3Node, (p) => this.read(p));
        normalLocal.assign(normal);
        at.assign(place);
      });
      return at;
    })() as unknown as Vec3Node;

  /** Fits the net to a car, and tells where its four lamps are. */
  fit({ halfWidth, height, halfLength }: { halfWidth: number; height: number; halfLength: number }, front: { up: number; ahead: number }): void {
    this.dents.fit(halfWidth, height, halfLength);
    const side = halfWidth * 0.72;
    this.places = [[-side, front.up, -front.ahead], [side, front.up, -front.ahead], [-side, front.up + 0.08, halfLength * 0.96], [side, front.up + 0.08, halfLength * 0.96]];
    const { low, size } = this.dents.box;
    this.low.value.set(...low);
    this.size.value.set(...size);
  }

  update(damage: Pick<Damage, 'blows' | 'count'>): void {
    const { dents, map } = this;
    if (!dents.update(damage)) return;
    copyNet(dents.field, map.image.data as Uint16Array, 0);
    map.needsUpdate = true;
    this.bent.value = damage.count > 0 ? 1 : 0;
    const left = this.places.map(([x, y, z]) => (dents.at(x, y, z) > BREAKS ? 0 : 1));
    this.lamps.value.set(left[0] ?? 1, left[1] ?? 1, left[2] ?? 1, left[3] ?? 1);
  }
}

/** Other cars that can be bent at the same time. */
const SLOTS = 16;
/** In one number, places in the stack count up to here, and broken lamps from here on. */
export const LAMPS_FROM = 32;
/** What a car without a scratch hands to the graphics card. */
export const WHOLE = [0, 0, 0, 0] as const;

/**
 * The dents of everybody else: their nets stacked in one texture. A car tells the shader four numbers: how far its net reaches
 * to the side, up and along, and in the last one its place in the stack from 1 on, plus `LAMPS_FROM` times the
 * sum of what is broken: 1 for its left headlight, 2 for the right one, 4 and 8 for the tail lamps.
 */
export class DentedFleet {
  private readonly slots = Array.from({ length: SLOTS }, () => ({ dents: new Dents(), of: null as unknown, used: -1, numbers: WHOLE as readonly [number, number, number, number] }));
  private readonly map = netTexture(SLOTS);
  private picture = 0;

  /** Call before the cars of a picture ask. */
  begin(): void {
    this.picture++;
  }

  /** What a car hands over. Its size is half its length, half its width, and its height. */
  of(damage: Pick<Damage, 'blows' | 'count'> | undefined, [halfLength, halfWidth, height]: readonly [number, number, number]): readonly [number, number, number, number] {
    if (!damage || damage.count === 0) return WHOLE;
    let slot = this.slots.find((one) => one.of === damage);
    if (!slot) {
      // Whoever was not seen for longest makes room.
      slot = this.slots.reduce((a, b) => (b.used < a.used ? b : a));
      if (slot.used === this.picture) return WHOLE;
      slot.of = damage;
      slot.dents.fit(halfWidth, height, halfLength);
    }
    slot.used = this.picture;
    if (!slot.dents.update(damage)) return slot.numbers;
    const { dents } = slot;
    const place = this.slots.indexOf(slot);
    copyNet(dents.field, this.map.image.data as Uint16Array, place * dents.field.length);
    this.map.needsUpdate = true;
    const side = halfWidth * 0.72;
    const broken = [[-side, 0.68, -halfLength * 0.96], [side, 0.68, -halfLength * 0.96], [-side, 0.84, halfLength * 0.96], [side, 0.84, halfLength * 0.96]].reduce((sum, [x, y, z], i) => sum + (dents.at(x!, y!, z!) > BREAKS ? 1 << i : 0), 0);
    return (slot.numbers = [halfWidth + MARGIN, height + MARGIN, halfLength + MARGIN, place + 1 + LAMPS_FROM * broken]);
  }

  /** Bends a point of a car, if it has dents: where it is then, which way it faces, and how much paint is gone. `car` are its four numbers. */
  bend(place: Vec3Node, normal: Vec3Node, car: Node<'vec4'>): { place: Vec3Node; normal: Vec3Node; worn: FloatNode } {
    const [at, n, worn] = [place.toVar(), normal.toVar(), float(0).toVar()];
    If(car.w.greaterThan(0.5), () => {
      const [x, y, z] = POINTS;
      const low = vec3(car.x.negate(), -MARGIN, car.z.negate());
      const size = vec3(car.x.mul(2), car.y.add(MARGIN), car.z.mul(2));
      const layer = car.w.mod(LAMPS_FROM).sub(1);
      const read = (p: Vec3Node) => {
        // From the middle of the first point to the middle of the last, so that no car reads in the net of another.
        const spot = clamp(p.sub(low).div(size), 0, 1).mul(vec3(x - 1, y - 1, z - 1)).add(0.5);
        return texture3D(this.map, vec3(spot.x.div(x), spot.y.div(y), spot.z.add(layer.mul(z)).div(z * SLOTS)), float(0) as never) as unknown as Node<'vec4'>;
      };
      const bent = crumpled(at as unknown as Vec3Node, n as unknown as Vec3Node, read, 0.38);
      worn.assign(read(at as unknown as Vec3Node).w);
      n.assign(bent.normal);
      at.assign(bent.place);
    });
    return { place: at as unknown as Vec3Node, normal: n as unknown as Vec3Node, worn: worn as unknown as FloatNode };
  }
}
