import { CURB, isSquare, type Land } from '../island/land';
import type { Road } from '../island/road';

/** A piece of pavement along one side of a street that one can walk along without crossing a road. */
export interface Walk {
  road: Road;
  side: -1 | 1;
  from: number;
  to: number;
  /** Where people walk, in meters from the middle of the road: the nearer and the farther track. */
  near: number;
  far: number;
}

/** People keep this far from a corner, and shorter pieces are not worth a walk, in meters. */
const CORNER = 1.6;
const SHORTEST = 16;
/** Cars stand with two wheels on the curb. Beyond them there is room to walk. */
export const BESIDE_CARS = 1.55;

/** Every sidewalk of the town, and the two sides of the square along the harbor. */
export function walks(land: Land): Walk[] {
  const out: Walk[] = [];
  const run = (road: Road, side: -1 | 1, near: (s: number) => number, far: (s: number) => number, open: (s: number) => boolean) => {
    let from = -1;
    for (let s = 0; s <= road.length; s += 2) {
      const walkable = open(s) && s < road.length - 1;
      if (walkable && from < 0) from = s;
      if (walkable || from < 0) continue;
      const [a, b] = [from + CORNER, s - 2 - CORNER];
      if (b - a > SHORTEST) out.push({ road, side, from: a, to: b, near: near((a + b) / 2), far: far((a + b) / 2) });
      from = -1;
    }
  };
  /** Whether the curb is there at all: it ends where another road comes in. */
  const curbAt = (road: Road, side: -1 | 1) => (s: number) => {
    const p = road.pointAt(s);
    const at = road.offsetAt(s, side * (p.half + 1));
    const hit = land.nearestRoad(at.x, at.z, 0);
    return hit !== null && hit.road === road && !land.isPaved(hit);
  };
  for (const road of land.roads) {
    if (road.kind !== 'street') continue;
    for (const side of [-1, 1] as const) run(road, side, (s) => road.pointAt(s).half + BESIDE_CARS, (s) => road.pointAt(s).flat - 0.35, curbAt(road, side));
  }
  const ring = land.road('Ring Road');
  const square = (s: number) => isSquare(ring, s) && isSquare(ring, Math.min(s + 8, ring.length)) && isSquare(ring, Math.max(s - 8, 0));
  run(ring, 1, (s) => ring.pointAt(s).half + 0.45, (s) => ring.pointAt(s).half + 0.95, (s) => square(s) && curbAt(ring, 1)(s));
  // A promenade behind the palms, and one along the water.
  run(ring, -1, (s) => ring.pointAt(s).half + 7.2, (s) => ring.pointAt(s).half + 9.4, square);
  run(ring, -1, (s) => ring.record.square![Math.round(s / 4)]! - 5.6, (s) => ring.record.square![Math.round(s / 4)]! - 3.2, square);
  return out;
}

/** A spot on a walk, `off` meters from the middle of its road. */
export function spotOn({ road, side }: Walk, s: number, off: number): { x: number; y: number; z: number; heading: number } {
  const { x, y, z, heading } = road.offsetAt(s, side * off);
  return { x, y: y + CURB, z, heading };
}
