import { clamp } from '../core/math';
import { abilityOf, type Ability } from '../race/ability';
import type { CarSpec } from '../sim/car-spec';

const G = 9.80665;
const STEP = 5;
/** An imaginary road that asks for everything: pieces of it as meters and radius in meters, 0 for straight. */
const COURSE: readonly (readonly [number, number])[] = [
  [420, 0], [60, 45], [110, 0], [50, 30], [260, 0], [120, 120], [80, 70], [560, 0], [45, 22], [90, 0], [60, 35], [180, 0], [200, 220], [700, 0], [90, 60], [70, 0], [70, 80], [240, 0],
];
const BENDS = Float64Array.from(COURSE.flatMap(([meters, radius]) => Array.from({ length: Math.round(meters / STEP) }, () => (radius ? 1 / radius : 0))));
const LENGTH = BENDS.length * STEP;

/** Average speed of a brave driver around the imaginary road, in m/s. `loose` takes the same road unpaved. */
function pace(car: Ability, loose = false): number {
  const ground = loose ? 0.6 + 0.2 * car.loose : 1;
  const count = BENDS.length;
  const most = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const mu = car.cornering * ground;
    const corner = BENDS[k]! - mu * car.downforce;
    most[k] = Math.min(corner > 1e-6 ? Math.sqrt((mu * G) / corner) : car.top, car.top);
  }
  // Twice around, so that it starts as fast as it ends.
  for (let k = count * 2 - 1; k >= 0; k--) {
    const [here, next] = [k % count, (k + 1) % count];
    const v = most[next]!;
    most[here] = Math.min(most[here]!, Math.sqrt(v * v + 2 * STEP * (G * car.braking * ground + car.wind * v * v)));
  }
  let v = most[0]!;
  let time = 0;
  for (let k = 1; k <= count * 2; k++) {
    const pull = Math.min(car.pull * ground, car.power / Math.max(v, 5)) - car.wind * v * v;
    const next = Math.min(Math.sqrt(Math.max(v * v + 2 * pull * STEP, 1)), most[k % count]!);
    if (k > count) time += (2 * STEP) / (v + next);
    v = next;
  }
  return LENGTH / time;
}

/** What a car is good for, each from 0 to 10, and all of it in one number. */
export interface Rating {
  /** On the sailors' scale of wind, 0 to 12. */
  force: number;
  speed: number;
  launch: number;
  cornering: number;
  braking: number;
  dirt: number;
}

const share = (value: number, none: number, full: number) => clamp(((value - none) / (full - none)) * 10, 0, 10);

export function rate(car: CarSpec): Rating {
  const ability = abilityOf(car);
  return {
    force: clamp((pace(ability) - 26.8) / 1.93, 0, 12),
    speed: share(ability.top, 55, 104),
    launch: share(1 / (1 / Math.max(ability.pull, 1) + 26 / ability.power), 2.4, 7),
    cornering: share(ability.cornering + ability.downforce * 1600, 0.7, 2.1),
    braking: share(ability.braking + ability.downforce * 900, 0.6, 1.6),
    dirt: share(pace(ability, true), 25.5, 37),
  };
}

const WINDS = ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze', 'Strong breeze', 'Near gale', 'Gale', 'Strong gale', 'Storm', 'Violent storm', 'Hurricane'];

/** What sailors call a wind of that force. */
export const windOf = (force: number): string => WINDS[clamp(Math.floor(force + 0.05), 0, 12)]!;
