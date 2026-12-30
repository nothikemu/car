import { smoothstep } from '../../core/math';
import type { Land } from './land';
import { createRoadPoint, type Joint, type Road, type RoadPoint } from './road';

/** Triangles for a strip along a road. Positions are measured from `origin`, in world meters. */
export interface Strip {
  origin: { x: number; y: number; z: number };
  positions: Float32Array;
  normals: Float32Array;
  /** Meters right of the middle, and meters along the road. */
  uvs: Float32Array;
  /** Unit vector to the right of the road. */
  rights: Float32Array;
  /** Half the width of the pavement, how much of a side road's mouth is here on the left and on the right, and how much the road joins another here. */
  marks: Float32Array;
  indices: Uint32Array;
}

/** A stretch of road side that another road opens into. */
export interface Mouth {
  side: -1 | 1;
  from: number;
  to: number;
}

/** Radius of the rounded corners where roads meet. */
export const CORNER: Record<Road['kind'], number> = { highway: 16, coast: 11, pass: 8, lane: 6, street: 3.2, dirt: 6, runway: 10 };
/** Grass beside a road is drawn with it, this far out, so that its edge follows the road exactly. */
export const VERGE = 3.4;

/** Where side roads open into each road. */
export function findMouths(roads: readonly Road[]): Mouth[][] {
  const out: Mouth[][] = roads.map(() => []);
  for (const road of roads) {
    for (const [joint, at] of [[road.record.start, 0], [road.record.end, road.length]] as const) {
      if (!joint || joint.side === 0) continue;
      const reach = road.pointAt(at).half + CORNER[road.kind];
      out[joint.road]!.push({ side: joint.side, from: joint.s - reach, to: joint.s + reach });
    }
  }
  return out;
}

/** Whether a side road opens at a distance along a road, on one side of it. */
export function isMouth(road: Road, mouths: readonly Mouth[], s: number, side: number, room = 0): boolean {
  return mouths.some((m) => {
    if (m.side !== side) return false;
    const off = road.record.closed ? road.wrap(s - m.from + road.length / 2) - road.length / 2 : s - m.from;
    return off > -room && off < m.to - m.from + room;
  });
}

/** Half the width of the pavement near the end of a road, where it opens up toward the road it joins. */
export function openedHalf(roads: readonly Road[], road: Road, s: number, half: number): number {
  let widest = half;
  for (const [joint, d] of [[road.record.start, s], [road.record.end, road.length - s]] as const) {
    if (!joint || joint.side === 0) continue;
    const r = CORNER[road.kind];
    const off = d - roads[joint.road]!.pointAt(joint.s).flat;
    if (off < r) widest = Math.max(widest, half + r - Math.sqrt(Math.max(r * r - (r - Math.max(off, 0)) ** 2, 0)));
  }
  return widest;
}

/** Distances along a road where cross sections go: closer together where it bends or meets another. */
function rows(road: Road, from: number, to: number, mouths: readonly Mouth[]): number[] {
  // The pavement widens at once where a mouth begins, so there is a section on either side of that.
  const edges = mouths.flatMap((m) => [m.from, m.to]).map((s) => road.wrap(s)).flatMap((s) => [s - 0.04, s + 0.04]);
  const plain = spread(road, from, to);
  return [...plain, ...edges.filter((s) => s > from && s < to)].sort((a, b) => a - b);
}

function spread(road: Road, from: number, to: number): number[] {
  const out = [from];
  const p = createRoadPoint();
  for (let s = from; s < to; ) {
    road.pointAt(s, p);
    const bend = Math.abs(p.curvature);
    let step = bend > 1 / 45 ? 2 : bend > 1 / 140 ? 4 : 8;
    const toEnd = Math.min(road.record.start && road.record.start.side ? s : Infinity, road.record.end && road.record.end.side ? road.length - s : Infinity);
    if (toEnd < 34) step = 1;
    s = Math.min(s + step, to);
    if (to - s < 0.5) s = to;
    out.push(s);
  }
  return out;
}

