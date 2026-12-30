import { clamp, wrapAngle } from '../core/math';
import type { Land } from '../world/island/land';
import { CORNER } from '../world/island/ribbons';
import { Road, STEP, type Joint } from '../world/island/road';

/** A place on a road: meters along it, a share of its length below 1, its end, or the name of the first road of that name it meets. */
export type Where = number | 'end' | (string & {});

/** One road of a route, from here to there. On a road that is a loop, `way` tells which way round. */
export interface Leg {
  road: string;
  from: Where;
  to: Where;
  way?: 1 | -1;
}

export interface RouteSpec {
  legs: readonly Leg[];
  /** Whether the end leads back into the start. */
  closed?: boolean;
}

/** Grip on gravel compared to asphalt, as a careful driver counts on it. */
const GRAVEL = 0.64;
/** Around a junction the pavement is measured, this far along the route and up to this far to each side, in meters. */
const AROUND = 34;
const WIDEST = 9;
const PROBE = 0.25;

interface Sample {
  x: number;
  y: number;
  z: number;
  bank: number;
  half: number;
  flat: number;
  loose: number;
}

/** A way over the island that a race follows. It has a middle like a road, and knows how much room there is on either side of it. */
export class Route {
  /** Runs along the middle of the roads and in smooth curves through the junctions. Always driven forward. */
  readonly path: Road;
  /** Meters of pavement to the left and to the right of the middle, for each of its points. */
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** Grip of the surface compared to asphalt, for each point. */
  readonly grip: Float32Array;
  /** Distances along the route where it turns from one road into another. */
  readonly turns: number[] = [];

  constructor(
    private readonly land: Land,
    spec: RouteSpec,
  ) {
    const samples = this.trace(spec);
    const closed = spec.closed ?? false;
    const { record, places } = resample(samples, closed, this.turns);
    this.turns = places;
    this.path = new Road(record, -1);
    this.left = record.half.slice();
    this.right = record.half.slice();
    this.grip = Float32Array.from(record.bridge, (loose) => (loose ? GRAVEL : 1));
    record.bridge.fill(0);
    for (const turn of this.turns) this.measure(turn);
  }

  get length(): number {
    return this.path.length;
  }

  get closed(): boolean {
    return this.path.record.closed;
  }

  /** Points of the route, `STEP` meters apart. */
  get count(): number {
    return this.path.count;
  }

  /** All spots in turn, about a meter apart, with the middle of the roads swung through each junction. */
  private trace({ legs, closed }: RouteSpec): Sample[] {
    const { land } = this;
    const parts = legs.map(({ road: name, from, to, way }) => {
      const road = land.road(name);
      const [a, b] = [this.find(road, from), this.find(road, to)];
      const forward = way ?? (road.record.closed || b >= a ? 1 : -1);
      const long = road.record.closed ? road.wrap((b - a) * forward) || road.length : Math.abs(b - a);
      return { road, from: a, way: forward, long, cut: { start: 0, end: 0 } };
    });
    const at = (part: (typeof parts)[number], s: number) => {
      const p = part.road.pointAt(part.from + part.way * s);
      return { ...p, heading: p.heading + (part.way < 0 ? Math.PI : 0), bank: p.bank * part.way };
    };

    // How much of each road the curves take away.
    const joints = parts.map((part, i) => {
      const next = parts[i + 1] ?? (closed ? parts[0]! : null);
      if (!next || (next === part && part.road.record.closed)) return null;
      const [p, q] = [at(part, part.long), at(next, 0)];
      const angle = Math.abs(wrapAngle(q.heading - p.heading));
      const corner = Math.min(CORNER[part.road.kind], CORNER[next.road.kind]) + Math.min(p.half, q.half);
      const cut = clamp(corner * Math.tan(Math.min(angle, 2.4) / 2), 4, 40);
      part.cut.end = next.cut.start = cut;
      return { next, cut, handle: (4 / 3) * Math.tan(angle / 4) * (cut / Math.tan(Math.max(angle, 0.05) / 2)) };
    });

    const out: Sample[] = [];
    let long = 0;
    const add = (sample: Sample) => {
      const last = out.at(-1);
      if (last) long += Math.hypot(sample.x - last.x, sample.z - last.z);
      out.push(sample);
    };
    parts.forEach((part, i) => {
      const [start, end] = [part.cut.start, part.long - part.cut.end];
      const loose = part.road.kind === 'dirt' ? 1 : 0;
      const steps = Math.max(Math.round(end - start), 1);
      for (let k = 0; k <= steps; k++) add({ ...at(part, start + ((end - start) * k) / steps), loose });
      const joint = joints[i];
      if (!joint) return;
      const { next, cut, handle } = joint;
      const [p, q] = [at(part, end), at(next, cut)];
      const [hx, hz] = [p.x - Math.sin(p.heading) * handle, p.z - Math.cos(p.heading) * handle];
      const [kx, kz] = [q.x + Math.sin(q.heading) * handle, q.z + Math.cos(q.heading) * handle];
      const bends = Math.max(Math.round(cut * 1.6), 4);
      this.turns.push(long + cut * 0.8);
      for (let k = 1; k < bends; k++) {
        const t = k / bends;
        const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        const mix = (u: number, v: number) => u + (v - u) * t;
        add({ x: a * p.x + b * hx + c * kx + d * q.x, z: a * p.z + b * hz + c * kz + d * q.z, y: mix(p.y, q.y), bank: 0, half: mix(p.half, q.half), flat: mix(p.flat, q.flat), loose: next.road.kind === 'dirt' && t > 0.5 ? 1 : loose });
      }
    });
    return out;
  }

