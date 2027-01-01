import type { CarSpec } from '../src/sim/car-spec';

/** Oriel Finch: a small, light hatchback with a turbo four and front-wheel drive. Pulls itself out of corners, lifts a rear wheel into them. */
export const finch: CarSpec = {
  id: 'finch',

  massKg: 1290,
  frontWeight: 0.62,

  wheelbase: 2.6,
  trackFront: 1.56,
  trackRear: 1.55,
  // 235/40R18 all around.
  tireRadiusFront: 0.322,
  tireRadiusRear: 0.322,
  tireWidthFront: 0.235,
  tireWidthRear: 0.235,
  rollingRadius: 0.318,

  // 2.0 L turbo four, about 300 hp.
  engine: {
    idleRpm: 880,
    redlineRpm: 7000,
    torque: [
      [1000, 165],
      [1500, 235],
      [2000, 330],
      [2500, 400],
      [4800, 400],
      [5500, 385],
      [6000, 357],
      [6500, 322],
      [7000, 282],
      [8000, 170],
    ],
    inertia: 0.16,
    boostTarget: 1.35,
    launchRpm: 3300,
    voice: {
      fires: [[0, 180, 360, 540]],
      uneven: 0.1,
      pipe: [
        { long: 0.42, wide: 0.048 },
        { long: 0.06, wide: 0.038 },
        { long: 1.1, wide: 0.063 },
        { long: 0.2, wide: 0.078, soft: 0.18 },
        { long: 0.95, wide: 0.063 },
        { long: 0.24, wide: 0.1, soft: 0.14 },
        { long: 0.18, wide: 0.07 },
      ],
      edge: 0.82,
      pops: 1,
      intake: 1.1,
      valves: 1.2,
      gears: 0.8,
      whistle: 1.2,
      vent: 1.3,
    },
  },

  gearbox: { ratios: [3.45, 2.12, 1.5, 1.14, 0.91, 0.74], reverse: 3.2, final: 3.95 },
  clutchTorque: 640,

  massHeight: 0.52,
  inertia: { pitch: 1850, yaw: 1980, roll: 500 },
  tires: {
    front: { grip: 1.27, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.115, peakAcross: 0.15, slide: 0.84, stretchAlong: 0.18, stretchAcross: 0.4 },
    rear: { grip: 1.24, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.115, peakAcross: 0.135, slide: 0.84, stretchAlong: 0.18, stretchAcross: 0.38 },
    loose: 0.1,
    wet: 0.75,
  },
  wheelInertia: { front: 1.25, rear: 1.2 },
  // Stiff at the back, so that the tail helps to turn.
  suspension: {
    front: { spring: 52_000, bump: 2600, rebound: 5000, antiRoll: 9000, up: 0.08, down: 0.09 },
    rear: { spring: 42_000, bump: 1900, rebound: 3700, antiRoll: 21_000, up: 0.085, down: 0.1 },
  },
  brakes: { front: 2900, rear: 1000, hand: 2100 },
  frontDrive: 1,
  differential: { preload: 60, lock: 0.34 },
  center: { preload: 0, lock: 0 },
  size: { halfLength: 2.03, halfWidth: 0.9, height: 1.44 },

  dragArea: 0.73,
  liftArea: 0.12,
  liftFront: 0.4,
  rollingResistance: 0.013,

  steeringRatio: 13,
  steeringLock: 1.15 * 2 * Math.PI,
};
