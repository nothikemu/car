import { smoothstep, type Vec3 } from '../../core/math';
import type { Obstacle } from '../../sim/ground';
import { readMap, type Place } from './data';
import { isSquare, type Land } from './land';

/** Kinds of trees, in the order of the pictures that models/trees draws. */
export const KINDS = ['conifer', 'umbrella', 'oak', 'birch', 'aspen', 'palm', 'cypress', 'bush'] as const;
export type TreeKind = (typeof KINDS)[number];
const [CONIFER, UMBRELLA, OAK, BIRCH, ASPEN, PALM, CYPRESS, BUSH] = KINDS.keys() as unknown as [number, number, number, number, number, number, number, number];

/** Room for one tree in thick woods, and for one bush, in meters. */
const SPACING = 8.4;
const BUSHES = 11;
/** Trees are kept in squares of this size. */
export const PLOT = 128;

/** Trunks at the height of a bumper, and crowns as balls: height of the middle and radius, both for a tree of normal size. */
const TRUNK: readonly number[] = [0.25, 0.3, 0.36, 0.19, 0.17, 0.24, 0.3, 0];
const CROWN: readonly (readonly [middle: number, radius: number])[] = [[7.5, 2.3], [10.2, 3.9], [6.4, 4], [7.4, 2.5], [6.6, 2.4], [9.4, 2.4], [5.5, 0.9], [0.7, 0.9]];

/** All trees of the island, sorted by plot. */
export class Forest {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly scale: Float32Array;
  readonly turn: Float32Array;
  readonly kind: Uint8Array;
  /** Shade of green, 0 to 1. */
  readonly tint: Float32Array;
  /** Where each plot's trees start. One more than there are plots. */
  readonly first: Uint32Array;
  readonly across: number;
  private readonly half: number;

  constructor(land: Land, places: readonly Place[] = land.data.places) {
    const { n, cell } = land.data.land;
    this.half = (n * cell) / 2;
    this.across = (2 * this.half) / PLOT;
    const found = new Planter(land, places, this.half).plant();

    // Into plots, in one pass over how many each has and one to put them there.
    const count = found.length / STRIDE;
    const plotOf = (k: number) => Math.floor((found[k * STRIDE + 2]! + this.half) / PLOT) * this.across + Math.floor((found[k * STRIDE]! + this.half) / PLOT);
    const first = new Uint32Array(this.across ** 2 + 1);
    for (let k = 0; k < count; k++) first[plotOf(k) + 1]!++;
    for (let i = 1; i < first.length; i++) first[i]! += first[i - 1]!;
    const next = first.slice();
    this.count = count;
    [this.x, this.y, this.z, this.scale, this.turn, this.tint] = Array.from({ length: 6 }, () => new Float32Array(count)) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    this.kind = new Uint8Array(count);
    for (let k = 0; k < count; k++) {
      const at = next[plotOf(k)]!++;
      const from = k * STRIDE;
      [this.x[at], this.y[at], this.z[at], this.scale[at], this.turn[at], this.tint[at], this.kind[at]] = found.slice(from, from + STRIDE) as [number, number, number, number, number, number, number];
    }
    this.first = first;
    land.solid.push((x, z, radius, out) => this.trunks(x, z, radius, out));
  }

  /** Calls `visit` for every tree within a square of `reach` meters around a spot. */
  around(x: number, z: number, reach: number, visit: (tree: number) => void): void {
    const at = (v: number) => Math.min(Math.max(Math.floor((v + this.half) / PLOT), 0), this.across - 1);
    for (let j = at(z - reach); j <= at(z + reach); j++) {
      for (let i = at(x - reach); i <= at(x + reach); i++) {
        const plot = j * this.across + i;
        for (let k = this.first[plot]!; k < this.first[plot + 1]!; k++) if (Math.abs(this.x[k]! - x) <= reach && Math.abs(this.z[k]! - z) <= reach) visit(k);
      }
    }
  }

