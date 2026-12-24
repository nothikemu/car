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
  rollingRadius: 0.348,

  // 4.0 L twin-turbo V8. 881 Nm is 650 lb-ft; power peaks at 700 hp near 7,000 rpm.
  engine: {
    idleRpm: 850,
    redlineRpm: 7500,
    torque: [
      [1000, 420],
      [1500, 560],
      [2000, 720],
      [2500, 850],
      [3000, 881],
      [5000, 881],
      [5500, 875],
      [6000, 820],
      [6500, 763],
      [7000, 712],
      [7500, 640],
      [8500, 420],
    ],
    inertia: 0.28,
    boostTarget: 1.25,
  },

  // Gears run out at 62, 89, 119, 151 and 187 mph; sixth would reach 224 and meets the wind at about 205.
  gearbox: { ratios: [2.78, 1.93, 1.45, 1.14, 0.92, 0.77], reverse: 2.9, final: 3.55 },
  clutchTorque: 1350,

  massHeight: 0.48,
  // Warm track-day tires.
  tireGrip: 1.4,

  // Chosen so drag balances power at about 205 mph.
  dragArea: 0.92,
  liftArea: 0.3,
  rollingResistance: 0.013,

  steeringRatio: 14,
  // 2.5 turns lock to lock.
  steeringLock: 1.25 * 2 * Math.PI,
  understeer: 0.0026,
};
