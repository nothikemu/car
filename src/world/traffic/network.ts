import type { Land } from '../island/land';
import type { Road, RoadKind } from '../island/road';
import { laneOf } from '../island/spots';

/** How a road is used every day: how fast, in m/s, and one car to so many meters in each direction. */
export const USE: Partial<Record<RoadKind, { speed: number; spacing: number }>> = {
  highway: { speed: 29, spacing: 78 },
  coast: { speed: 20.5, spacing: 115 },
  pass: { speed: 14.5, spacing: 215 },
  lane: { speed: 13, spacing: 260 },
  street: { speed: 9.5, spacing: 62 },
};

/** Another road that meets a road at `s`: from its right (1), its left (-1), or going on where it ends (0). */
export interface Crossroad {
  s: number;
  side: -1 | 0 | 1;
  road: Road;
  /** Where along the other road that is: at one of its ends, or, seen from a road that ends, somewhere along the main one. */
  at: number;
}

/** What everyday drivers know about the roads. */
export class Network {
  /** Share of their usual speed that everyone drives. Less in rain. */
  care = 1;
  /** For each road by its index: where others branch off, in the order along it. */
  readonly crossroads: Crossroad[][];
  /** Where a road that ends leads: at its start and at its end. */
  readonly ends: [Crossroad | null, Crossroad | null][];

  constructor(readonly land: Land) {
    this.crossroads = land.roads.map(() => []);
    this.ends = land.roads.map(() => [null, null]);
    for (const road of land.roads) {
      if (!USE[road.kind]) continue;
      for (const [which, joint, s] of [[0, road.record.start, 0], [1, road.record.end, road.length]] as const) {
        if (!joint) continue;
        const main = land.roads[joint.road]!;
        if (!USE[main.kind]) continue;
        this.ends[road.index]![which] = { s, side: joint.side, road: main, at: joint.s };
        const branch: Crossroad = { s: joint.s, side: joint.side, road, at: s };
        if (joint.side === 0) this.ends[main.index]![joint.s > main.length / 2 ? 1 : 0] = branch;
        else this.crossroads[main.index]!.push(branch);
      }
    }
    for (const list of this.crossroads) list.sort((a, b) => a.s - b.s);
  }

  /** Whether one can leave a road again at the end that lies in this direction. */
  leadsOn(road: Road, way: 1 | -1): boolean {
    return road.record.closed || this.ends[road.index]![way > 0 ? 1 : 0] !== null;
  }

  /** The next branch ahead, and how far it is. */
  nextBranch(road: Road, s: number, way: 1 | -1, within: number): { branch: Crossroad; ahead: number } | null {
    let best: { branch: Crossroad; ahead: number } | null = null;
    for (const branch of this.crossroads[road.index]!) {
      let ahead = (branch.s - s) * way;
      if (road.record.closed) ahead = road.wrap(ahead);
      if (ahead > 0 && ahead < within && (!best || ahead < best.ahead)) best = { branch, ahead };
    }
    return best;
  }
}

/** Meters right of a road's middle to keep to. `fast` picks the inner lane where there are two. */
export function laneFor(road: Road, way: 1 | -1, fast: boolean): number {
  if (road.kind === 'highway') return (fast ? 1.9 : 5.3) * way;
  return laneOf(road, way);
}