  private trunks(x: number, z: number, radius: number, out: Obstacle[]): void {
    this.around(x, z, radius, (k) => {
      const thick = TRUNK[this.kind[k]!]! * this.scale[k]!;
      const y = this.y[k]!;
      if (thick > 0) out.push({ kind: 'post', x: this.x[k]!, z: this.z[k]!, radius: thick, bottom: y - 1, top: y + 4 });
    });
  }

  /** How much of the light from a direction gets through the trees to a spot, 0 to 1. */
  lightAt(at: Vec3, toward: Vec3): number {
    let light = 1;
    // No tree is taller than about 17 m, so none farther than its shadow's length matters.
    const reach = Math.min((17 * Math.hypot(toward.x, toward.z)) / Math.max(toward.y, 0.08) + 5, 60);
    const [cx, cz] = [at.x + (toward.x * reach) / 2, at.z + (toward.z * reach) / 2];
    this.around(cx, cz, reach / 2 + 5, (k) => {
      const [middle, radius] = CROWN[this.kind[k]!]!;
      const size = this.scale[k]!;
      const [dx, dy, dz] = [this.x[k]! - at.x, this.y[k]! + middle * size - at.y, this.z[k]! - at.z];
      const along = dx * toward.x + dy * toward.y + dz * toward.z;
      if (along < 0) return;
      const miss = Math.sqrt(Math.max(dx * dx + dy * dy + dz * dz - along * along, 0));
      light *= 1 - 0.86 * smoothstep(radius * size * 1.05, radius * size * 0.6, miss);
    });
    return light;
  }
}

/** Numbers per tree while they are being planted: x, y, z, scale, turn, tint, kind. */
const STRIDE = 7;

/** Decides what grows where: by height, by how wet and wooded the land is, and by how near the sea. */
class Planter {
  private readonly out: number[] = [];

  constructor(
    private readonly land: Land,
    private readonly places: readonly Place[],
    private readonly half: number,
  ) {}

  plant(): number[] {
    this.rows();
    const { half } = this;
    for (let z = -half + SPACING, row = 0; z < half - SPACING; z += SPACING, row++) {
      for (let x = -half + SPACING, k = 0; x < half - SPACING; x += SPACING, k++) this.tree(x, z, k, row);
    }
    for (let z = -half + BUSHES, row = 0; z < half - BUSHES; z += BUSHES, row++) {
      for (let x = -half + BUSHES, k = 0; x < half - BUSHES; x += BUSHES, k++) this.bush(x, z, k, row);
    }
    return this.out;
  }

  private tree(cx: number, cz: number, i: number, j: number): void {
    const roll = (n: number) => dice(i, j, n);
    const [x, z] = [cx + (roll(1) - 0.5) * SPACING * 0.95, cz + (roll(2) - 0.5) * SPACING * 0.95];
    const { land } = this;
    const woods = readMap(land.data.woods, x, z);
    // A few stand alone in the grass.
    if (roll(3) > Math.max(woods * 1.15 - 0.1, 0.012)) return;
    const y = this.spot(x, z, 3.1);
    if (y === null || y < 2) return;
    const lush = readMap(land.data.lush, x, z);

    const pick = roll(4);
    let kind: number;
    if (y > 300 + 90 * (roll(5) - 0.5)) kind = pick < 0.76 ? CONIFER : pick < 0.93 ? BIRCH : ASPEN;
    else if (y < 11 && woods < 0.5) kind = pick < 0.42 ? PALM : pick < 0.8 ? UMBRELLA : OAK;
    else if (lush > 0.5) kind = pick < 0.4 ? OAK : pick < 0.66 ? BIRCH : pick < 0.93 ? CONIFER : ASPEN;
    else kind = pick < 0.46 ? UMBRELLA : pick < 0.78 ? OAK : pick < 0.88 ? CYPRESS : CONIFER;
    // Trees at the edge of the woods stay smaller, and so do those high up.
    const size = (0.72 + 0.5 * roll(6)) * (0.78 + 0.27 * smoothstep(0.15, 0.7, woods)) * (1 - 0.35 * smoothstep(380, 620, y));
    this.out.push(x, y - 0.12, z, size, roll(7) * Math.PI * 2, roll(8), kind);
  }

