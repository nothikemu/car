/**
 * The centerline of a closed road, built the way real highways are: straights joined to constant-radius curves by
 * spirals, so the steering wheel eases in and out of every bend.
 *
 * Heading zero runs toward -Z, positive curvature turns left, and lateral offsets are positive to the right.
 */

/** A stretch whose curvature (1/m) changes evenly from `from` to `to`. */
export interface PathSegment {
  length: number;
  from: number;
  to: number;
}

export interface PathPoint {
  x: number;
  z: number;
  heading: number;
  curvature: number;
}

export interface PathPosition {
  /** Distance along the path. */
  s: number;
  /** Distance to the right of the centerline. */
  lateral: number;
}

export function straight(length: number): PathSegment[] {
  return [{ length, from: 0, to: 0 }];
}

/** Turns by `degrees` (left positive) at `radius`, with a spiral of the given length at each end. */
export function turn(degrees: number, radius: number, spiral: number): PathSegment[] {
  const curvature = Math.sign(degrees) / radius;
  const arc = (Math.abs(degrees) * Math.PI * radius) / 180 - spiral;
  if (arc < 0) throw new Error(`A ${degrees} degree turn at ${radius} m is too short for ${spiral} m spirals`);

  const constant = { length: arc, from: curvature, to: curvature };
  if (spiral === 0) return [constant];
  return [{ length: spiral, from: 0, to: curvature }, constant, { length: spiral, from: curvature, to: 0 }];
}

/** Sample points and weights for a 4-point Gauss-Legendre integral over [0, 1]. */
const GAUSS = [
  [0.06943184420297371, 0.17392742256872692],
  [0.33000947820757187, 0.32607257743127308],
  [0.66999052179242813, 0.32607257743127308],
  [0.93056815579702629, 0.17392742256872692],
] as const;

const MAX_PIECE = 10;

/** Short stretch with its start worked out, so any point inside it is one small integral away. */
interface Piece {
  s: number;
  x: number;
  z: number;
  heading: number;
  curvature: number;
  /** Change of curvature per meter. */
  bend: number;
}

function along(piece: Piece, d: number, out: PathPoint): PathPoint {
  let x = piece.x;
  let z = piece.z;
  for (const [at, weight] of GAUSS) {
    const t = at * d;
    const h = piece.heading + piece.curvature * t + 0.5 * piece.bend * t * t;
    x -= Math.sin(h) * weight * d;
    z -= Math.cos(h) * weight * d;
  }
  out.x = x;
  out.z = z;
  out.heading = piece.heading + piece.curvature * d + 0.5 * piece.bend * d * d;
  out.curvature = piece.curvature + piece.bend * d;
  return out;
}

const point = (): PathPoint => ({ x: 0, z: 0, heading: 0, curvature: 0 });

export class RoadPath {
  readonly length: number;
  /** Where the last segment stops. On a closed road this is the start again, one full turn later. */
  readonly end: Readonly<PathPoint>;
  private readonly pieces: Piece[] = [];

  constructor(segments: PathSegment[]) {
    const end = point();
    let s = 0;
    for (const { length, from, to } of segments) {
      if (length <= 0) continue;
      const count = Math.ceil(length / MAX_PIECE);
      const size = length / count;
      const bend = (to - from) / length;
      for (let i = 0; i < count; i++) {
        const piece: Piece = { s, x: end.x, z: end.z, heading: end.heading, curvature: from + bend * size * i, bend };
        this.pieces.push(piece);
        along(piece, size, end);
        s += size;
      }
    }
    this.length = s;
    this.end = end;
  }

  /** Brings a distance into [0, length). */
  wrap(s: number): number {
    const r = s - this.length * Math.floor(s / this.length);
    return r >= this.length ? 0 : r;
  }

