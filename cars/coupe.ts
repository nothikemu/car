import type { CarSpec } from '../src/sim/car-spec';

/** The first car: a fictional front-engine, rear-drive coupe with a twin-turbo V8. */
export const coupe: CarSpec = {
  id: 'coupe',

  massKg: 1600,
  frontWeight: 0.52,

  wheelbase: 2.7,
  trackFront: 1.64,
  trackRear: 1.61,
  // 275/35R20 front, 325/30R20 rear.
  tireRadiusFront: 0.35,
  tireRadiusRear: 0.351,
  tireWidthFront: 0.275,
  tireWidthRear: 0.325,

  // 700 hp.
  powerW: 700 * 745.7,
  drivelineEfficiency: 0.88,

  // Chosen so drag balances power at about 205 mph.
  dragArea: 0.92,
  rollingResistance: 0.013,

  steeringRatio: 14,
  // 2.5 turns lock to lock.
  steeringLock: 1.25 * 2 * Math.PI,
  understeer: 0.0026,
};
