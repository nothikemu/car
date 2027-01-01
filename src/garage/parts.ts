import type { AxleSpec, CarSpec } from '../sim/car-spec';

export type Slot = 'engine' | 'exhaust' | 'tires' | 'suspension' | 'weight' | 'gearbox' | 'floor';
export const SLOTS: readonly Slot[] = ['engine', 'exhaust', 'tires', 'suspension', 'weight', 'gearbox', 'floor'];

/** One thing to bolt on. */
export interface Part {
  name: string;
  /** What it does, in a few words. */
  about: string;
  /** Share of the car's own price. */
  cost: number;
  fit(car: CarSpec): CarSpec;
}

const torque = (car: CarSpec, by: (rpm: number) => number): CarSpec['engine']['torque'] => car.engine.torque.map(([rpm, newtonMeters]) => [rpm, newtonMeters * by(rpm)]);

/** More air and harder parts: more torque everywhere, and a little more room before the red line. */
const engine = (more: number, revs: number, boost: number) => (car: CarSpec): CarSpec => ({
  ...car,
  clutchTorque: car.clutchTorque * (1 + more),
  engine: {
    ...car.engine,
    redlineRpm: car.engine.redlineRpm + revs,
    torque: torque(car, () => 1 + more),
    boostTarget: car.engine.boostTarget * (1 + boost),
    inertia: car.engine.inertia * (1 - more * 0.6),
  },
});

/** Wider pipes let the engine breathe at high revs, weigh less, and say so. */
const exhaust = (more: number, kilograms: number, open: number) => (car: CarSpec): CarSpec => {
  const { voice, redlineRpm } = car.engine;
  return {
    ...car,
    massKg: car.massKg - kilograms,
    engine: {
      ...car.engine,
      torque: torque(car, (rpm) => 1 + more * Math.min(rpm / redlineRpm, 1)),
      voice: {
        ...voice,
        loud: (voice.loud ?? 1) * (1 + open * 0.75),
        edge: Math.min(voice.edge + open * 0.25, 1),
        pops: Math.min(voice.pops + open * 0.4, 1.4),
        pipe: voice.pipe.map((section) => ({ ...section, wide: section.wide * (1 + open * 0.12), soft: (section.soft ?? 0) * (1 - open * 0.75) })),
      },
    },
  };
};

const tires = (grip: number, { loose = 0, stiff = 1, wet = 0 }: { loose?: number; stiff?: number; wet?: number } = {}) => (car: CarSpec): CarSpec => {
  const better = (tire: CarSpec['tires']['front']) => ({ ...tire, grip: tire.grip * grip, peakAlong: tire.peakAlong / stiff, peakAcross: tire.peakAcross / stiff });
  return { ...car, tires: { front: better(car.tires.front), rear: better(car.tires.rear), loose: Math.min(car.tires.loose + loose, 1), wet: car.tires.wet + wet } };
};

const suspension = (stiff: number, lower: number) => (car: CarSpec): CarSpec => {
  const axle = (a: AxleSpec): AxleSpec => ({ ...a, spring: a.spring * stiff, bump: a.bump * Math.sqrt(stiff) * 1.08, rebound: a.rebound * Math.sqrt(stiff) * 1.08, antiRoll: a.antiRoll * stiff, up: a.up - lower * 0.35 });
  return { ...car, massHeight: car.massHeight - lower, suspension: { front: axle(car.suspension.front), rear: axle(car.suspension.rear) } };
};

const weight = (share: number) => (car: CarSpec): CarSpec => {
  const left = 1 - share;
  return { ...car, massKg: car.massKg * left, inertia: { pitch: car.inertia.pitch * left, yaw: car.inertia.yaw * left, roll: car.inertia.roll * left } };
};

const gearbox = (swift: number) => (car: CarSpec): CarSpec => ({ ...car, gearbox: { ...car.gearbox, swift: (car.gearbox.swift ?? 1) * swift } });

/** A closed floor and a diffuser press the car down, and cost a little speed. */
const floor = (down: number, drag: number) => (car: CarSpec): CarSpec => ({ ...car, liftArea: car.liftArea + down, liftFront: (car.liftArea * car.liftFront + down * 0.44) / (car.liftArea + down), dragArea: car.dragArea + drag });

const STOCK: Part = { name: 'Stock', about: 'As it left the factory.', cost: 0, fit: (car) => car };

