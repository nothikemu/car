import type { CarSpec } from '../src/sim/car-spec';

/** Halden Shrike, the first car: a fictional front-engine, rear-drive coupe with a twin-turbo V8. */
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
    launchRpm: 3800,
    // A cross-plane V8: each side fires unevenly, which is where its rumble comes from. Turbos soften it, short pipes do not.
    voice: {
      fires: [[0, 180, 450, 630], [90, 270, 360, 540]],
      uneven: 0.34,
      pipe: [
        { long: 0.5, wide: 0.055 },
        { long: 0.08, wide: 0.044 },
        { long: 1.25, wide: 0.07 },
        { long: 0.24, wide: 0.088, soft: 0.22 },
        { long: 0.8, wide: 0.07 },
        { long: 0.3, wide: 0.115, soft: 0.12 },
        { long: 0.34, wide: 0.076 },
      ],
      edge: 0.62,
      pops: 0.75,
      intake: 1,
      valves: 1,
      gears: 1,
      whistle: 1,
      vent: 1,
    },
  },

  // Gears run out at 62, 89, 119, 151 and 187 mph; sixth would reach 224 and meets the wind at about 205.
  gearbox: { ratios: [2.78, 1.93, 1.45, 1.14, 0.92, 0.77], reverse: 2.9, final: 3.55 },
  clutchTorque: 1350,

  massHeight: 0.48,
  inertia: { pitch: 2650, yaw: 2850, roll: 640 },
  // Warm track-day tires, wider at the back.
  tires: {
    front: { grip: 1.3, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.11, peakAcross: 0.15, slide: 0.83, stretchAlong: 0.2, stretchAcross: 0.45 },
    rear: { grip: 1.42, ratedLoad: 4000, loadLoss: 0.07, peakAlong: 0.11, peakAcross: 0.145, slide: 0.84, stretchAlong: 0.2, stretchAcross: 0.45 },
    loose: -0.3,
    wet: 0.72,
  },
  wheelInertia: { front: 1.7, rear: 2.1 },
  // About 1.9 and 2.05 swings per second, and two degrees of lean for each g.
  suspension: {
    front: { spring: 59_000, bump: 3000, rebound: 5900, antiRoll: 14_000, up: 0.075, down: 0.09 },
    rear: { spring: 63_500, bump: 2900, rebound: 5600, antiRoll: 7500, up: 0.08, down: 0.095 },
  },
  brakes: { front: 3500, rear: 1700, hand: 2700 },
  frontDrive: 0,
  differential: { preload: 90, lock: 0.45 },
  center: { preload: 0, lock: 0 },
  size: { halfLength: 2.27, halfWidth: 0.95, height: 1.26 },

  // Chosen so drag balances power at about 205 mph.
  dragArea: 0.92,
  liftArea: 0.34,
  liftFront: 0.42,
  rollingResistance: 0.013,

  steeringRatio: 14,
  // 2.5 turns lock to lock.
  steeringLock: 1.25 * 2 * Math.PI,
};
