import { clamp, smoothstep, type Vec3 } from '../../core/math';
import type { HeightMap } from './data';

/** Points along one side of the light map. Each covers 8 m. */
export const LIGHT_POINTS = 1024;

/** Land heights at the light map's points. */
function thin({ n, heights }: HeightMap): Float32Array {
  const step = n / LIGHT_POINTS;
  const out = new Float32Array(LIGHT_POINTS ** 2);
  for (let j = 0; j < LIGHT_POINTS; j++) for (let i = 0; i < LIGHT_POINTS; i++) out[j * LIGHT_POINTS + i] = Math.max(heights[j * step * n + i * step]!, 0);
  return out;
}

/**
 * How much sun reaches each spot past the mountains, 0 to 1. Walks away from the sun row by row, and carries the edge of
 * the shadow along as it sinks toward the ground.
 */
export function sunOnLand(land: HeightMap, toSun: Vec3): Float32Array {
  const n = LIGHT_POINTS;
  const cell = (land.n * land.cell) / n;
  const heights = thin(land);
  const out = new Float32Array(n * n).fill(1);
  const flat = Math.hypot(toSun.x, toSun.z);
  if (toSun.y <= 0) return out.fill(0);
  if (flat < 1e-3) return out;

  // Rows run across the direction that the light mostly comes along.
  const alongX = Math.abs(toSun.x) > Math.abs(toSun.z);
  const [main, side] = alongX ? [toSun.x, toSun.z] : [toSun.z, toSun.x];
  const drift = side / Math.abs(main);
  const fall = (cell * Math.hypot(1, drift) * toSun.y) / flat;
  const at = (row: number, k: number) => (alongX ? k * n + row : row * n + k);
  let edge = new Float32Array(n).fill(-1e3);
  for (let step = 0; step < n; step++) {
    const row = main > 0 ? n - 1 - step : step;
    const next = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const from = k + drift;
      const i = Math.floor(from);
      const shadow = i >= 0 && i < n - 1 ? edge[i]! + (edge[i + 1]! - edge[i]!) * (from - i) - fall : -1e3;
      const h = heights[at(row, k)]!;
      // Soft, because the sun is a disc and not a point.
      out[at(row, k)] = smoothstep(-7, 5, h - shadow);
      next[k] = Math.max(h, shadow);
    }
    edge = next;
  }
  return out;
}

/** How much of the sky each spot sees, 0 to 1. Valleys and the foot of walls see less. */
export function skyOverLand(land: HeightMap): Float32Array {
  const n = LIGHT_POINTS;
  const heights = thin(land);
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
