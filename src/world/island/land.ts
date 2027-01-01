import { clamp, lerp, smoothstep } from '../../core/math';
import { type Ground, type GroundPoint, Moisture, type Obstacle, type Surface, SURFACES } from '../../sim/ground';
import { readMap, type IslandData } from './data';
import { CORNER, findMouths, isMouth, openedHalf, type Mouth } from './ribbons';
import { createRoadPoint, Road, STEP, type Joint, type RoadPoint } from './road';

/** Roads shape the land this far beyond their flat strip, in meters. Farther out the stored map already knows. */
const REACH = 26;
/** Size of the squares that remember which roads are near. */
const SQUARE = 32;
/** Height of a sidewalk above its road, in meters. */
export const CURB = 0.13;
/** The quay: from the coast road to the water, along the front of the town. In meters from the middle of the road. */
const QUAY = 41.5;
/** Over this many meters a side road takes up the height and slope of the road it opens into, and how gently it lets go of them. */
const TILTS = 34;
const EASE = 8;
/** What a side road still lacks to the main road is made up within this many meters of the seam. */
const FADES = 14;
/** Lava rock and cinders begin around here. */
const BARE = 560;

/** Where a side road opens into a main one: what its surface still lacks to that of the main road, all along the seam. */
interface Seam {
  main: Road;
  joint: Joint;
  /** Meters along the side road to its end there, and from the middle of the main road to its edge. */
  at: number;
  flat: number;
  /** Every meter along the main road's edge, the joint in the middle. */
  lacks: Float32Array;
}

/** A road close to a spot. */
export interface RoadHit {
  road: Road;
  s: number;
  /** Meters to the right of the middle. */
  lateral: number;
  /** Meters beyond the flat strip. Negative on the road. */
  beyond: number;
  bridge: boolean;
  point: RoadPoint;
}

/** Whether a paved square lies to the left of a road at a distance along it. */
export function isSquare({ record, count }: Road, s: number): boolean {
  return record.square !== undefined && record.square[Math.min(Math.round(s / STEP), count - 1)]! === QUAY;
}

/** The island as something to stand on: its land, cut and filled along the roads, and the roads themselves. */
export class Land implements Ground {
  readonly moisture = new Moisture();
  /** What people made of a place: 0 if they left it alone, 1 for a mown lawn without trees, 2 for a floor where nothing grows. */
  tended: (x: number, z: number) => 0 | 1 | 2 = () => 0;
  readonly roads: Road[];
  /** Solid things other than the ground, from whoever put them there. */
  readonly solid: ((x: number, z: number, radius: number, out: Obstacle[]) => void)[] = [];
  /** For each square of the map: pairs of road and stretch that can matter there. */
  private readonly near: (Int32Array | undefined)[];
  private readonly mouths: Mouth[][];
  /** For each road how far its flat strip reaches to the left and to the right of each point, with squares and rounded corners. */
  private readonly wide: (readonly [Float32Array, Float32Array])[];
  private readonly seams: Seam[][];
  private readonly squares: number;
  private readonly half: number;

  constructor(readonly data: IslandData) {
    this.roads = data.roads.map((record, i) => new Road(record, i));
    this.half = (data.land.n * data.land.cell) / 2;
    this.squares = (2 * this.half) / SQUARE;
    this.paveQuay();
    this.levelMouths();
    this.wide = this.roads.map((road) => this.widths(road));
    this.seams = this.roads.map((road) => this.seamsOf(road));
    this.near = this.listRoads();
    this.mouths = findMouths(this.roads);
  }