/** What fits in each place, from stock to the best. Gravel tires are another kind rather than a better one. */
export const PARTS: Record<Slot, { name: string; parts: readonly Part[] }> = {
  engine: {
    name: 'Engine',
    parts: [
      STOCK,
      { name: 'Street tune', about: '8% more torque', cost: 0.07, fit: engine(0.08, 0, 0.08) },
      { name: 'Forged internals', about: '18% more torque, 150 rpm more', cost: 0.16, fit: engine(0.18, 150, 0.16) },
      { name: 'Race engine', about: '30% more torque, 300 rpm more', cost: 0.32, fit: engine(0.3, 300, 0.26) },
    ],
  },
  exhaust: {
    name: 'Exhaust',
    parts: [
      STOCK,
      { name: 'Cat-back', about: '3% more power up high, louder', cost: 0.03, fit: exhaust(0.03, 7, 0.3) },
      { name: 'Headers', about: '6% more power up high, much louder', cost: 0.06, fit: exhaust(0.06, 13, 0.65) },
      { name: 'Straight pipes', about: '9% more power up high, no manners', cost: 0.1, fit: exhaust(0.09, 20, 1) },
    ],
  },
  tires: {
    name: 'Tires',
    parts: [
      STOCK,
      { name: 'Sport', about: '5% more grip on roads', cost: 0.04, fit: tires(1.05, { stiff: 1.03, wet: 0.02 }) },
      { name: 'Semi-slick', about: '10% more grip, poor on gravel and in rain', cost: 0.08, fit: tires(1.1, { loose: -0.2, stiff: 1.06, wet: -0.12 }) },
      { name: 'Slick', about: '15% more grip, hopeless on gravel and in rain', cost: 0.14, fit: tires(1.15, { loose: -0.45, stiff: 1.1, wet: -0.26 }) },
      { name: 'Gravel', about: 'Bite on dirt and grass, give up 5% on roads', cost: 0.06, fit: tires(0.95, { loose: 0.8, stiff: 0.94, wet: 0.03 }) },
    ],
  },
  suspension: {
    name: 'Suspension',
    parts: [
      STOCK,
      { name: 'Sport springs', about: 'Stiffer and 15 mm lower', cost: 0.04, fit: suspension(1.15, 0.015) },
      { name: 'Coilovers', about: 'Much stiffer, 25 mm lower', cost: 0.08, fit: suspension(1.32, 0.025) },
      { name: 'Race dampers', about: 'Hard, 35 mm lower, no mercy for bumps', cost: 0.15, fit: suspension(1.55, 0.035) },
    ],
  },
  weight: {
    name: 'Weight',
    parts: [
      STOCK,
      { name: 'Less trim', about: '4% lighter', cost: 0.04, fit: weight(0.04) },
      { name: 'Carbon panels', about: '8% lighter', cost: 0.11, fit: weight(0.08) },
      { name: 'Stripped', about: '13% lighter', cost: 0.22, fit: weight(0.13) },
    ],
  },
  gearbox: {
    name: 'Gearbox',
    parts: [
      STOCK,
      { name: 'Short shifter', about: 'Shifts a fifth quicker', cost: 0.03, fit: gearbox(0.8) },
      { name: 'Close-fit clutch', about: 'Shifts a third quicker', cost: 0.07, fit: gearbox(0.64) },
      { name: 'Dog box', about: 'Shifts in half the time', cost: 0.13, fit: gearbox(0.5) },
    ],
  },
  floor: {
    name: 'Floor',
    parts: [
      STOCK,
      { name: 'Front lip', about: 'A little downforce', cost: 0.03, fit: floor(0.2, 0.01) },
      { name: 'Flat floor', about: 'More downforce for little drag', cost: 0.08, fit: floor(0.48, 0.03) },
      { name: 'Full diffuser', about: 'Pressed onto the road at speed', cost: 0.16, fit: floor(0.85, 0.06) },
    ],
  },
};

/** Which part sits in each place, by its number in PARTS. */
export type Fitted = Record<Slot, number>;
export const stock = (): Fitted => ({ engine: 0, exhaust: 0, tires: 0, suspension: 0, weight: 0, gearbox: 0, floor: 0 });

/** What a part costs for a car of a certain price, in credits. */
export function priceOf(slot: Slot, part: number, carPrice: number): number {
  const { cost } = PARTS[slot].parts[part]!;
  // Parts for cheap cars are not that cheap, and those for dear ones not that dear.
  return Math.round((cost * (carPrice * 0.45 + 16_000)) / 100) * 100;
}
