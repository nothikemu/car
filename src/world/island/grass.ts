import { smoothstep } from '../../core/math';
import { readMap } from './data';
import type { Land } from './land';

/** Low plants, in the order of the colors in the shader. */
export const PLANT = { green: 0, dry: 1, wheat: 2, lavender: 3, fern: 4, vine: 5, flower: 6 } as const;

/** Grass is planted in square beds around the camera. */
export interface Beds {
  /** Side of a bed in meters, and the most tufts in it. */
  size: number;
  tufts: number;
  /** Beds on each side of the camera's own. */
  reach: number;
  /** How big a tuft is compared to a normal one. */
  scale: number;
  /** Blades per tuft, and joints that let each of them bend. */
  blades: number;
  joints: number;
}

/** Thick grass right by the car, and coarser tufts farther out. */
export const BEDS: readonly Beds[] = [
  { size: 3.6, tufts: 104, reach: 4, scale: 0.85, blades: 8, joints: 1 },
  { size: 10, tufts: 92, reach: 6, scale: 1.4, blades: 5, joints: 0 },
];
/** Numbers per tuft: x, height, z, size, then sine and cosine of its turn, kind, and a dice roll from 0 to 1. */
export const STRIDE = 8;

/** Fills one square with tufts, wherever something low grows. Returns how many there are. */
export function plantBed(land: Land, { size: bed, tufts, scale }: Beds, i: number, j: number, out: Float32Array, start: number): number {
  const [x0, z0] = [i * bed, j * bed];
  const { n, cell, bytes } = land.data.fields;
  let count = 0;
  for (let k = 0; k < tufts; k++) {
    const roll = (seed: number) => dice(i * 131 + k, j * 137 + k * 7, seed);
    let [x, z] = [x0 + roll(1) * bed, z0 + roll(2) * bed];
    const field = bytes[(Math.floor(z / cell) + n / 2) * n + Math.floor(x / cell) + n / 2] ?? 0;
    const crop = field & 7;
    if (crop === 1 || crop === 5) {
      // In rows, the same ones that the ground's shader paints.
      const angle = ((field >> 3) % 4) * (Math.PI / 4) + 0.35;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const across = x * cos + z * sin;
      const shift = (Math.floor(across / 2.4) + 0.25) * 2.4 - across + (roll(3) - 0.5) * 0.5;
      [x, z] = [x + cos * shift, z + sin * shift];
    }
    if (crop === 3) continue;
    const y = land.height(x, z);
    const { clear } = land;
    const tended = land.tended(x, z);
    if (y < 1.9 || clear < 0.05 || tended === 2) continue;
    const woods = crop ? 0 : readMap(land.data.woods, x, z);
    const lush = readMap(land.data.lush, x, z);
    const { heights, n: across, cell: step } = land.data.land;
    const at = (Math.floor(z / step) + across / 2) * across + Math.floor(x / step) + across / 2;
    if (Math.max(Math.abs(heights[at + 1]! - heights[at]!), Math.abs(heights[at + across]! - heights[at]!)) > step * 0.85) continue;

    const chance = roll(4);
    let kind: number;
    let size = 0.75 + 0.6 * roll(5);
    if (crop === 1) [kind, size] = [PLANT.vine, 0.95 + 0.3 * roll(5)];
    else if (crop === 2) [kind, size] = [PLANT.wheat, 1.5 + 0.35 * roll(5)];
    else if (crop === 4) [kind, size] = [PLANT.green, 0.7 + 0.4 * roll(5)];
    else if (crop === 5) [kind, size] = [PLANT.lavender, 1.05 + 0.3 * roll(5)];
    else if (woods > 0.42) {
      if (chance > 0.42 + 0.5 * smoothstep(6, 1, clear)) continue;
      kind = PLANT.fern;
      size = 0.9 + 0.9 * roll(5);
    } else if (y > 520) {
      if (chance > 0.35 * smoothstep(640, 520, y)) continue;
      kind = PLANT.dry;
    } else {
      if (y < 3 && chance > 0.3) continue;
      kind = lush + (roll(6) - 0.5) * 0.5 > 0.46 ? PLANT.green : PLANT.dry;
      if (chance < 0.02 + 0.05 * lush) kind = PLANT.flower;
    }
    // Mown beside the road, longer farther out.
    size *= (0.62 + 0.38 * smoothstep(0.3, 5, clear)) * scale * (tended ? 0.5 : 1);
    const turn = roll(7) * Math.PI * 2;
    out.set([x, y - 0.03, z, size, Math.sin(turn), Math.cos(turn), kind, roll(8)], start + count * STRIDE);
    count++;
  }
  return count;
}

function dice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 0xffffffff;
}