export class Ribbons {
  readonly mouths: Mouth[][];

  constructor(private readonly land: Land) {
    this.mouths = findMouths(land.roads);
  }

  /** How far a road's end reaches into the road it joins before its own surface starts. */
  private cut(joint: Joint | null): number {
    if (!joint || joint.side === 0) return 0;
    return this.land.roads[joint.road]!.pointAt(joint.s).flat;
  }

  /** The part of a road that is drawn: without what lies inside the roads it joins. */
  drawn(road: Road): [from: number, to: number] {
    return [Math.max(this.cut(road.record.start) - 1.5, 0), road.length - Math.max(this.cut(road.record.end) - 1.5, 0)];
  }

  /** Half the width of the pavement, opened up where the road meets another. */
  private halfAt(road: Road, s: number, p: RoadPoint): { half: number; join: number } {
    const half = openedHalf(this.land.roads, road, s, p.half);
    let join = 0;
    for (const [joint, d] of [[road.record.start, s], [road.record.end, road.length - s]] as const) {
      if (!joint || joint.side === 0) continue;
      // Its sign says which end this is, and so which side of the road leads up to the other one.
      const near = smoothstep(26, 0, d - this.cut(joint));
      if (near > Math.abs(join)) join = joint === road.record.end ? near : -near;
    }
    return { half, join };
  }

  /** Brings a point of a road's end onto the edge of the road it joins, so that the two meet without overlap. */
  private trim(road: Road, s: number, lateral: number): number {
    for (const [joint, at, way] of [[road.record.start, 0, 1], [road.record.end, road.length, -1]] as const) {
      if (!joint || joint.side === 0) continue;
      const main = this.land.roads[joint.road]!;
      const edge = this.cut(joint) - 0.02;
      if (Math.abs(s - at) > edge + 14) continue;
      let at_ = s;
      for (let i = 0; i < 5; i++) {
        const spot = road.offsetAt(at_, lateral);
        const inside = edge - main.project(spot.x, spot.z, joint.s).lateral * joint.side;
        if (inside <= 0) break;
        at_ += inside * way;
      }
      return at_;
    }
    return s;
  }

  /**
   * A strip between lateral lines. `lines` gives, for half the width of the pavement and of the flat strip, how far
   * right of the middle each line runs, and `lift` how high each lies above the road's plane, or null for the land.
   * Both are told whether a side road opens on the left and on the right.
   */
  build(road: Road, from: number, to: number, lines: (half: number, flat: number, left: boolean, right: boolean) => number[], lift: (line: number, left: boolean, right: boolean) => number | null): Strip {
    const p = createRoadPoint();
    const sections = rows(road, from, to, this.mouths[road.index]!);
    const middle = road.pointAt((from + to) / 2);
    const origin = { x: middle.x, y: middle.y, z: middle.z };
    const across = lines(1, 2, false, false).length;
    const count = sections.length * across;
    const strip: Strip = {
      origin,
      positions: new Float32Array(count * 3),
      normals: new Float32Array(count * 3),
      uvs: new Float32Array(count * 2),
      rights: new Float32Array(count * 3),
      marks: new Float32Array(count * 4),
      indices: new Uint32Array((sections.length - 1) * (across - 1) * 6),
    };
    const mouths = this.mouths[road.index]!;
    sections.forEach((s, row) => {
      road.pointAt(s, p);
      const { half, join } = this.halfAt(road, s, p);
      const [left, right] = [isMouth(road, mouths, s, -1), isMouth(road, mouths, s, 1)];
      const marks = [half, Number(left), Number(right), join];
      lines(half, p.flat + half - p.half, left, right).forEach((lateral, line) => {
        const v = row * across + line;
        const at = this.trim(road, s, lateral);
        const q = at === s ? p : road.pointAt(at);
        const [sin, cos] = [Math.sin(q.heading), Math.cos(q.heading)];
        const [x, z] = [q.x + cos * lateral, q.z - sin * lateral];
        const high = lift(line, left, right);
        let y = q.y + lateral * q.bank + (high ?? 0);
        let [dx, dz] = [-sin * q.grade + cos * q.bank, -cos * q.grade - sin * q.bank];
        if (high === null) {
          y = this.land.height(x, z);
          const e = 0.8;
          dx = (this.land.height(x + e, z) - this.land.height(x - e, z)) / (2 * e);
          dz = (this.land.height(x, z + e) - this.land.height(x, z - e)) / (2 * e);
        }
        const k = 1 / Math.hypot(dx, 1, dz);
        strip.positions.set([x - origin.x, y - origin.y, z - origin.z], v * 3);
        strip.normals.set([-dx * k, k, -dz * k], v * 3);
        strip.uvs.set([lateral, at], v * 2);
        strip.rights.set([cos, 0, -sin], v * 3);
        strip.marks.set(marks, v * 4);
      });
    });
    let i = 0;
    for (let row = 0; row < sections.length - 1; row++) {
      for (let line = 0; line < across - 1; line++) {
        const a = row * across + line;
        strip.indices.set([a, a + 1, a + across, a + 1, a + across + 1, a + across], i);
        i += 6;
      }
    }
    return strip;
  }

