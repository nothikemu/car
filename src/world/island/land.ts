import { lerp } from '../../core/math';
import { SURFACES, type Ground, type GroundPoint, type Obstacle, type Surface } from '../../sim/ground';
import { readMap, type IslandData } from './data';
import { findMouths, isMouth, openedHalf, type Mouth } from './ribbons';
import { createRoadPoint, Road, STEP, type RoadPoint } from './road';

/** Roads shape the land this far beyond their flat strip, in meters. Farther out the stored map already knows. */
const REACH = 26;
/** Size of the squares that remember which roads are near. */
const SQUARE = 32;
/** Height of a curb. */
const CURB = 0.13;
/** The quay: from the coast road to the water, along the front of the town. In meters from the middle of the road. */
const QUAY = 41.5;
/** Lava rock and cinders begin around here. */
const BARE = 560;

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
  readonly roads: Road[];
  /** Solid things other than the ground, from whoever put them there. */
  readonly solid: ((x: number, z: number, radius: number, out: Obstacle[]) => void)[] = [];
  /** For each square of the map: pairs of road and stretch that can matter there. */
  private readonly near: (Int32Array | undefined)[];
  private readonly mouths: Mouth[][];
  private readonly squares: number;
  private readonly half: number;

  constructor(readonly data: IslandData) {
    this.roads = data.roads.map((record, i) => new Road(record, i));
    this.half = (data.land.n * data.land.cell) / 2;
    this.squares = (2 * this.half) / SQUARE;
    this.paveQuay();
    this.near = this.listRoads();
    this.mouths = findMouths(this.roads);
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
      for (let k = 0; k < stretches; k++) {
        const next = (k + 1) % count;
        const r = Math.max(record.flat[k]!, record.flat[next]!, record.square?.[k] ?? 0, record.square?.[next] ?? 0) + REACH + 1;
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
      const wide = side < 0 && record.square ? record.square : record.flat;
      const flat = wide[k]! + (wide[next]! - wide[k]!) * t;
      if (far > flat + REACH) continue;
      const edge = side < -flat ? -flat : side > flat ? flat : side;
      const y = record.y[k]! + (record.y[next]! - record.y[k]!) * t + edge * (record.bank[k]! + (record.bank[next]! - record.bank[k]!) * t);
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
      const wide = record.square && (z - az) * ex - (x - ax) * ez < 0 ? record.square : record.flat;
      const beyond = Math.hypot(x - ax - ex * t, z - az - ez * t) - lerp(wide[k]!, wide[next]!, t);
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
    return { road, s, lateral, beyond: over - point.flat, bridge: road.record.bridge[Math.min(Math.round(s / STEP), road.count - 1)] === 1, point };
  }

  at(x: number, z: number, near: number, out: GroundPoint): GroundPoint {
    const hit = this.nearestRoad(x, z, 0);
    if (hit && (!hit.bridge || near > hit.point.y - 2.5)) {
      const { lateral, point, road } = hit;
      const [sin, cos] = [Math.sin(point.heading), Math.cos(point.heading)];
      const paved = this.isPaved(hit);
      const onCurb = !paved && (road.kind === 'street' || (lateral < 0 && isSquare(road, hit.s)));
      out.height = point.y + lateral * point.bank + (onCurb ? CURB : 0);
      // Ahead is (-sin, -cos) and right is (cos, -sin).
      const [dx, dz] = [-sin * point.grade + cos * point.bank, -cos * point.grade - sin * point.bank];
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
    return (mouths.length > 0 && isMouth(road, mouths, s, Math.sign(lateral))) || far < openedHalf(this.roads, road, s, point.half);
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