  /**
   * Lays the last stretch of each side road into the surface of the road it opens into, in height and in slope, so that
   * the two meet without a step across the whole width of the mouth.
   */
  private levelMouths(): void {
    for (const road of this.roads) {
      const { record, count, length } = road;
      for (const [joint, from] of [[record.start, 0], [record.end, length]] as const) {
        if (!joint || joint.side === 0) continue;
        const main = this.roads[joint.road]!;
        const mouth = main.pointAt(joint.s).flat + 3;
        /** Height of the main road's surface, which goes on beyond its edge. */
        const surface = (x: number, z: number) => {
          const { s, lateral } = main.project(x, z, joint.s);
          const p = main.pointAt(s);
          return p.y + lateral * p.bank;
        };
        /** What the side road lacks to that surface at a distance from its end: on its left, on its right. */
        const lacks = (away: number) => {
          const at = Math.abs(from - away);
          const { x, y, z, heading, half, bank } = road.pointAt(at);
          const [dx, dz] = [Math.cos(heading) * half, -Math.sin(heading) * half];
          return [surface(x - dx, z - dz) - y + bank * half, surface(x + dx, z + dz) - y - bank * half, half] as const;
        };
        const reach = Math.min(mouth + TILTS, length * 0.45);
        const changes: [k: number, y: number, bank: number][] = [];
        for (let k = 0; k < count; k++) {
          const away = Math.abs(k * STEP - from);
          if (away > reach) continue;
          // Beyond the mouth the correction stops growing, and fades.
          const over = Math.max(away - mouth, 0);
          const [left, right, half] = lacks(Math.min(away, mouth) + EASE * (1 - Math.exp(-over / EASE)));
          const share = smoothstep(reach, mouth, away);
          changes.push([k, ((left + right) / 2) * share, ((right - left) / (2 * half)) * share]);
        }
        for (const [k, y, bank] of changes) {
          record.y[k]! += y;
          record.bank[k]! += bank;
        }
      }
    }
  }

  /** A road's flat strip is wider where a square lies beside it, and in the rounded corners where it opens into another road. */
  private widths(road: Road): [Float32Array, Float32Array] {
    const { record, count } = road;
    const side = (wide: Float32Array, hand: -1 | 1) => Float32Array.from({ length: count }, (_, k) => wide[k]! + openedHalf(this.roads, road, k * STEP, record.half[k]!, hand) - record.half[k]!);
    return [side(record.square ?? record.flat, -1), side(record.flat, 1)];
  }

  /** Meters from the middle to the edge of the flat strip on one side, a share `t` of the way from one of a road's points to the next. */
  private strip(index: number, side: number, k: number, next: number, t: number): number {
    const wide = this.wide[index]![side < 0 ? 0 : 1];
    const { record } = this.roads[index]!;
    if (this.seams[index]!.length === 0 || (wide[k] === record.flat[k] && wide[next] === record.flat[next])) return lerp(wide[k]!, wide[next]!, t);
    // Rounded corners are too small for points this far apart.
    const half = lerp(record.half[k]!, record.half[next]!, t);
    return lerp(record.flat[k]!, record.flat[next]!, t) - half + openedHalf(this.roads, this.roads[index]!, (k + t) * STEP, half, side < 0 ? -1 : 1);
  }

