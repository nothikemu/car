import { clamp } from '../core/math';

/** One color of a square picture that repeats, row by row from its top. */
export interface Pattern {
  size: number;
  /** Four bytes per pixel. */
  data: Uint8ClampedArray;
}

/** In the tracks of the wheels the road lies a little lower than the picture says. */
const RUTS = { share: 0.77, lower: 0.15 };

/** How low each spot of a road lies, 0 to 1. The same hollows that render/materials/wet.ts fills with water on the screen. */
export function lowSpots({ size, data }: Pattern): (x: number, z: number) => number {
  const red = Float32Array.from({ length: size * size }, (_, i) => data[i * 4]! / 255);
  /** The picture's first row is at the top, and v counts from the bottom. */
  const read = (u: number, v: number) => {
    const [p, q] = [(u - Math.floor(u)) * size - 0.5, (Math.ceil(v) - v) * size - 0.5];
    const [i, j] = [Math.floor(p), Math.floor(q)];
    const [s, t] = [p - i, q - j];
    const at = (di: number, dj: number) => red[((j + dj + size) % size) * size + ((i + di + size) % size)]!;
    return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
  };
  return (x, z) => {
    const [gx, gy] = [x, -z];
    const broad = read((gx * 0.8 + gy * 0.6) / 32, (gy * 0.8 - gx * 0.6) / 32) * 0.62 + read(gx / 9.6, gy / 9.6) * 0.38;
    return clamp((broad - 0.5) * 1.7 + 0.5, 0, 1) * RUTS.share + RUTS.lower;
  };
}
