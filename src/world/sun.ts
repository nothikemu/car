import { clamp, lerp, smoothstep, type Vec3 } from '../core/math';

const DEGREES = Math.PI / 180;
/** The island lies as far north as Sicily, and it is early spring. */
const LATITUDE = 38 * DEGREES;
const DECLINATION = -2 * DEGREES;

export type Triple = readonly [number, number, number];

/** When people like to drive. The afternoon is the light that the island was made in. */
export const HOURS = { morning: 8.1, noon: 12.4, afternoon: 15.87, dusk: 17.72, night: 22.5 } as const;
export type DayPart = keyof typeof HOURS;

/** Which part of the day an hour belongs to. */
export function partOf(hour: number): DayPart {
  const h = ((hour % 24) + 24) % 24;
  if (h < 5.9 || h >= 18.6) return 'night';
  return h < 10.5 ? 'morning' : h < 14 ? 'noon' : h < 17.2 ? 'afternoon' : 'dusk';
}

/** The way to the sun at an hour of the day, in the world's axes: x east, y up, z south. */
export function towardSun(hour: number): Vec3 {
  const angle = (hour - 12) * 15 * DEGREES;
  const [sd, cd, sl, cl] = [Math.sin(DECLINATION), Math.cos(DECLINATION), Math.sin(LATITUDE), Math.cos(LATITUDE)];
  return { x: -cd * Math.sin(angle), y: sl * sd + cl * cd * Math.cos(angle), z: -(cl * sd - sl * cd * Math.cos(angle)) };
}

/** How high it stands, in degrees. Below 0 it has set. */
export const heightOf = ({ y }: Pick<Vec3, 'y'>): number => Math.asin(clamp(y, -1, 1)) / DEGREES;

/** Light of the sun above the air, and how much of each color one thickness of air takes out. Chosen so that the afternoon looks as it always did. */
const ABOVE = 38;
const AIR: Triple = [0.1, 0.191, 0.352];

/** Direct sunlight on a surface that faces it: white at noon, gold in the evening, red at the horizon, nothing below it. */
export function sunlight(height: number): Triple {
  if (height < -0.9) return [0, 0, 0];
  const h = Math.max(height, 0);
  // Thicknesses of air the light comes through, after Kasten and Young.
  const mass = 1 / (Math.sin(h * DEGREES) + 0.50572 * (h + 6.07995) ** -1.6364);
  const risen = smoothstep(-0.9, 0.4, height);
  return AIR.map((share) => ABOVE * Math.exp(-share * mass) * risen) as unknown as Triple;
}

export const luminance = ([r, g, b]: Triple): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Light that a clear sky puts on level ground, compared to a sun 24 degrees high. Heights in degrees. */
const SKY: readonly (readonly [number, number])[] = [[-18, 0], [-12, 0.0004], [-8, 0.006], [-5, 0.025], [-2.5, 0.07], [0, 0.17], [3, 0.33], [8, 0.56], [15, 0.79], [24, 1], [50, 1.35], [90, 1.5]];

/** Reads a table between its entries. */
function read(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0]![0]) return table[0]![1];
  for (let i = 1; i < table.length; i++) {
    const [[a, va], [b, vb]] = [table[i - 1]!, table[i]!];
    if (x <= b) return lerp(va, vb, (x - a) / (b - a));
  }
  return table.at(-1)![1];
}

export const SKY_LIGHT = 3.5;
/** Light of a clear sky on level ground, in the scene's units. */
export const skylight = (height: number): number => SKY_LIGHT * read(SKY, height);

/** How long the film is exposed for a certain light on level ground, as a photographer would: shorter in the sun, and not so long at night that it looks like day. */
const EXPOSURES: readonly (readonly [number, number])[] = [[0.08, 1.95], [0.3, 1.78], [1, 1.42], [2.5, 1.02], [5, 0.72], [13.3, 0.42], [30, 0.32]];
export function exposureFor(light: number): number {
  const logs = EXPOSURES.map(([x, y]) => [Math.log(x), Math.log(y)] as const);
  return Math.exp(read(logs, Math.log(Math.max(light, 1e-3))));
}
