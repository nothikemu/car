import type { CarSpec } from '../src/sim/car-spec';

/** Nordvik Kite: a rally car with four doors and plates. A turbo four that thumps, and all four wheels driven. At home on gravel. */
export const kite: CarSpec = {
  id: 'kite',

  massKg: 1470,
  frontWeight: 0.56,

  wheelbase: 2.65,
  trackFront: 1.6,
  trackRear: 1.6,
  // 245/40R18 all around.
  tireRadiusFront: 0.326,
  tireRadiusRear: 0.326,
  tireWidthFront: 0.245,
  tireWidthRear: 0.245,
  rollingRadius: 0.322,

  // 2.5 L turbo flat four, about 400 hp. Its manifold is uneven on purpose, which is why it sounds the way it does.
  engine: {
    idleRpm: 850,
    redlineRpm: 7000,
    torque: [
      [1000, 190],
      [1500, 250],
      [2000, 340],
      [2500, 450],
      [3000, 530],
      [5000, 530],
      [5500, 512],
      [6000, 474],
      [6500, 428],
      [7000, 370],
      [8000, 220],
    ],
    inertia: 0.19,
    boostTarget: 1.5,
    launchRpm: 4200,
    voice: {
      fires: [[0, 180, 360, 540]],
      uneven: 1.05,
      pipe: [
        { long: 0.9, wide: 0.05 },
        { long: 0.08, wide: 0.036 },
        { long: 1.3, wide: 0.076 },
        { long: 0.2, wide: 0.09, soft: 0.25 },
        { long: 1.4, wide: 0.076 },
        { long: 0.4, wide: 0.14, soft: 0.15 },
        { long: 0.2, wide: 0.1 },
      ],
      edge: 0.6,
      pops: 0.9,
      intake: 1.2,
      valves: 1.3,
      gears: 2.6,
      whistle: 1.5,
      vent: 1.8,
    },
  },

  gearbox: { ratios: [3.3, 2.16, 1.58, 1.22, 0.97, 0.79], reverse: 3.1, final: 3.9 },
  clutchTorque: 900,

  massHeight: 0.5,
  inertia: { pitch: 2150, yaw: 2350, roll: 560 },
  tires: {
    front: { grip: 1.28, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.115, peakAcross: 0.145, slide: 0.86, stretchAlong: 0.2, stretchAcross: 0.42 },
    rear: { grip: 1.29, ratedLoad: 4000, loadLoss: 0.08, peakAlong: 0.115, peakAcross: 0.14, slide: 0.86, stretchAlong: 0.2, stretchAcross: 0.42 },
    loose: 0.75,
    wet: 0.77,
  },
  wheelInertia: { front: 1.35, rear: 1.35 },
  // Long travel and firm dampers: made to land.
  suspension: {
    front: { spring: 47_000, bump: 3400, rebound: 5600, antiRoll: 12_000, up: 0.115, down: 0.13 },
    rear: { spring: 43_000, bump: 3200, rebound: 5200, antiRoll: 12_500, up: 0.12, down: 0.13 },
  },
  brakes: { front: 3000, rear: 1500, hand: 3200 },
  frontDrive: 0.42,
  differential: { preload: 80, lock: 0.3 },
  center: { preload: 120, lock: 0.3 },
  size: { halfLength: 2.27, halfWidth: 0.92, height: 1.47 },

  dragArea: 0.84,
  liftArea: 0.34,
  liftFront: 0.36,
  rollingResistance: 0.014,

  steeringRatio: 12.5,
  steeringLock: 1.1 * 2 * Math.PI,
};
