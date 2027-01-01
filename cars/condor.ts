import type { CarSpec } from '../src/sim/car-spec';

/** Marlow Condor: an old muscle car. Seven liters, no turbo, no wing, soft springs, and a tail that comes around when asked. */
export const condor: CarSpec = {
  id: 'condor',

  massKg: 1640,
  frontWeight: 0.55,

  wheelbase: 2.8,
  trackFront: 1.56,
  trackRear: 1.55,
  // 245/50R17 front, 285/45R17 rear.
  tireRadiusFront: 0.338,
  tireRadiusRear: 0.344,
  tireWidthFront: 0.245,
  tireWidthRear: 0.285,
  rollingRadius: 0.34,

  // 7.0 L V8, about 460 hp, and pulling from the first touch of the pedal.
  engine: {
    idleRpm: 780,
    redlineRpm: 6400,
    torque: [
      [800, 470],
      [1500, 560],
      [2500, 625],
      [3500, 655],
      [4200, 650],
      [5000, 615],
      [5500, 585],
      [6000, 535],
      [6400, 480],
      [7500, 300],
    ],
    inertia: 0.34,
    boostTarget: 0,
    launchRpm: 2900,
    voice: {
      fires: [[0, 180, 450, 630], [90, 270, 360, 540]],
      uneven: 0.42,
      pipe: [
        { long: 0.85, wide: 0.06 },
        { long: 1.5, wide: 0.066 },
        { long: 0.5, wide: 0.11, soft: 0.16 },
        { long: 1.5, wide: 0.066 },
      ],
      edge: 0.78,
      pops: 0.5,
      intake: 2.2,
      valves: 1.6,
      gears: 1.4,
      whistle: 0,
      vent: 0,
    },
  },

  gearbox: { ratios: [2.95, 1.98, 1.41, 1.06, 0.8], reverse: 2.9, final: 3.5 },
  clutchTorque: 1050,

  massHeight: 0.53,
  inertia: { pitch: 2800, yaw: 3000, roll: 660 },
  tires: {
    front: { grip: 1.1, ratedLoad: 4000, loadLoss: 0.09, peakAlong: 0.13, peakAcross: 0.175, slide: 0.86, stretchAlong: 0.24, stretchAcross: 0.55 },
    rear: { grip: 1.15, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.13, peakAcross: 0.165, slide: 0.87, stretchAlong: 0.24, stretchAcross: 0.55 },
    loose: -0.15,
    wet: 0.73,
  },
  wheelInertia: { front: 1.9, rear: 2.2 },
  suspension: {
    front: { spring: 36_000, bump: 2000, rebound: 3600, antiRoll: 12_000, up: 0.1, down: 0.11 },
    rear: { spring: 33_000, bump: 1900, rebound: 3300, antiRoll: 4000, up: 0.11, down: 0.12 },
  },
  brakes: { front: 2900, rear: 1400, hand: 2600 },
  frontDrive: 0,
  differential: { preload: 70, lock: 0.4 },
  center: { preload: 0, lock: 0 },
  size: { halfLength: 2.42, halfWidth: 0.95, height: 1.31 },

  dragArea: 1.0,
  liftArea: -0.06,
  liftFront: 0.6,
  rollingResistance: 0.014,

  steeringRatio: 16,
  steeringLock: 1.45 * 2 * Math.PI,
};
