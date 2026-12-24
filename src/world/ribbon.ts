import type { RoadPath } from './road-path';

/** Triangles for a flat strip of road, ready to hand to the renderer. */
export interface Ribbon {
  /** World position the vertices are measured from. */
  origin: { x: number; z: number };
  positions: Float32Array;
  /** Per vertex: meters right of the centerline, and meters along this strip. */
  uvs: Float32Array;
  indices: Uint16Array;
}

/** Distance between cross sections. At the tightest bend the straight edges stay within a centimeter of the curve. */
const STEP = 5;

export function buildRibbon(path: RoadPath, s0: number, s1: number, left: number, right: number): Ribbon {
  const rows = Math.ceil((s1 - s0) / STEP) + 1;
  const positions = new Float32Array(rows * 2 * 3);
  const uvs = new Float32Array(rows * 2 * 2);
  const indices = new Uint16Array((rows - 1) * 6);
  const middle = path.pointAt((s0 + s1) / 2);
  const origin = { x: middle.x, z: middle.z };

  for (let row = 0; row < rows; row++) {
    const along = row === rows - 1 ? s1 - s0 : row * STEP;
    [left, right].forEach((lateral, side) => {
      const p = path.offsetAt(s0 + along, lateral);
      const v = row * 2 + side;
      positions.set([p.x - origin.x, 0, p.z - origin.z], v * 3);
      uvs.set([lateral, along], v * 2);
    });
    if (row < rows - 1) {
      const v = row * 2;
      indices.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], row * 6);
    }
  }
  return { origin, positions, uvs, indices };
}
