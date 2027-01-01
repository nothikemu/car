import { clamp } from '../core/math';
import type { AxleSpec, CarSpec } from '../sim/car-spec';

/** How a car is set up. Every value runs from -1 to 1, and 0 is how it came. */
export interface Tuning {
  gearing: number;
  height: number;
  springs: number;
  dampers: number;
  balance: number;
  brakes: number;
  lock: number;
  split: number;
}

export const untuned = (): Tuning => ({ gearing: 0, height: 0, springs: 0, dampers: 0, balance: 0, brakes: 0, lock: 0, split: 0 });

/** What each slider is called, and what its two ends mean. */
export const DIALS: readonly { key: keyof Tuning; name: string; low: string; high: string; about: string }[] = [
  { key: 'gearing', name: 'Gearing', low: 'Top speed', high: 'Acceleration', about: 'Long gears run out later. Short ones pull harder.' },
  { key: 'balance', name: 'Balance', low: 'Steady', high: 'Lively', about: 'Moves the roll stiffness back, so that the tail helps to turn.' },
  { key: 'springs', name: 'Springs', low: 'Soft', high: 'Stiff', about: 'Soft springs keep the wheels down on bad roads. Stiff ones answer sooner.' },
  { key: 'dampers', name: 'Dampers', low: 'Loose', high: 'Tight', about: 'How quickly the body settles.' },
  { key: 'height', name: 'Ride height', low: 'Low', high: 'High', about: 'Low corners flatter. High clears rocks and lands softer.' },
  { key: 'brakes', name: 'Brake balance', low: 'Rear', high: 'Front', about: 'More at the back turns the car in under braking.' },
  { key: 'lock', name: 'Differential', low: 'Open', high: 'Locked', about: 'A locked one drives both wheels out of a corner, and pushes wide into it.' },
  { key: 'split', name: 'Drive split', low: 'Rear', high: 'Front', about: 'Where the engine sends its torque.' },
];

/** Whether a slider does anything for this car. Only four driven wheels have a split. */
export const applies = (key: keyof Tuning, car: CarSpec): boolean => key !== 'split' || (car.frontDrive > 0 && car.frontDrive < 1);

/** Sets a car up. */
export function tune(car: CarSpec, t: Tuning): CarSpec {
  const times = (by: number, most: number) => most ** by;
  const lift = t.height * 0.028;
  const axle = (a: AxleSpec, roll: number): AxleSpec => ({
    ...a,
    spring: a.spring * times(t.springs, 1.35),
    bump: a.bump * times(t.dampers, 1.4),
    rebound: a.rebound * times(t.dampers, 1.4),
    antiRoll: a.antiRoll * times(t.springs, 1.25) * times(roll, 2.2),
    // A lower body has less way to its stops.
    up: a.up + lift * 0.6,
  });
  const { brakes, differential } = car;
  const share = clamp(brakes.front / (brakes.front + brakes.rear) + t.brakes * 0.11, 0.35, 0.9);
  const all = brakes.front + brakes.rear;
  const driven = car.frontDrive > 0 && car.frontDrive < 1;
  return {
    ...car,
    gearbox: { ...car.gearbox, final: car.gearbox.final * times(t.gearing, 1.16) },
    massHeight: car.massHeight + lift,
    suspension: { front: axle(car.suspension.front, -t.balance), rear: axle(car.suspension.rear, t.balance) },
    brakes: { ...brakes, front: all * share, rear: all * (1 - share) },
    differential: { preload: differential.preload * times(t.lock, 2), lock: clamp(differential.lock + t.lock * 0.32, 0.05, 0.95) },
    frontDrive: driven ? clamp(car.frontDrive + t.split * 0.24, 0.08, 0.72) : car.frontDrive,
  };
}
