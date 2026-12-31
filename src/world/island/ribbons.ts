import { clamp, smoothstep } from '../../core/math';
import type { Land } from './land';
import { createRoadPoint, type Joint, type Road } from './road';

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
/** Where another road runs, that grass goes this far down. */
const DUCKS = 0.35;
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

/** Where a road opens into another one. */
interface Opening {
  /** Meters along the road to its end there, and whether its count goes up or down from there. */
  at: number;
  way: 1 | -1;
  /** Meters from that end to where its middle comes out from under the main road. */
  edge: number;
  /** How much farther along the main road's edge lies for each meter to the right. Not 0 where the two meet at a slant. */
  slant: number;
}

const openings = new WeakMap<Road, readonly Opening[]>();

function openingsOf(roads: readonly Road[], road: Road): readonly Opening[] {
  let known = openings.get(road);
  if (!known) {
    known = ([[road.record.start, 0, 1], [road.record.end, road.length, -1]] as const).flatMap(([joint, at, way]) => {
      if (!joint || joint.side === 0) return [];
      const main = roads[joint.road]!.pointAt(joint.s);
      const { heading } = road.pointAt(at + way * main.flat);
      // Out of the main road, seen along the side road and across it.
      const [nx, nz] = [Math.cos(main.heading) * joint.side, -Math.sin(main.heading) * joint.side];
      const along = Math.max((-Math.sin(heading) * nx - Math.cos(heading) * nz) * way, 0.5);
      const across = Math.cos(heading) * nx - Math.sin(heading) * nz;
      return [{ at, way, edge: main.flat / along, slant: across / along }];
    });
    openings.set(road, known);
  }
  return known;
}

/** Meters from the middle to the edge of the pavement on one side, near the end of a road where it opens up toward the road it joins. */
export function openedHalf(roads: readonly Road[], road: Road, s: number, half: number, side: number): number {
  let widest = half;
  for (const { at, edge, slant } of openingsOf(roads, road)) {
    // A blunt corner needs less rounding.
    const r = CORNER[road.kind] / (1 + 1.5 * Math.max(side * slant, 0));
    const off = Math.abs(s - at) - edge + side * half * slant;
    if (off >= r) continue;
    // At a sharp corner no farther than to the middle of the main road.
    const most = side * slant < 0 ? Math.abs(s - at) / (-side * slant) : Infinity;
    widest = Math.max(widest, Math.min(half + r - Math.sqrt(Math.max(r * r - (r - Math.max(off, 0)) ** 2, 0)), most));
  }
  return widest;
}

/** Distances along a road where cross sections go: closer together where it bends or meets another. */
function rows(road: Road, from: number, to: number, mouths: readonly Mouth[]): number[] {
  // The pavement widens at once where a mouth begins, so there is a section on either side of that, and more in between.
  const edges = mouths.flatMap((m) => {
    const between = Array.from({ length: Math.max(Math.floor((m.to - m.from) / 1.5), 1) }, (_, i) => m.from + 1 + i * 1.5).filter((s) => s < m.to - 0.5);
    return [...[m.from, m.to].flatMap((s) => [road.wrap(s) - 0.04, road.wrap(s) + 0.04]), ...between.map((s) => road.wrap(s))];
  });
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

  /** How far the road leads up to another one: 0 not at all, 1 or -1 all the way, by which of its ends does. */
  private joinAt(road: Road, s: number): number {
    let join = 0;
    for (const [joint, d] of [[road.record.start, s], [road.record.end, road.length - s]] as const) {
      if (!joint || joint.side === 0) continue;
      const near = smoothstep(26, 0, d - this.cut(joint));
      if (near > Math.abs(join)) join = joint === road.record.end ? near : -near;
    }
    return join;
  }

  /**
   * Brings a point of a road's end onto the edge of the road it joins, so that the two meet without overlap. The very last
   * row also goes forward to that edge where it ends too early, as one corner of it does at a slant.
   */
  private trim(road: Road, s: number, lateral: number, last: boolean): number {
    for (const [joint, at, way] of [[road.record.start, 0, 1], [road.record.end, road.length, -1]] as const) {
      if (!joint || joint.side === 0) continue;
      const main = this.land.roads[joint.road]!;
      const edge = this.cut(joint) - 0.02;
      if (Math.abs(s - at) > edge + 14) continue;
      let at_ = s;
      for (let i = 0; i < 5; i++) {
        const spot = this.spot(road, at_, lateral);
        const inside = edge - main.project(spot.x, spot.z, joint.s).lateral * joint.side;
        if (inside <= 0 && !last) break;
        at_ += inside * way;
      }
      return at_;
    }
    return s;
  }

  /** A place beside a road, which goes straight on beyond its end. */
  private spot(road: Road, s: number, lateral: number): { x: number; z: number } {
    const { x, z, heading } = road.pointAt(s);
    const over = road.record.closed ? 0 : s - clamp(s, 0, road.length);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return { x: x + cos * lateral - sin * over, z: z - sin * lateral - cos * over };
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
    const ends = this.drawn(road);
    sections.forEach((s, row) => {
      road.pointAt(s, p);
      const join = this.joinAt(road, s);
      const [left, right] = [isMouth(road, mouths, s, -1), isMouth(road, mouths, s, 1)];
      const halves = [openedHalf(this.land.roads, road, s, p.half, -1), openedHalf(this.land.roads, road, s, p.half, 1)] as const;
      // The two sides of a road can open differently.
      const [onLeft, onRight] = halves.map((half) => lines(half, p.flat + half - p.half, left, right)) as [number[], number[]];
      onLeft.forEach((there, line) => {
        const lateral = there < 0 ? there : onRight[line]!;
        const half = lateral < 0 ? halves[0] : lateral > 0 ? halves[1] : (halves[0] + halves[1]) / 2;
        const marks = [half, Number(left), Number(right), join];
        const v = row * across + line;
        const at = this.trim(road, s, lateral, s === ends[0] || s === ends[1]);
        const q = at === s ? p : road.pointAt(at);
        const [sin, cos] = [Math.sin(q.heading), Math.cos(q.heading)];
        const { x, z } = this.spot(road, at, lateral);
        const high = lift(line, left, right);
        const seam = this.land.seam(road, at, x, z);
        let y = q.y + lateral * q.bank + seam + (high ?? 0);
        let [dx, dz] = [-sin * q.grade + cos * q.bank, -cos * q.grade - sin * q.bank];
        if (seam !== 0) [dx, dz] = [dx + (this.land.seam(road, at, x + 0.5, z) - seam) * 2, dz + (this.land.seam(road, at, x, z + 0.5) - seam) * 2];
        if (high === null) {
          // Goes under where another road runs.
          y = this.land.height(x, z) - (this.land.nearestRoad(x, z, 0, (other) => other !== road) ? DUCKS : 0);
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
