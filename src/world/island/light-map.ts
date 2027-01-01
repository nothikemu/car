import { clamp, smoothstep, type Vec3 } from '../../core/math';
import type { HeightMap } from './data';

/** Points along one side of the light map. Each covers 8 m. */
export const LIGHT_POINTS = 1024;

/** Land heights at the light map's points. */
export function thinned({ n, heights }: HeightMap): Float32Array {
  const step = n / LIGHT_POINTS;
  const out = new Float32Array(LIGHT_POINTS ** 2);
  for (let j = 0; j < LIGHT_POINTS; j++) for (let i = 0; i < LIGHT_POINTS; i++) out[j * LIGHT_POINTS + i] = Math.max(heights[j * step * n + i * step]!, 0);
  return out;
}

/**
 * Works out how much sun reaches each spot past the mountains, 0 to 1. Walks away from the sun row by row, and carries the
 * edge of the shadow along as it sinks toward the ground. Can be done a few rows at a time.
 */
export class SunSweep {
  readonly out = new Float32Array(LIGHT_POINTS ** 2).fill(1);
  private row = 0;
  private edge = new Float32Array(LIGHT_POINTS).fill(-1e3);
  private next = new Float32Array(LIGHT_POINTS);
  private readonly alongX: boolean;
  private readonly main: number;
  private readonly drift: number;
  private readonly fall: number;

  /** `heights` are those of `thinned`. */
  constructor(
    private readonly heights: Float32Array,
    { n, cell }: HeightMap,
    toSun: Vec3,
  ) {
    const size = (n * cell) / LIGHT_POINTS;
    const flat = Math.hypot(toSun.x, toSun.z);
    // Rows run across the direction that the light mostly comes along.
    this.alongX = Math.abs(toSun.x) > Math.abs(toSun.z);
    const [main, side] = this.alongX ? [toSun.x, toSun.z] : [toSun.z, toSun.x];
    this.main = main;
    this.drift = side / Math.max(Math.abs(main), 1e-6);
    this.fall = (size * Math.hypot(1, this.drift) * toSun.y) / Math.max(flat, 1e-6);
    if (toSun.y <= 0) this.out.fill(0);
    if (toSun.y <= 0 || flat < 1e-3) this.row = LIGHT_POINTS;
  }

  get done(): boolean {
    return this.row >= LIGHT_POINTS;
  }

  /** Does the next rows. */
  step(rows = LIGHT_POINTS): void {
    const { heights, out, alongX, drift, fall } = this;
    const n = LIGHT_POINTS;
    const [across, down] = alongX ? [n, 1] : [1, n];
    for (; rows > 0 && !this.done; rows--, this.row++) {
      const { edge, next } = this;
      const start = (this.main > 0 ? n - 1 - this.row : this.row) * down;
      for (let k = 0; k < n; k++) {
        const from = k + drift;
        const i = Math.floor(from);
        const shadow = i >= 0 && i < n - 1 ? edge[i]! + (edge[i + 1]! - edge[i]!) * (from - i) - fall : -1e3;
        const at = start + k * across;
        const h = heights[at]!;
        // Soft, because the sun is a disc and not a point.
        out[at] = smoothstep(-7, 5, h - shadow);
        next[k] = Math.max(h, shadow);
      }
      [this.edge, this.next] = [next, edge];
    }
  }
}

/** All of it at once. */
export function sunOnLand(land: HeightMap, toSun: Vec3): Float32Array {
  const sweep = new SunSweep(thinned(land), land, toSun);
  sweep.step();
  return sweep.out;
}

/** How much of the sky each spot sees, 0 to 1. Valleys and the foot of walls see less. */
export function skyOverLand(land: HeightMap): Float32Array {
  const n = LIGHT_POINTS;
  const heights = thinned(land);
  const near = soften(heights, n, 5);
  const far = soften(near, n, 16);
  return near.map((v, k) => clamp(1 - 0.012 * Math.max(near[k]! - heights[k]!, 0) - 0.006 * Math.max(far[k]! - v, 0), 0.35, 1));
}

/** Averages over squares, twice, which comes close to a soft round brush. */
function soften(source: Float32Array, n: number, reach: number): Float32Array {
  let from = source;
  for (const [step, line] of [[1, n], [n, 1], [1, n], [n, 1]] as const) {
    const to = new Float32Array(n * n);
    for (let row = 0; row < n; row++) {
      const start = row * line;
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += from[start + clamp(k, 0, n - 1) * step]!;
      for (let k = 0; k < n; k++) {
        to[start + k * step] = sum / (2 * reach + 1);
        sum += from[start + Math.min(k + reach + 1, n - 1) * step]! - from[start + Math.max(k - reach, 0) * step]!;
      }
    }
    from = to;
  }
  return from;
}

/** Slopes of the whole island as bytes: how far the ground's normal leans east and south, 128 for upright. */
export function normalsOfLand({ n, cell, heights }: HeightMap): Uint8Array {
  const out = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const [up, down] = [Math.max(j - 1, 0) * n, Math.min(j + 1, n - 1) * n];
    for (let i = 0; i < n; i++) {
      const row = j * n;
      const dx = (heights[row + Math.min(i + 1, n - 1)]! - heights[row + Math.max(i - 1, 0)]!) / (2 * cell);
      const dz = (heights[down + i]! - heights[up + i]!) / (2 * cell);
      const k = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
      const at = (row + i) * 4;
      out[at] = 128 - dx * k * 127;
      out[at + 1] = 128 - dz * k * 127;
      // Depth of the sea, for the water's color: 0 at the shore, 255 at 25 m.
      out[at + 2] = clamp(-heights[row + i]! * 10.2, 0, 255);
      out[at + 3] = 255;
    }
  }
  return out;
}
