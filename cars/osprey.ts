import type { CarSpec } from '../src/sim/car-spec';

/** Harrow Osprey: a truck for the desert. Knobby tires as high as a knee, a foot of suspension, all four wheels driven. Roads are optional. */
export const osprey: CarSpec = {
  id: 'osprey',

  massKg: 2250,
  frontWeight: 0.55,

  wheelbase: 3.1,
  trackFront: 1.8,
  trackRear: 1.8,
  // 35 inches high.
  tireRadiusFront: 0.442,
  tireRadiusRear: 0.442,
  tireWidthFront: 0.315,
  tireWidthRear: 0.315,
  rollingRadius: 0.432,

  // 6.2 L V8, about 440 hp.
  engine: {
    idleRpm: 720,
    redlineRpm: 6300,
    torque: [
      [800, 410],
      [1500, 505],
      [2500, 570],
      [3500, 610],
      [4500, 615],
      [5000, 602],
      [5500, 572],
      [6000, 522],
      [6300, 485],
      [7300, 320],
    ],
    inertia: 0.33,
    boostTarget: 0,
    launchRpm: 2800,
    voice: {
      fires: [[0, 180, 450, 630], [90, 270, 360, 540]],
      uneven: 0.3,
      pipe: [
        { long: 0.7, wide: 0.06 },
        { long: 1.1, wide: 0.07 },
        { long: 0.6, wide: 0.15, soft: 0.25 },
        { long: 0.7, wide: 0.076 },
      ],
      edge: 0.55,
      pops: 0.25,
      intake: 1.8,
      valves: 1.2,
      gears: 2.2,
      whistle: 0,
      vent: 0,
    },
  },

  gearbox: { ratios: [3.9, 2.45, 1.7, 1.27, 1, 0.8], reverse: 3.6, final: 4.56 },
  clutchTorque: 1100,

  massHeight: 0.78,
  inertia: { pitch: 4300, yaw: 4700, roll: 1150 },
  tires: {
    front: { grip: 1.02, ratedLoad: 5600, loadLoss: 0.08, peakAlong: 0.15, peakAcross: 0.19, slide: 0.88, stretchAlong: 0.3, stretchAcross: 0.7 },
    rear: { grip: 1.04, ratedLoad: 5600, loadLoss: 0.08, peakAlong: 0.15, peakAcross: 0.18, slide: 0.88, stretchAlong: 0.3, stretchAcross: 0.7 },
    loose: 1,
    wet: 0.76,
  },
  wheelInertia: { front: 4, rear: 4 },
  suspension: {
    front: { spring: 46_000, bump: 4200, rebound: 6400, antiRoll: 9000, up: 0.19, down: 0.19 },
    rear: { spring: 42_000, bump: 4000, rebound: 6000, antiRoll: 6000, up: 0.21, down: 0.2 },
  },
  brakes: { front: 4300, rear: 2300, hand: 3800 },
  frontDrive: 0.4,
  differential: { preload: 150, lock: 0.35 },
  center: { preload: 200, lock: 0.3 },
  size: { halfLength: 2.56, halfWidth: 1.03, height: 1.98 },

  dragArea: 1.45,
  liftArea: 0,
  liftFront: 0.5,
  rollingResistance: 0.018,

  steeringRatio: 16,
  steeringLock: 1.45 * 2 * Math.PI,
};
