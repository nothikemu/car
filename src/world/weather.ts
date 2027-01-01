import { clamp, moveToward } from '../core/math';

/** What the sky does. Everything but the wind runs from 0 to 1. */
export interface Conditions {
  /** Share of the sky that heaps of cloud cover. */
  clouds: number;
  /** A gray layer under everything, which hides the sun. */
  veil: number;
  rain: number;
  fog: number;
  /** In m/s. */
  wind: number;
  /** How often lightning strikes: 1 is every few seconds. */
  storm: number;
}

export const SKIES = {
  clear: { clouds: 0.1, veil: 0, rain: 0, fog: 0, wind: 2.5, storm: 0 },
  fair: { clouds: 0.42, veil: 0, rain: 0, fog: 0, wind: 4, storm: 0 },
  overcast: { clouds: 0.85, veil: 0.97, rain: 0, fog: 0.05, wind: 6, storm: 0 },
  rain: { clouds: 0.95, veil: 1, rain: 0.55, fog: 0.12, wind: 7.5, storm: 0 },
  storm: { clouds: 1, veil: 1, rain: 1, fog: 0.2, wind: 14, storm: 1 },
  fog: { clouds: 0.4, veil: 0.92, rain: 0, fog: 1, wind: 1, storm: 0 },
} as const satisfies Record<string, Conditions>;
export type Sky = keyof typeof SKIES;

/** What tends to come after what, for weather that is left to itself. */
const AFTER: Record<Sky, readonly Sky[]> = {
  clear: ['fair', 'fair', 'clear', 'fog'],
  fair: ['clear', 'overcast', 'fair'],
  overcast: ['rain', 'fair', 'rain'],
  rain: ['storm', 'overcast', 'rain'],
  storm: ['rain', 'overcast'],
  fog: ['fair', 'clear'],
};
/** Seconds that each lasts at least, and how much longer it may. */
const LASTS = { least: 150, more: 210 };

/** How fast each part of the weather can change, per second. Rain waits for its clouds. */
const PACE = { clouds: 1 / 34, veil: 1 / 26, rain: 1 / 16, fog: 1 / 40, wind: 0.5, storm: 1 / 12 };
/** Seconds that full rain takes to soak a dry road and to fill its puddles, and the sun to dry them again. */
const SOAK = 42;
const FILL = 150;
const DRY = 260;
const DRAIN = 420;

/** A bolt of lightning: how long ago in seconds, where it came down in radians from north toward west, and how far away in meters. */
export interface Bolt {
  age: number;
  bearing: number;
  away: number;
  /** Tells bolts apart, and gives each its own shape. */
  seed: number;
}

/** The weather over the island. Runs on its own clock, so that the same start always gives the same weather. */
export class Weather {
  readonly now: Conditions;
  /** How wet the roads are, and how full the puddles in them, 0 to 1. */
  wet: number;
  puddles: number;
  /** Changes by itself from time to time. */
  free = false;
  readonly bolt: Bolt = { age: Infinity, bearing: 0, away: 0, seed: 0 };
  private left = LASTS.least;
  private untilBolt = 4;
  private state: number;

  constructor(public sky: Sky = 'fair', seed = 1) {
    this.now = { ...SKIES[sky] };
    this.wet = this.now.rain > 0 ? 1 : 0;
    this.puddles = this.now.rain;
    this.state = seed >>> 0 || 1;
  }

  /** A number from 0 to 1. */
  private dice(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 4294967296;
  }

  /** Lets another sky move in. At once if asked, as after a jump in time. */
  turn(sky: Sky, atOnce = false): void {
    this.sky = sky;
    this.left = LASTS.least + LASTS.more * this.dice();
    if (!atOnce) return;
    Object.assign(this.now, SKIES[sky]);
    this.wet = this.now.rain > 0 ? 1 : 0;
    this.puddles = this.now.rain;
    this.bolt.age = Infinity;
  }

  /** `sunny` is how strongly the sun shines on the ground, 0 to 1. It dries the roads. */
  step(dt: number, sunny = 0.5): void {
    const { now } = this;
    if (this.free && (this.left -= dt) < 0) {
      const next = AFTER[this.sky];
      this.turn(next[Math.floor(this.dice() * next.length)]!);
    }
    const goal: Conditions = SKIES[this.sky];
    for (const key of ['clouds', 'veil', 'fog', 'wind', 'storm'] as const) now[key] = moveToward(now[key], goal[key], PACE[key] * dt);
    // No rain from a blue sky, neither on its way in nor on its way out.
    now.rain = moveToward(now.rain, Math.min(goal.rain, clamp((now.veil - 0.6) / 0.4, 0, 1)), PACE.rain * dt);

    const drying = (1 - now.rain) * (0.35 + 0.65 * sunny * (1 - now.veil));
    this.wet = clamp(this.wet + (Math.sqrt(now.rain) / SOAK - (now.rain > 0.02 ? 0 : drying / DRY)) * dt, 0, 1);
    const full = now.rain > 0.02 ? 0.35 + 0.65 * now.rain : 0;
    this.puddles = this.puddles < full ? Math.min(this.puddles + (now.rain / FILL) * dt, full) : Math.max(this.puddles - (drying / DRAIN) * dt, full);

    this.bolt.age += dt;
    if (now.storm > 0.3 && (this.untilBolt -= dt * now.storm) < 0) {
      const near = this.dice();
      Object.assign(this.bolt, { age: 0, bearing: this.dice() * 2 * Math.PI, away: 900 + 7000 * near * near, seed: 1 + Math.floor(this.dice() * 1e5) });
      this.untilBolt = 3.5 + 14 * this.dice();
    }
  }
}

/** How bright a bolt lights up the land this long after it struck, 0 to 1. It flickers two or three times. */
export function flashOf({ age, away, seed }: Bolt): number {
  if (age > 0.9) return 0;
  const strokes = [0, 0.09 + (seed % 7) * 0.012, 0.2 + (seed % 5) * 0.03];
  let light = 0;
  strokes.forEach((at, i) => void (age >= at && (light = Math.max(light, Math.exp((at - age) * 17) * (i === 1 ? 1 : 0.7)))));
  return light / (1 + (away / 3200) ** 2);
}