  /**
   * Pulls a cross section along one side of a road, for rails and walls. The section is a list of points: meters out from
   * the edge of the flat strip, and meters up from it.
   */
  extrude(road: Road, side: -1 | 1, from: number, to: number, section: readonly (readonly [out: number, up: number])[], step = 4): Omit<Strip, 'marks' | 'rights'> {
    const count = Math.max(Math.ceil((to - from) / step), 1) + 1;
    const p = createRoadPoint();
    const middle = road.pointAt((from + to) / 2);
    const origin = { x: middle.x, y: middle.y, z: middle.z };
    // Every face gets points of its own, so that its edges stay sharp.
    const faces = section.length - 1;
    const positions = new Float32Array(count * faces * 2 * 3);
    const normals = new Float32Array(positions.length);
    const uvs = new Float32Array(count * faces * 2 * 2);
    const indices = new Uint32Array((count - 1) * faces * 6);
    let run = 0;
    const lengths = section.slice(1).map(([o, u], i) => Math.hypot(o - section[i]![0], u - section[i]![1]));
    for (let row = 0, i = 0; row < count; row++) {
      const s = from + ((to - from) * row) / (count - 1);
      road.pointAt(s, p);
      const [rx, rz] = [Math.cos(p.heading) * side, -Math.sin(p.heading) * side];
      run = 0;
      for (let f = 0; f < faces; f++) {
        const [a, b] = [section[f]!, section[f + 1]!];
        const [no, nu] = [(a[1] - b[1]) / lengths[f]!, (b[0] - a[0]) / lengths[f]!];
        for (const [e, [out, up]] of [a, b].entries()) {
          const v = (row * faces + f) * 2 + e;
          const lateral = p.flat + out;
          positions.set([p.x + rx * lateral - origin.x, p.y + p.bank * p.flat * side + up - origin.y, p.z + rz * lateral - origin.z], v * 3);
          normals.set([rx * no, nu, rz * no], v * 3);
          uvs.set([run + e * lengths[f]!, s - from], v * 2);
        }
        run += lengths[f]!;
        if (row < count - 1) {
          const v = (row * faces + f) * 2;
          const w = v + faces * 2;
          const quad = side > 0 ? [v, v + 1, w, v + 1, w + 1, w] : [v, w, v + 1, v + 1, w, w + 1];
          indices.set(quad, i);
          i += 6;
        }
      }
    }
    return { origin, positions, normals, uvs, indices };
  }
}
