import { clamp } from '../core/math';
import type { CarSpec } from '../sim/car-spec';

const G = 9.80665;
const AIR = 1.2;

/** What a brave driver can ask of a car. Everything per kilogram, so that weight is already in it. */
export interface Ability {
  /** Cornering and braking as multiples of its weight, on good asphalt. */
  cornering: number;
  braking: number;
  /** Extra grip from the air pressing the car down, per (m/s)². */
  downforce: number;
  /** Power that arrives at the road in W/kg, the most it pulls in m/s², and what the wind takes per (m/s)². */
  power: number;
  pull: number;
  wind: number;
  /** In m/s. */
  top: number;
  /** How much better than on road tires it copes with loose ground, up to 1. Below 0 for tires that are worse at it. */
  loose: number;
  /** Share of its grip that it keeps on a soaked road. */
  wet: number;
}

/** Shares of what the numbers promise that a driver gets out of a car on a real road. Measured with the first car. */
const CORNERS = 0.832;
const BRAKES = 0.722;
const DRIVES = 0.875;
const PULLS = 0.985;

/** Works out from a car's data what it can do. */
export function abilityOf(car: CarSpec): Ability {
  const { massKg, frontWeight, tires, engine, frontDrive, wheelbase, massHeight, dragArea, liftArea, gearbox, rollingRadius, brakes } = car;
  const grip = frontWeight * tires.front.grip + (1 - frontWeight) * tires.rear.grip;
  const watts = Math.max(...engine.torque.map(([rpm, torque]) => (Math.min(rpm, engine.redlineRpm) * torque * Math.PI) / 30));
  // Pulling away moves weight to the back, which helps some and hurts others.
  const shift = (0.6 * massHeight) / wheelbase;
  const onFront = (frontWeight - shift) * tires.front.grip;
  const onRear = (1 - frontWeight + shift) * tires.rear.grip;
  const held = frontDrive === 0 ? onRear : frontDrive === 1 ? onFront : onFront + onRear;
  const geared = ((engine.redlineRpm * Math.PI) / 30 / (gearbox.ratios.at(-1)! * gearbox.final)) * rollingRadius;
  const windy = Math.cbrt((watts * 0.84) / (0.5 * AIR * dragArea));
  return {
    cornering: grip * CORNERS,
    braking: Math.min(grip * BRAKES, ((brakes.front + brakes.rear) * 2) / (rollingRadius * massKg * G)),
    downforce: (0.5 * AIR * liftArea) / massKg,
    power: (watts / massKg) * DRIVES,
    pull: Math.min(held * PULLS, 1.05) * G,
    wind: (0.5 * AIR * dragArea) / massKg,
    top: Math.min(geared, windy) * 0.99,
    loose: clamp(tires.loose, -1, 1),
    wet: tires.wet,
  };
}