  private bush(cx: number, cz: number, i: number, j: number): void {
    const roll = (n: number) => dice(i, j, n + 20);
    const [x, z] = [cx + (roll(1) - 0.5) * BUSHES, cz + (roll(2) - 0.5) * BUSHES];
    const { land } = this;
    const woods = readMap(land.data.woods, x, z);
    // Thickest where woods give way to grass.
    const edge = smoothstep(0.02, 0.22, woods) * smoothstep(0.85, 0.4, woods);
    if (roll(3) > 0.05 + 0.5 * edge) return;
    const y = this.spot(x, z, 1.4);
    if (y === null || y < 2.2 || y > 560) return;
    this.out.push(x, y - 0.1, z, 0.6 + 0.85 * roll(4) ** 1.5, roll(5) * Math.PI * 2, roll(6), BUSH);
  }

  /** Trees that people planted: palms on the quay, cypresses along lanes. */
  private rows(): void {
    const { land } = this;
    const line = (name: string, from: number, to: number, spacing: number, side: 1 | -1, out: number, kind: number, size: number) => {
      const road = land.road(name);
      for (let s = from, n = 0; s < to; s += spacing, n++) {
        const p = road.pointAt(s);
        const at = road.offsetAt(s, side * (p.flat + out));
        const y = isSquare(road, s) && side < 0 ? at.y + 0.13 : this.spot(at.x, at.z, out - 0.6);
        if (y !== null && y > 1) this.out.push(at.x, y - 0.1, at.z, size * (0.9 + 0.2 * dice(n, side, 41)), dice(n, side, 42) * Math.PI * 2, dice(n, side, 43), kind);
      }
    };
    const ring = land.road('Ring Road');
    line('Ring Road', 6, 860, 13, -1, 3.2, PALM, 1);
    line('Ring Road', 60, 740, 17, -1, 24, PALM, 1.05);
    line('Ring Road', ring.length - 300, ring.length - 10, 13, -1, 3.2, PALM, 1);
    for (const side of [1, -1] as const) {
      line('Cape Lane', 30, land.road('Cape Lane').length - 30, 9, side, 2.4, CYPRESS, 1);
      line('Lighthouse Road', 330, land.road('Lighthouse Road').length - 60, 16, side, 3, UMBRELLA, 0.8);
      line('Valley Highway', 160, 900, 14, side, 4.5, PALM, 1.05);
    }
  }

  /** Height of a spot where something can grow, or null on roads, on walls and in houses. `room` is how far from a road it has to stay. */
  private spot(x: number, z: number, room: number): number | null {
    const { land } = this;
    const { n, cell, heights } = land.data.land;
    const k = (Math.floor(z / cell) + n / 2) * n + Math.floor(x / cell) + n / 2;
    // A quick look at the stored map first: most spots are sea.
    if (heights[k]! < 1.2) return null;
    const fall = Math.max(Math.abs(heights[k + 1]! - heights[k]!), Math.abs(heights[k + n]! - heights[k]!)) / cell;
    if (fall > 0.95) return null;
    const y = land.height(x, z);
    if (land.clear < room || land.tended(x, z) > 0) return null;
    for (const p of this.places) {
      if (Math.abs(p.x - x) > 60 || Math.abs(p.z - z) > 60) continue;
      const [sin, cos] = [Math.sin(p.heading), Math.cos(p.heading)];
      const [dx, dz] = [x - p.x, z - p.z];
      const [across, into] = [dx * cos - dz * sin, dx * sin + dz * cos];
      if (Math.abs(across) < p.wide / 2 + 2.2 && into > -2.4 && into < p.deep + 2.2) return null;
    }
    return y;
  }
}

/** A repeatable value from 0 to 1 for a square of the map. */
function dice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0xffffffff;
}
