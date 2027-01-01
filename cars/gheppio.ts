import type { CarSpec } from '../src/sim/car-spec';

/** Sarti Gheppio: a V10 behind the seats, 8,700 rpm, and wings that mean it. The quickest car on the island, and the least forgiving. */
export const gheppio: CarSpec = {
  id: 'gheppio',

  massKg: 1390,
  frontWeight: 0.42,

  wheelbase: 2.65,
  trackFront: 1.67,
  trackRear: 1.62,
  // 255/30R20 front, 325/30R21 rear.
  tireRadiusFront: 0.33,
  tireRadiusRear: 0.352,
  tireWidthFront: 0.255,
  tireWidthRear: 0.325,
  rollingRadius: 0.349,

  // 5.2 L V10, about 630 hp, and nothing much below 4,000 rpm.
  engine: {
    idleRpm: 1000,
    redlineRpm: 8700,
    torque: [
      [1000, 300],
      [2000, 385],
      [3000, 445],
      [4000, 500],
      [5000, 545],
      [6000, 575],
      [6800, 582],
      [7500, 570],
      [8200, 546],
      [8700, 510],
      [9700, 320],
    ],
    inertia: 0.17,
    boostTarget: 0,
    launchRpm: 5200,
    voice: {
      // Evenly spaced, five to a side: two smooth howls instead of a rumble.
      fires: [[0, 144, 288, 432, 576], [72, 216, 360, 504, 648]],
      uneven: 0.05,
      pipe: [
        { long: 0.75, wide: 0.05 },
        { long: 0.5, wide: 0.066 },
        { long: 0.3, wide: 0.12, soft: 0.1 },
        { long: 0.3, wide: 0.08 },
      ],
      edge: 1,
      pops: 0.6,
      intake: 2.6,
      valves: 1.1,
      gears: 1.9,
      whistle: 0,
      vent: 0,
    },
  },

  gearbox: { ratios: [2.9, 2.06, 1.59, 1.28, 1.06, 0.89], reverse: 2.9, final: 3.75 },
  clutchTorque: 1000,

  massHeight: 0.43,
  inertia: { pitch: 1900, yaw: 2050, roll: 520 },
  tires: {
    front: { grip: 1.42, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.105, peakAcross: 0.135, slide: 0.8, stretchAlong: 0.18, stretchAcross: 0.4 },
    rear: { grip: 1.52, ratedLoad: 4000, loadLoss: 0.07, peakAlong: 0.105, peakAcross: 0.125, slide: 0.81, stretchAlong: 0.18, stretchAcross: 0.4 },
    loose: -0.6,
    wet: 0.66,
  },
  wheelInertia: { front: 1.4, rear: 2 },
  suspension: {
    front: { spring: 62_000, bump: 3000, rebound: 5800, antiRoll: 15_000, up: 0.065, down: 0.075 },
    rear: { spring: 78_000, bump: 3500, rebound: 6600, antiRoll: 9000, up: 0.07, down: 0.08 },
  },
  brakes: { front: 3300, rear: 2000, hand: 2700 },
  frontDrive: 0,
  differential: { preload: 100, lock: 0.42 },
  center: { preload: 0, lock: 0 },
  size: { halfLength: 2.27, halfWidth: 0.97, height: 1.16 },

  dragArea: 0.78,
  liftArea: 0.95,
  liftFront: 0.43,
  rollingResistance: 0.012,

  steeringRatio: 12.8,
  steeringLock: 1.1 * 2 * Math.PI,
};