  private seamsOf(road: Road): Seam[] {
    const { record, length } = road;
    return ([[record.start, 0], [record.end, length]] as const).flatMap(([joint, at]) => {
      if (!joint || joint.side === 0) return [];
      const main = this.roads[joint.road]!;
      const { flat } = main.pointAt(joint.s);
      const reach = Math.ceil((road.pointAt(at).half + CORNER[road.kind]) * 1.4);
      const lacks = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => {
        const edge = main.offsetAt(joint.s + i - reach, joint.side * flat);
        const { s, lateral } = road.project(edge.x, edge.z, Math.abs(at - flat));
        const p = road.pointAt(s);
        return edge.y - p.y - lateral * p.bank;
      });
      return [{ main, joint, at, flat, lacks }];
    });
  }

  /** What to add to a side road's height at a spot on it so that it meets the main road without a step, however wide it opens. */
  seam(road: Road, s: number, x: number, z: number): number {
    let sum = 0;
    for (const { main, joint, at, flat, lacks } of this.seams[road.index]!) {
      const half = (lacks.length - 1) / 2;
      if (Math.abs(s - at) > flat + FADES + half) continue;
      const spot = main.project(x, z, joint.s);
      const beyond = spot.lateral * joint.side - flat;
      if (beyond > FADES) continue;
      const i = clamp((main.record.closed ? main.wrap(spot.s - joint.s + main.length / 2) - main.length / 2 : spot.s - joint.s) + half, 0, lacks.length - 1.001);
      const k = Math.floor(i);
      sum += lerp(lacks[k]!, lacks[k + 1]!, i - k) * smoothstep(FADES, 0, Math.max(beyond, 0));
    }
    return sum;
  }

  /** Turns the strip between the coast road and the harbor into one paved square. */
  private paveQuay(): void {
    const ring = this.road('Ring Road');
    const [west, east] = [this.road('West Avenue'), this.road('East Avenue')].map((avenue) => avenue.record.start!.s);
    const square = ring.record.flat.slice();
    for (let k = 0; k < ring.count; k++) if (k * STEP > Math.min(west!, east!) - 30 && k * STEP < Math.max(west!, east!) + 30) square[k] = QUAY;
    ring.record.square = square;
  }

  road(name: string): Road {
    const found = this.roads.find((r) => r.record.name === name);
    if (!found) throw new Error(`There is no road called ${name}`);
    return found;
  }

  private listRoads(): (Int32Array | undefined)[] {
    const lists: (number[] | undefined)[] = new Array(this.squares ** 2);
    for (const { record, index, stretches, count } of this.roads) {
      const [left, right] = this.wide[index]!;
      for (let k = 0; k < stretches; k++) {
        const next = (k + 1) % count;
        const r = Math.max(left[k]!, left[next]!, right[k]!, right[next]!) + REACH + 1;
        const [x0, x1] = [Math.min(record.x[k]!, record.x[next]!) - r, Math.max(record.x[k]!, record.x[next]!) + r];
        const [z0, z1] = [Math.min(record.z[k]!, record.z[next]!) - r, Math.max(record.z[k]!, record.z[next]!) + r];
        for (let j = Math.floor((z0 + this.half) / SQUARE); j <= Math.floor((z1 + this.half) / SQUARE); j++) {
          for (let i = Math.floor((x0 + this.half) / SQUARE); i <= Math.floor((x1 + this.half) / SQUARE); i++) {
            if (i < 0 || j < 0 || i >= this.squares || j >= this.squares) continue;
            (lists[j * this.squares + i] ??= []).push(index, k);
          }
        }
      }
    }
    return lists.map((list) => list && Int32Array.from(list));
  }

  private listAt(x: number, z: number): Int32Array | undefined {
    const [i, j] = [Math.floor((x + this.half) / SQUARE), Math.floor((z + this.half) / SQUARE)];
    return i < 0 || j < 0 || i >= this.squares || j >= this.squares ? undefined : this.near[j * this.squares + i];
  }

  /** Height of the stored map, on smooth curves between its points. */
  stored(x: number, z: number): number {
    const { n, cell, heights } = this.data.land;
    const [u, v] = [x / cell + n / 2, z / cell + n / 2];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 1 || j < 1 || i >= n - 2 || j >= n - 2) return -45;
    const [a, b] = [u - i, v - j];
    const [a2, a3, b2, b3] = [a * a, a * a * a, b * b, b * b * b];
    const [w0, w1, w2, w3] = [-0.5 * a + a2 - 0.5 * a3, 1 - 2.5 * a2 + 1.5 * a3, 0.5 * a + 2 * a2 - 1.5 * a3, -0.5 * a2 + 0.5 * a3];
    let k = (j - 1) * n + i;
    const r0 = heights[k - 1]! * w0 + heights[k]! * w1 + heights[k + 1]! * w2 + heights[k + 2]! * w3;
    k += n;
    const r1 = heights[k - 1]! * w0 + heights[k]! * w1 + heights[k + 1]! * w2 + heights[k + 2]! * w3;
    k += n;
    const r2 = heights[k - 1]! * w0 + heights[k]! * w1 + heights[k + 1]! * w2 + heights[k + 2]! * w3;
    k += n;
    const r3 = heights[k - 1]! * w0 + heights[k]! * w1 + heights[k + 1]! * w2 + heights[k + 2]! * w3;
    return r0 * (-0.5 * b + b2 - 0.5 * b3) + r1 * (1 - 2.5 * b2 + 1.5 * b3) + r2 * (0.5 * b + 2 * b2 - 1.5 * b3) + r3 * (-0.5 * b2 + 0.5 * b3);
  }

  /**
   * Height of the land, level with the roads where they run and sloping up or down to them beside. Also tells through
   * `clear` how far the nearest road's flat strip is, and through `level` how high that strip is there.
   */
  height(x: number, z: number): number {
    const natural = this.stored(x, z);
    const list = this.listAt(x, z);
    this.clear = Infinity;
    if (!list) return natural;

    let [low, high, sum, weights] = [-Infinity, Infinity, 0, 0];
    for (let m = 0; m < list.length; m += 2) {
      const { record, count } = this.roads[list[m]!]!;
      const k = list[m + 1]!;
      const next = k + 1 === count ? 0 : k + 1;
      if (record.bridge[k]! || record.bridge[next]!) continue;
      const [ax, az] = [record.x[k]!, record.z[k]!];
      const [ex, ez] = [record.x[next]! - ax, record.z[next]! - az];
      const l2 = ex * ex + ez * ez;
      const raw = ((x - ax) * ex + (z - az) * ez) / l2;
      if (raw < -0.6 || raw > 1.6) continue;
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      const [dx, dz] = [x - ax - ex * t, z - az - ez * t];
      const far = Math.sqrt(dx * dx + dz * dz);
      const side = (dz * ex - dx * ez) / Math.sqrt(l2);
      const flat = this.strip(list[m]!, side, k, next, t);
      if (far > flat + REACH) continue;
      const edge = side < -flat ? -flat : side > flat ? flat : side;
      let y = record.y[k]! + (record.y[next]! - record.y[k]!) * t + edge * (record.bank[k]! + (record.bank[next]! - record.bank[k]!) * t);
      const road = list[m]!;
      if (this.seams[road]!.length > 0) {
        const l = Math.sqrt(l2);
        y += this.seam(this.roads[road]!, (k + t) * STEP, ax + ex * t - (ez / l) * edge, az + ez * t + (ex / l) * edge);
      }
      const d = far > flat ? far - flat : 0;
      if (far - flat < this.clear) [this.clear, this.level] = [far - flat, y];
      const hand = side > 0 ? 1 : 0;
      low = Math.max(low, y - lerp(record.fill[hand][k]!, record.fill[hand][next]!, t) * d);
      high = Math.min(high, y + lerp(record.cut[hand][k]!, record.cut[hand][next]!, t) * d);
      const w = 1 / (d * d + 0.04) ** 2;
      sum += w * y;
      weights += w;
    }
    if (weights === 0) return natural;
    return low > high ? sum / weights : natural < low ? low : natural > high ? high : natural;
  }

  /** Meters from the last spot given to `height` to the nearest flat strip, or infinity if none is close. */
  clear = Infinity;
  level = 0;

  /** The road whose flat strip is nearest, within `reach` meters of it. */
  nearestRoad(x: number, z: number, reach = REACH, accept: (road: Road) => boolean = () => true): RoadHit | null {
    const list = this.listAt(x, z);
    if (!list) return null;
    // The best stretch of each road. Hardly ever more than three.
    const found: { road: Road; beyond: number; s: number }[] = [];
    for (let m = 0; m < list.length; m += 2) {
      const road = this.roads[list[m]!]!;
      const { record, count } = road;
      const k = list[m + 1]!;
      const next = k + 1 === count ? 0 : k + 1;
      const [ax, az] = [record.x[k]!, record.z[k]!];
      const [ex, ez] = [record.x[next]! - ax, record.z[next]! - az];
      const raw = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
      if (raw < -0.6 || raw > 1.6) continue;
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      const beyond = Math.hypot(x - ax - ex * t, z - az - ez * t) - this.strip(list[m]!, (z - az) * ex - (x - ax) * ez, k, next, t);
      if (beyond >= reach || !accept(road)) continue;
      const known = found.find((f) => f.road === road);
      if (!known) found.push({ road, beyond, s: (k + t) * STEP });
      else if (beyond < known.beyond) [known.beyond, known.s] = [beyond, (k + t) * STEP];
    }
    if (found.length === 0) return null;
    let best = found.reduce((a, b) => (b.beyond < a.beyond ? b : a));
    // The end of a road lies inside the one it joins. There the other one's surface counts.
    for (let i = 0; i < 2; i++) {
      const { start, end } = best.road.record;
      const main = [start, end].flatMap((joint) => (joint && joint.side !== 0 ? found.filter((f) => f.road.index === joint.road && f.beyond < 0) : []))[0];
      if (!main) break;
      best = main;
    }

    const { road } = best;
    const point = createRoadPoint();
    // From the straight line between two points to the curve through them.
    let { s } = best;
    for (let i = 0; i < 2; i++) {
      road.pointAt(s, point);
      s = road.wrap(s - (x - point.x) * Math.sin(point.heading) - (z - point.z) * Math.cos(point.heading));
    }
    road.pointAt(s, point);
    const lateral = (x - point.x) * Math.cos(point.heading) - (z - point.z) * Math.sin(point.heading);
    const over = Math.hypot(x - point.x, z - point.z);
    const k = Math.min(Math.floor(s / STEP), road.stretches - 1);
    const flat = this.strip(road.index, lateral, k, (k + 1) % road.count, s / STEP - k);
    return { road, s, lateral, beyond: over - flat, bridge: road.record.bridge[Math.min(Math.round(s / STEP), road.count - 1)] === 1, point };
  }

  at(x: number, z: number, near: number, out: GroundPoint): GroundPoint {
    const hit = this.nearestRoad(x, z, 0);
    if (hit && (!hit.bridge || near > hit.point.y - 2.5)) {
      const { lateral, point, road } = hit;
      const [sin, cos] = [Math.sin(point.heading), Math.cos(point.heading)];
      const paved = this.isPaved(hit);
      const onCurb = !paved && (road.kind === 'street' || isSquare(road, hit.s));
      const seam = this.seam(road, hit.s, x, z);
      out.height = point.y + lateral * point.bank + seam + (onCurb ? CURB : 0);
      // Ahead is (-sin, -cos) and right is (cos, -sin).
      let [dx, dz] = [-sin * point.grade + cos * point.bank, -cos * point.grade - sin * point.bank];
      if (seam !== 0) [dx, dz] = [dx + (this.seam(road, hit.s, x + 0.5, z) - seam) * 2, dz + (this.seam(road, hit.s, x, z + 0.5) - seam) * 2];
      const k = 1 / Math.hypot(dx, 1, dz);
      out.nx = -dx * k;
      out.ny = k;
      out.nz = -dz * k;
      out.surface = onCurb ? SURFACES.concrete : this.pavement(road, paved);
      return out;
    }
    const e = 0.6;
    const here = this.height(x, z);
    const [dx, dz] = [(this.height(x + e, z) - here) / e, (this.height(x, z + e) - here) / e];
    const k = 1 / Math.hypot(dx, 1, dz);
    out.height = here;
    out.nx = -dx * k;
    out.ny = k;
    out.nz = -dz * k;
    out.surface = this.wild(x, z, here, 1 / k);
    return out;
  }

  /** Whether a spot on a road's flat strip is pavement: the road itself, or where a side road opens into it. */
  isPaved({ road, s, lateral, point }: RoadHit): boolean {
    const far = Math.abs(lateral);
    if (far < point.half) return true;
    const mouths = this.mouths[road.index]!;
    return (mouths.length > 0 && isMouth(road, mouths, s, Math.sign(lateral))) || far < openedHalf(this.roads, road, s, point.half, Math.sign(lateral));
  }

  private pavement({ kind }: Road, paved: boolean): Surface {
    if (kind === 'dirt') return SURFACES.dirt;
    if (kind === 'runway') return SURFACES.concrete;
    if (paved) return SURFACES.asphalt;
    return SURFACES.gravel;
  }

  private wild(x: number, z: number, height: number, stretch: number): Surface {
    if (height < -0.12) return SURFACES.water;
    if (stretch > 1.32) return SURFACES.rock;
    if (height < 2) return SURFACES.sand;
    if (height > BARE) return SURFACES.dirt;
    const { n, cell, bytes } = this.data.fields;
    const crop = (bytes[(Math.floor(z / cell) + n / 2) * n + Math.floor(x / cell) + n / 2] ?? 0) & 7;
    return crop === 3 ? SURFACES.dirt : SURFACES.grass;
  }

  obstacles(x: number, z: number, radius: number, out: Obstacle[]): void {
    for (const list of this.solid) list(x, z, radius, out);
  }

  /** How thick the woods are, 0 to 1. */
  woodsAt(x: number, z: number): number {
    return readMap(this.data.woods, x, z);
  }
}
