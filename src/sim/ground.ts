import { smoothstep } from '../core/math';

/** What the ground is made of, as a tire feels it. */
export interface Surface {
  name: string;
  /** Friction compared to dry asphalt. */
  grip: number;
  /** How much more a tire has to slip here before it grips best. Loose ground gives way first. */
  slip: number;
  /** Rolling resistance on top of the tire's own, as a share of the load. */
  drag: number;
  /** Height of the bumps compared to a good highway. */
  rough: number;
  /** Dust, spray or bits of grass thrown up, 0 to 1. */
  loose: number;
  /** How much of its grip rain takes, compared to asphalt. */
  soaks: number;
}

export const SURFACES = {
  asphalt: { name: 'asphalt', grip: 1, slip: 1, drag: 0, rough: 1, loose: 0, soaks: 1 },
  concrete: { name: 'concrete', grip: 0.96, slip: 1, drag: 0, rough: 1.5, loose: 0, soaks: 1.05 },
  gravel: { name: 'gravel', grip: 0.68, slip: 2.1, drag: 0.022, rough: 3.2, loose: 0.8, soaks: 0.3 },
  dirt: { name: 'dirt', grip: 0.74, slip: 1.8, drag: 0.018, rough: 3.6, loose: 1, soaks: 0.75 },
  grass: { name: 'grass', grip: 0.62, slip: 1.9, drag: 0.045, rough: 4.2, loose: 0.5, soaks: 0.9 },
  sand: { name: 'sand', grip: 0.55, slip: 2.6, drag: 0.1, rough: 3, loose: 1, soaks: 0 },
  rock: { name: 'rock', grip: 0.5, slip: 1.4, drag: 0.02, rough: 6, loose: 0.2, soaks: 1.1 },
  water: { name: 'water', grip: 0.35, slip: 2, drag: 0.5, rough: 1, loose: 1, soaks: 0 },
} as const satisfies Record<string, Surface>;

export type SurfaceName = keyof typeof SURFACES;

/** The ground at one spot. */
export interface GroundPoint {
  height: number;
  /** Which way is straight out of the ground. */
  nx: number;
  ny: number;
  nz: number;
  surface: Surface;
}

export const createGroundPoint = (): GroundPoint => ({ height: 0, nx: 0, ny: 1, nz: 0, surface: SURFACES.asphalt });

/** Something solid that the car can run into, seen from above. Its top and bottom are heights in the world. */
export type Obstacle =
  /** A tree, pole or post. */
  | { kind: 'post'; x: number; z: number; radius: number; bottom: number; top: number }
  /** A rail or wall from one point to another. */
  | { kind: 'wall'; ax: number; az: number; bx: number; bz: number; bottom: number; top: number };

/** Rain on the ground. Whoever knows the weather keeps it up to date. */
export class Moisture {
  /** How wet everything is and how full the puddles are, 0 to 1. */
  wet = 0;
  puddles = 0;
  /** How low a spot lies compared to its surroundings, 0 to 1. The lowest ones fill first. Without this there are none. */
  low: (x: number, z: number) => number = () => 0;

  /** How deep water stands at a spot, 0 to 1, which is about an inch. */
  depthAt(x: number, z: number): number {
    return this.puddles < 0.02 ? 0 : smoothstep(0, 0.13, this.puddles * 0.62 - (1 - this.low(x, z)));
  }
}

/**
 * Share of its dry grip that a tire keeps on wet ground. `keeps` is what it keeps on a soaked road, and `deep` how deep
 * the water stands under it.
 */
export function holdOn(surface: Surface, keeps: number, wet: number, deep: number, speed: number): number {
  const loss = (1 - keeps) * surface.soaks;
  // Too fast over standing water, a tire starts to swim.
  const swims = deep * smoothstep(18, 48, speed) * (0.08 + 0.6 * loss);
  return Math.max(1 - loss * Math.max(wet, deep) - swims, 0.12);
}

/** The world as the simulation sees it. */
export interface Ground {
  /** Rain on it. Left out where it never rains. */
  readonly moisture?: Moisture;
  /** The ground at a point. `near` is a height close to the one meant, which tells a bridge from the road below it. */
  at(x: number, z: number, near: number, out: GroundPoint): GroundPoint;
  /** Everything solid within `radius` meters, added to `out`. */
  obstacles(x: number, z: number, radius: number, out: Obstacle[]): void;
}

/** Endless and level, for tests and for the highway. */
export class LevelGround implements Ground {
  readonly moisture = new Moisture();

  constructor(
    private readonly surface: Surface = SURFACES.asphalt,
    private readonly solid: Obstacle[] = [],
  ) {}

  at(_x: number, _z: number, _near: number, out: GroundPoint): GroundPoint {
    out.height = out.nx = out.nz = 0;
    out.ny = 1;
    out.surface = this.surface;
    return out;
  }

  obstacles(_x: number, _z: number, _radius: number, out: Obstacle[]): void {
    out.push(...this.solid);
  }
}

/**
 * How rough a good highway is, as the ISO 8608 standard describes it: every wavelength adds height in proportion to its
 * length. This is between that standard's classes A and B.
 */
const ROUGHNESS = 22e-6;
const REFERENCE = 0.1;
/** Waves per meter covered, from long swells to the length of a tire's footprint. */
const LONGEST = 0.03;
const SHORTEST = 2;
const WAVES = 20;

interface Wave {
  /** Radians per meter to the east and to the south. */
  x: number;
  z: number;
  /** In meters. */
  height: number;
  shift: number;
}

/** A fixed sequence, so the ground is the same on every visit. */
const BUMPS: readonly Wave[] = (() => {
  let state = 48271;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const growth = (SHORTEST / LONGEST) ** (1 / WAVES);
  return Array.from({ length: WAVES }, (_, i) => {
    const from = LONGEST * growth ** i;
    const rate = 2 * Math.PI * from * (1 + (growth - 1) * random());
    const density = ROUGHNESS * (from / REFERENCE) ** -2;
    const way = 2 * Math.PI * random();
    return { x: rate * Math.cos(way), z: rate * Math.sin(way), height: Math.sqrt(2 * density * from * (growth - 1)), shift: 2 * Math.PI * random() };
  });
})();

/** Height of the small bumps of a good highway at a point, in meters. Other surfaces have more of the same. */
export function bumpAt(x: number, z: number): number {
  let height = 0;
  for (const { x: kx, z: kz, height: most, shift } of BUMPS) height += most * Math.sin(kx * x + kz * z + shift);
  return height;
}
