import type { Vec3 } from '../../core/math';
import type { Land } from './land';

/** Squares along one side of a patch of land, at every level. */
export const QUADS = 64;
/** Points of the finest level are this far apart, and each level up doubles it. */
export const FINEST = 2;
export const LEVELS = 6;
/** The finest level is used up to this distance from the camera, in meters, and each level up reaches twice as far. */
export const FINEST_RANGE = 170;

const POINTS = QUADS + 1;
/** The land dips under a road by this much, so that the two never show through each other. */
const UNDER = 0.28;

/** One square patch of land. Positions are measured from its north-west corner at sea level. */
export interface Tile {
  level: number;
  x: number;
  z: number;
  size: number;
  low: number;
  high: number;
  positions: Float32Array;
  /** How much each point moves up to lie on the patch of the next level. */
  coarse: Float32Array;
  /** Which way is out of the ground, as signed bytes. The fourth says how close a road is. */
  normals: Int8Array;
}

/** The triangles every patch shares. They alternate, so that a patch half as fine has the same diagonals. */
export function tileIndex(): Uint16Array {
  const out = new Uint16Array(QUADS * QUADS * 6);
  let at = 0;
  for (let j = 0; j < QUADS; j++) {
    for (let i = 0; i < QUADS; i++) {
      const a = j * POINTS + i;
      const [b, c, d] = [a + 1, a + POINTS, a + POINTS + 1];
      if ((i + j) % 2 === 0) out.set([a, c, d, a, d, b], at);
      else out.set([a, c, b, b, c, d], at);
      at += 6;
    }
  }
  return out;
}

export const spacingOf = (level: number): number => FINEST * 2 ** level;
export const sizeOf = (level: number): number => spacingOf(level) * QUADS;
/** How far from the camera a level is used. */
export const rangeOf = (level: number): number => FINEST_RANGE * 2 ** level;

export function buildTile(land: Land, level: number, x: number, z: number): Tile {
  const spacing = spacingOf(level);
  // One more point all around, to know the slope at the edges.
  const wide = POINTS + 2;
  const heights = new Float32Array(wide * wide);
  const clear = new Float32Array(wide * wide);
  const under = Math.min(spacing * 1.05, 5);
  const real = new Float32Array(wide * wide);
  for (let j = 0, k = 0; j < wide; j++) {
    for (let i = 0; i < wide; i++, k++) {
      const h = land.height(x + (i - 1) * spacing, z + (j - 1) * spacing);
      real[k] = h;
      clear[k] = land.clear;
      heights[k] = land.clear < under ? Math.min(land.level, h) - UNDER - spacing * 0.02 : h;
    }
  }

  const positions = new Float32Array(POINTS * POINTS * 3);
  const coarse = new Float32Array(POINTS * POINTS);
  const normals = new Int8Array(POINTS * POINTS * 4);
  let [low, high] = [Infinity, -Infinity];
  for (let j = 0, v = 0; j < POINTS; j++) {
    for (let i = 0; i < POINTS; i++, v++) {
      const k = (j + 1) * wide + i + 1;
      const h = heights[k]!;
      low = Math.min(low, h);
      high = Math.max(high, h);
      positions[v * 3] = i * spacing;
      positions[v * 3 + 1] = h;
      positions[v * 3 + 2] = j * spacing;

      // Every other point is also a point of the next level. The rest lie halfway along one of its edges.
      const [odd, row] = [i & 1, j & 1];
      let target = h;
      if (odd && !row) target = (heights[k - 1]! + heights[k + 1]!) / 2;
      else if (!odd && row) target = (heights[k - wide]! + heights[k + wide]!) / 2;
      else if (odd && row) {
        // The next level's squares alternate their diagonals too.
        const falling = (((i - 1) / 2 + (j - 1) / 2) & 1) === 0;
        target = falling ? (heights[k - wide - 1]! + heights[k + wide + 1]!) / 2 : (heights[k - wide + 1]! + heights[k + wide - 1]!) / 2;
      }
      coarse[v] = target - h;

      const [dx, dz] = [(real[k + 1]! - real[k - 1]!) / (2 * spacing), (real[k + wide]! - real[k - wide]!) / (2 * spacing)];
      const s = 127 / Math.hypot(dx, 1, dz);
      normals[v * 4] = Math.round(-dx * s);
      normals[v * 4 + 1] = Math.round(s);
      normals[v * 4 + 2] = Math.round(-dz * s);
      normals[v * 4 + 3] = Math.round(127 * Math.max(0, 1 - Math.max(clear[k]!, 0) / 8));
    }
  }
  return { level, x, z, size: spacing * QUADS, low, high, positions, coarse, normals };
}

export interface Wanted {
  level: number;
  x: number;
  z: number;
}

/**
 * The patches that cover the map for a camera: small ones near it, big ones far away, no gaps and no overlaps. A patch
 * that is not `ready` is asked for through `missing`, and the bigger one it is part of stands in until it is.
 */
export function chooseTiles(
  camera: Vec3,
  half: number,
  heightsOf: (level: number, x: number, z: number) => readonly [low: number, high: number],
  ready: (tile: Wanted) => boolean = () => true,
  missing: Wanted[] = [],
): Wanted[] {
  /** Patches are asked for this much sooner than they are needed. */
  const early = 1.22;
  const out: Wanted[] = [];
  const visit = (level: number, x: number, z: number) => {
    if (level > 0) {
      const size = sizeOf(level);
      const [low, high] = heightsOf(level, x, z);
      const away = Math.hypot(
        Math.max(x - camera.x, 0, camera.x - x - size),
        Math.max(low - camera.y, 0, camera.y - high),
        Math.max(z - camera.z, 0, camera.z - z - size),
      );
      if (away < rangeOf(level - 1) * early) {
        const step = size / 2;
        const parts = ([[0, 0], [step, 0], [0, step], [step, step]] as const).map(([a, b]) => ({ level: level - 1, x: x + a, z: z + b }));
        const absent = parts.filter((part) => !ready(part));
        missing.push(...absent);
        if (absent.length === 0 && away < rangeOf(level - 1)) {
          for (const part of parts) visit(part.level, part.x, part.z);
          return;
        }
      }
    }
    out.push({ level, x, z });
  };
  const top = LEVELS - 1;
  for (let z = -half; z < half; z += sizeOf(top)) for (let x = -half; x < half; x += sizeOf(top)) visit(top, x, z);
  return out;
}
