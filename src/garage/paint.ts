/** Shares of light, not of the screen's colors, so they look darker written down than on a car. */
export type Rgb = readonly [number, number, number];

export type Finish = 'gloss' | 'metallic' | 'pearl' | 'matte' | 'chrome';
export type Rims = 'graphite' | 'silver' | 'bronze' | 'white' | 'gold' | 'black';

/** How a car is painted. */
export interface Look {
  /** Place in COLORS. */
  color: number;
  finish: Finish;
  /** Place in COLORS of two stripes along the middle, or -1 for none. */
  stripe: number;
  rims: Rims;
  /** Place in COLORS for the brake calipers and the small colored parts. */
  accent: number;
}

/** Every color in the shop, in the order it shows them. */
export const COLORS: readonly { name: string; light: Rgb }[] = [
  { name: 'Chalk', light: [0.74, 0.73, 0.69] },
  { name: 'Silver', light: [0.47, 0.48, 0.49] },
  { name: 'Slate', light: [0.15, 0.165, 0.18] },
  { name: 'Soot', light: [0.012, 0.012, 0.013] },
  { name: 'Signal red', light: [0.34, 0.009, 0.006] },
  { name: 'Oxblood', light: [0.11, 0.005, 0.007] },
  { name: 'Tangerine', light: [0.5, 0.085, 0.004] },
  { name: 'Mustard', light: [0.5, 0.235, 0.008] },
  { name: 'Lime', light: [0.22, 0.36, 0.01] },
  { name: 'Fir', light: [0.012, 0.075, 0.035] },
  { name: 'Sea glass', light: [0.1, 0.3, 0.24] },
  { name: 'Lagoon', light: [0.01, 0.22, 0.28] },
  { name: 'Deep blue', light: [0.014, 0.05, 0.13] },
  { name: 'Racing blue', light: [0.012, 0.085, 0.4] },
  { name: 'Plum', light: [0.065, 0.014, 0.12] },
  { name: 'Rose', light: [0.46, 0.085, 0.12] },
  { name: 'Sand', light: [0.33, 0.235, 0.135] },
  { name: 'Copper', light: [0.36, 0.13, 0.05] },
];
export const colorNamed = (name: string): number => COLORS.findIndex((color) => color.name === name);

/** What a finish does to a color: metal, roughness, clear lacquer, sparkling flakes, and how much it changes at an angle. */
export const FINISHES: Record<Finish, { name: string; metal: number; rough: number; coat: number; flakes: number; shift: number }> = {
  gloss: { name: 'Gloss', metal: 0, rough: 0.42, coat: 1, flakes: 0, shift: 0 },
  metallic: { name: 'Metallic', metal: 0.82, rough: 0.34, coat: 1, flakes: 0.8, shift: 0 },
  pearl: { name: 'Pearl', metal: 0.45, rough: 0.36, coat: 1, flakes: 0.35, shift: 1 },
  matte: { name: 'Matte', metal: 0.25, rough: 0.56, coat: 0, flakes: 0, shift: 0 },
  chrome: { name: 'Mirror', metal: 1, rough: 0.09, coat: 0.6, flakes: 0, shift: 0 },
};

export const RIMS: Record<Rims, { name: string; light: Rgb; metal: number; rough: number }> = {
  graphite: { name: 'Graphite', light: [0.07, 0.072, 0.077], metal: 0.9, rough: 0.34 },
  silver: { name: 'Silver', light: [0.5, 0.5, 0.51], metal: 0.95, rough: 0.28 },
  bronze: { name: 'Bronze', light: [0.25, 0.14, 0.055], metal: 0.9, rough: 0.34 },
  white: { name: 'White', light: [0.68, 0.68, 0.66], metal: 0, rough: 0.4 },
  gold: { name: 'Gold', light: [0.56, 0.34, 0.08], metal: 0.95, rough: 0.28 },
  black: { name: 'Black', light: [0.012, 0.012, 0.013], metal: 0.1, rough: 0.3 },
};
