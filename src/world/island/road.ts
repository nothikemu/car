import { clamp, lerp } from '../../core/math';

export type RoadKind = 'highway' | 'coast' | 'pass' | 'lane' | 'street' | 'dirt' | 'runway';

/** Where the end of a road meets another one: how far along it, and from which side. Side 0 goes on where it ends. */
export interface Joint {
  road: number;
  s: number;
  side: -1 | 0 | 1;
}

/** A road as it comes from the island's file: one value of each kind every `STEP` meters. */
export interface RoadRecord {
  name: string;
  kind: RoadKind;
  closed: boolean;
  start: Joint | null;
  end: Joint | null;
  x: Float32Array;
  z: Float32Array;
  y: Float32Array;
  /** Rise per meter to the right. */
  bank: Float32Array;
  /** Half the width of the pavement, and of pavement and flat strip together. */
  half: Float32Array;
  flat: Float32Array;
  /** How steeply the ground is cut going up from the road and filled going down from it: left, right. */
  cut: [Float32Array, Float32Array];
  fill: [Float32Array, Float32Array];
  bridge: Uint8Array;
  /** Half the width out to the end of a paved square on the left side, where there is one. */
  square?: Float32Array;
}

export const STEP = 4;

/** The middle of a road at one spot. Headings are zero toward -Z and grow to the left, as for cars. */
export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Left positive, in 1/m. */
  curvature: number;
  /** Rise per meter ahead, and per meter to the right. */
  grade: number;
  bank: number;
  half: number;
  flat: number;
}

export const createRoadPoint = (): RoadPoint => ({ x: 0, y: 0, z: 0, heading: 0, curvature: 0, grade: 0, bank: 0, half: 0, flat: 0 });

/** A smooth road through the points of its record. */
export class Road {
  readonly length: number;
  readonly count: number;

  constructor(
    readonly record: RoadRecord,
    readonly index: number,
  ) {
    this.count = record.x.length;
    this.length = (record.closed ? this.count : this.count - 1) * STEP;
  }

  get kind(): RoadKind {
    return this.record.kind;
  }

  /** Number of stretches between points. */
  get stretches(): number {
    return this.record.closed ? this.count : this.count - 1;
  }

  /** Brings a distance onto the road: around a loop, or to the nearer end. */
  wrap(s: number): number {
    if (!this.record.closed) return clamp(s, 0, this.length);
    const r = s - this.length * Math.floor(s / this.length);
    return r >= this.length ? 0 : r;
  }

  /** The index of a point some steps on from another. */
  index_(k: number): number {
    return this.record.closed ? ((k % this.count) + this.count) % this.count : clamp(k, 0, this.count - 1);
  }

  pointAt(s: number, out: RoadPoint = createRoadPoint()): RoadPoint {
    const at = this.wrap(s) / STEP;
    const k = Math.min(Math.floor(at), this.stretches - 1);
    return this.between(k, at - k, out);
  }

  /** A point on the curve between two of the road's points. */
  between(k: number, t: number, out: RoadPoint): RoadPoint {
    const { x, z, y, bank, half, flat } = this.record;
    const [a, b, c, d] = [this.index_(k - 1), this.index_(k), this.index_(k + 1), this.index_(k + 2)];
    const first = a === b;
    const last = c === d;
    // Slopes at both ends of the stretch, straight on where the road starts or stops.
    const slopes = (v: Float32Array): [number, number] => {
      const step = v[c]! - v[b]!;
      return [first ? step : (v[c]! - v[a]!) / 2, last ? step : (v[d]! - v[b]!) / 2];
    };
    const [t2, t3] = [t * t, t * t * t];
    const curve = (v: Float32Array, [m0, m1]: [number, number]) =>
      (2 * t3 - 3 * t2 + 1) * v[b]! + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * v[c]! + (t3 - t2) * m1;
    const rate = (v: Float32Array, [m0, m1]: [number, number]) => (6 * t2 - 6 * t) * (v[b]! - v[c]!) + (3 * t2 - 4 * t + 1) * m0 + (3 * t2 - 2 * t) * m1;
    const bend = (v: Float32Array, [m0, m1]: [number, number]) => (12 * t - 6) * (v[b]! - v[c]!) + (6 * t - 4) * m0 + (6 * t - 2) * m1;

    const [sx, sz, sy] = [slopes(x), slopes(z), slopes(y)];
    const [dx, dz] = [rate(x, sx), rate(z, sz)];
    const speed = Math.hypot(dx, dz) || 1;
    out.x = curve(x, sx);
    out.z = curve(z, sz);
    out.y = curve(y, sy);
    out.heading = Math.atan2(-dx, -dz);
    out.curvature = (dz * bend(x, sx) - dx * bend(z, sz)) / speed ** 3;
    out.grade = rate(y, sy) / speed;
    out.bank = lerp(bank[b]!, bank[c]!, t);
    out.half = lerp(half[b]!, half[c]!, t);
    out.flat = lerp(flat[b]!, flat[c]!, t);
    return out;
  }

  /** A spot `lateral` meters to the right of the middle, and the way the road runs there. */
  offsetAt(s: number, lateral: number): { x: number; y: number; z: number; heading: number } {
    const p = this.pointAt(s);
    return { x: p.x + Math.cos(p.heading) * lateral, y: p.y + p.bank * lateral, z: p.z - Math.sin(p.heading) * lateral, heading: p.heading };
  }

  /**
   * The nearest point on the road. Pass the previous result's `s` as a hint when following something that moves: it
   * skips the search along the whole road.
   */
  project(x: number, z: number, hint?: number): { s: number; lateral: number } {
    const { record, count } = this;
    let best = 0;
    let bestDistance = Infinity;
    const look = (k: number) => {
      const i = this.index_(k);
      const d = (record.x[i]! - x) ** 2 + (record.z[i]! - z) ** 2;
      if (d < bestDistance) [bestDistance, best] = [d, i];
    };
    if (hint !== undefined) {
      const middle = Math.round(this.wrap(hint) / STEP);
      for (let k = middle - 12; k <= middle + 12; k++) look(k);
    }
    if (hint === undefined || bestDistance > 60 ** 2) for (let k = 0; k < count; k++) look(k);

    let s = best * STEP;
    const p = createRoadPoint();
    for (let i = 0; i < 6; i++) {
      this.pointAt(s, p);
      const ahead = -(x - p.x) * Math.sin(p.heading) - (z - p.z) * Math.cos(p.heading);
      const lateral = (x - p.x) * Math.cos(p.heading) - (z - p.z) * Math.sin(p.heading);
      const step = clamp(ahead / Math.max(1 + p.curvature * lateral, 0.3), -STEP, STEP);
      s = this.wrap(s + step);
      if (Math.abs(step) < 1e-4) break;
    }
    this.pointAt(s, p);
    return { s, lateral: (x - p.x) * Math.cos(p.heading) - (z - p.z) * Math.sin(p.heading) };
  }
}