  /** Meters along a road to a place on it. */
  private find(road: Road, where: Where): number {
    if (where === 'end') return road.length;
    if (typeof where === 'number') return where > 0 && where < 1 ? where * road.length : where;
    for (const other of this.land.roads) {
      if (other.record.name !== where) continue;
      const meets = (joint: Joint | null, index: number) => joint !== null && joint.road === index;
      if (meets(other.record.start, road.index)) return other.record.start!.s;
      if (meets(other.record.end, road.index)) return other.record.end!.s;
      if (meets(road.record.start, other.index)) return 0;
      if (meets(road.record.end, other.index)) return road.length;
    }
    throw new Error(`${road.record.name} does not meet ${where}`);
  }

  /** Feels its way outward from the middle to see how much pavement there is around a junction. */
  private measure(turn: number): void {
    const { path, left, right } = this;
    for (let s = turn - AROUND; s <= turn + AROUND; s += STEP) {
      if (!this.closed && (s < 0 || s > this.length)) continue;
      const k = Math.round(path.wrap(s) / STEP) % this.count;
      const p = path.pointAt(k * STEP);
      for (const [side, room] of [[-1, left], [1, right]] as const) {
        let free = 0;
        while (free < WIDEST && this.isPaved(p.x + Math.cos(p.heading) * side * (free + PROBE), p.z - Math.sin(p.heading) * side * (free + PROBE))) free += PROBE;
        room[k] = free;
      }
    }
  }

  private isPaved(x: number, z: number): boolean {
    const hit = this.land.nearestRoad(x, z, 0);
    return hit !== null && this.land.isPaved(hit);
  }
}

/** Points at equal distances along a line of samples, in the form of a road's record. */
function resample(samples: readonly Sample[], closed: boolean, turns: readonly number[]) {
  const all = closed ? [...samples, samples[0]!] : samples;
  const at = [0];
  for (let i = 1; i < all.length; i++) at.push(at[i - 1]! + Math.hypot(all[i]!.x - all[i - 1]!.x, all[i]!.z - all[i - 1]!.z));
  const total = at.at(-1)!;
  const stretches = Math.max(Math.round(total / STEP), 4);
  const count = closed ? stretches : stretches + 1;
  const arrays = { x: new Float32Array(count), y: new Float32Array(count), z: new Float32Array(count), bank: new Float32Array(count), half: new Float32Array(count), flat: new Float32Array(count) };
  const loose = new Uint8Array(count);
  for (let k = 0, i = 0; k < count; k++) {
    const s = (k / stretches) * total;
    while (i < all.length - 2 && at[i + 1]! < s) i++;
    const t = clamp((s - at[i]!) / Math.max(at[i + 1]! - at[i]!, 1e-6), 0, 1);
    for (const name of ['x', 'y', 'z', 'bank', 'half', 'flat'] as const) arrays[name][k] = all[i]![name] + (all[i + 1]![name] - all[i]![name]) * t;
    loose[k] = all[t < 0.5 ? i : i + 1]!.loose;
  }
  const none = new Float32Array(0);
  const record = { name: 'route', kind: 'coast' as const, closed, start: null, end: null, ...arrays, cut: [none, none] as [Float32Array, Float32Array], fill: [none, none] as [Float32Array, Float32Array], bridge: loose };
  return { record, places: turns.map((s) => (s / total) * stretches * STEP) };
}