  pointAt(s: number, out: PathPoint = point()): PathPoint {
    const at = this.wrap(s);
    let lo = 0;
    let hi = this.pieces.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pieces[mid]!.s <= at) lo = mid;
      else hi = mid - 1;
    }
    const piece = this.pieces[lo]!;
    return along(piece, at - piece.s, out);
  }

  /** A spot `lateral` meters to the right of the centerline, and the way the road runs there. */
  offsetAt(s: number, lateral: number): { x: number; z: number; heading: number } {
    const p = this.pointAt(s);
    return { x: p.x + Math.cos(p.heading) * lateral, z: p.z - Math.sin(p.heading) * lateral, heading: p.heading };
  }

  /**
   * The nearest point on the path. Pass the previous result's `s` as a hint when following something that moves:
   * it skips the search along the whole road.
   */
  project(x: number, z: number, hint?: number): PathPosition {
    if (hint !== undefined) {
      const near = this.refine(x, z, hint);
      if (near && Math.abs(near.lateral) < 50) return near;
    }

    let best = 0;
    let bestDistance = Infinity;
    for (const piece of this.pieces) {
      const d = (piece.x - x) ** 2 + (piece.z - z) ** 2;
      if (d < bestDistance) {
        bestDistance = d;
        best = piece.s;
      }
    }
    return this.refine(x, z, best) ?? this.lateralAt(x, z, best);
  }

  /** Newton steps toward the point where the line to (x, z) meets the path at a right angle. */
  private refine(x: number, z: number, from: number): PathPosition | undefined {
    const p = point();
    let s = from;
    for (let i = 0; i < 20; i++) {
      this.pointAt(s, p);
      const [dx, dz] = [x - p.x, z - p.z];
      const ahead = -dx * Math.sin(p.heading) - dz * Math.cos(p.heading);
      const lateral = dx * Math.cos(p.heading) - dz * Math.sin(p.heading);
      const step = Math.min(Math.max(ahead / Math.max(1 + p.curvature * lateral, 0.2), -40), 40);
      s += step;
      if (Math.abs(step) < 1e-7) return this.lateralAt(x, z, s);
    }
    return undefined;
  }

  private lateralAt(x: number, z: number, s: number): PathPosition {
    const p = this.pointAt(s);
    return { s: this.wrap(s), lateral: (x - p.x) * Math.cos(p.heading) - (z - p.z) * Math.sin(p.heading) };
  }
}

/**
 * Joins parts into a loop. Exactly two parts are `'free'`: straights whose lengths are worked out so the end meets the
 * start. Everything is then scaled slightly so the loop is a whole number of `multiple` meters long.
 */
export function closeLoop(parts: (PathSegment[] | 'free')[], multiple: number): PathSegment[] {
  const turning = parts.flatMap((p) => (p === 'free' ? [] : p)).reduce((sum, p) => sum + ((p.from + p.to) / 2) * p.length, 0);
  if (Math.abs(Math.abs(turning) - 2 * Math.PI) > 1e-9) throw new Error('The turns must add up to a full circle');

  // With the free straights at zero length, see how far the end misses and which way each free straight points.
  const directions: [number, number][] = [];
  let [x, z, heading] = [0, 0, 0];
  for (const part of parts) {
    if (part === 'free') {
      directions.push([-Math.sin(heading), -Math.cos(heading)]);
      continue;
    }
    const { end } = new RoadPath(part);
    x += end.x * Math.cos(heading) + end.z * Math.sin(heading);
    z += -end.x * Math.sin(heading) + end.z * Math.cos(heading);
    heading += end.heading;
  }

  const [a, b] = directions;
  if (directions.length !== 2 || !a || !b) throw new Error('A loop needs exactly two free straights');
  const det = a[0] * b[1] - a[1] * b[0];
  if (Math.abs(det) < 1e-6) throw new Error('The free straights must point in different directions');
  const lengths = [(-x * b[1] + z * b[0]) / det, (-a[0] * z + a[1] * x) / det];
  if (lengths.some((l) => l < 1)) throw new Error(`A free straight would be ${lengths.map(Math.round)} m long`);

  let free = 0;
  const joined = parts.flatMap((p) => (p === 'free' ? straight(lengths[free++]!) : p));
  const total = joined.reduce((sum, p) => sum + p.length, 0);
  const scale = (Math.round(total / multiple) * multiple) / total;
  return joined.map((p) => ({ length: p.length * scale, from: p.from / scale, to: p.to / scale }));
}
