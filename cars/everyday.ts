import type { CarSpec, VoiceSpec } from '../src/sim/car-spec';
import { coupe } from './coupe';

/** What tells everyday vehicles apart for the physics. Sizes must match models/fleet.py. */
interface Frame {
  massKg: number;
  wheelbase: number;
  track: number;
  radius: number;
  /** Half the length, half the width and the height, in meters. */
  size: [number, number, number];
  massHeight: number;
}

const FRAMES = {
  hatch: { massKg: 1150, wheelbase: 2.52, track: 1.5, radius: 0.312, size: [1.98, 0.87, 1.47], massHeight: 0.54 },
  sedan: { massKg: 1550, wheelbase: 2.82, track: 1.58, radius: 0.328, size: [2.36, 0.91, 1.45], massHeight: 0.54 },
  suv: { massKg: 1850, wheelbase: 2.72, track: 1.62, radius: 0.362, size: [2.28, 0.945, 1.7], massHeight: 0.68 },
  van: { massKg: 2300, wheelbase: 3.3, track: 1.72, radius: 0.345, size: [2.8, 1.01, 2.42], massHeight: 0.86 },
  pickup: { massKg: 2150, wheelbase: 3.36, track: 1.68, radius: 0.388, size: [2.72, 0.98, 1.86], massHeight: 0.74 },
  truck: { massKg: 6500, wheelbase: 4.2, track: 1.86, radius: 0.42, size: [3.72, 1.2, 3.35], massHeight: 1.15 },
} as const satisfies Record<string, Frame>;

export type EverydayModel = keyof typeof FRAMES;
export const EVERYDAY = Object.keys(FRAMES) as EverydayModel[];

/** A small four-cylinder that nobody should notice, and the diesel of a delivery truck, which everybody does. */
const FOUR: VoiceSpec = {
  fires: [[0, 180, 360, 540]],
  uneven: 0.08,
  pipe: [{ long: 1.2, wide: 0.045 }, { long: 0.4, wide: 0.13, soft: 0.4 }, { long: 1, wide: 0.045 }, { long: 0.5, wide: 0.15, soft: 0.35 }, { long: 0.3, wide: 0.045 }],
  edge: 0.1, pops: 0, intake: 0.35, valves: 0.8, gears: 0.5, whistle: 0, vent: 0,
};
const DIESEL: VoiceSpec = { ...FOUR, fires: [[0, 120, 240, 360, 480, 600]], uneven: 0.2, edge: 0.35, valves: 4, intake: 0.7, whistle: 0.5 };
export const everydayVoice = (model: EverydayModel): VoiceSpec => (model === 'truck' || model === 'van' ? DIESEL : FOUR);

/** Swings of the body on its springs per second. Softer than a sports car. */
const SWINGS = 1.45;

/** Body, springs and tires of an everyday vehicle, for when it stops being traffic and starts being an accident. */
export function everyday(model: EverydayModel): CarSpec {
  const { massKg, wheelbase, track, radius, size, massHeight }: Frame = FRAMES[model];
  const corner = massKg / 4;
  const spring = corner * (2 * Math.PI * SWINGS) ** 2;
  const damping = 2 * Math.sqrt(spring * corner);
  const axle = { spring, bump: damping * 0.24, rebound: damping * 0.42, antiRoll: spring * 0.25, up: 0.09, down: 0.11 };
  const [halfLength, halfWidth, height] = size;
  const [l, w, h] = [2 * halfLength, 2 * halfWidth, height];
  const load = (corner * 9.81) / 4000;
  const tire = { ...coupe.tires.front, grip: 0.98, ratedLoad: 4000 * Math.max(load, 1), peakAcross: 0.17 };
  return {
    ...coupe,
    id: model,
    engine: { ...coupe.engine, voice: everydayVoice(model) },
    massKg,
    frontWeight: 0.54,
    wheelbase,
    trackFront: track,
    trackRear: track,
    tireRadiusFront: radius,
    tireRadiusRear: radius,
    rollingRadius: radius,
    massHeight,
    inertia: { pitch: (massKg * (l * l + h * h)) / 13, yaw: (massKg * (l * l + w * w)) / 12.5, roll: (massKg * (w * w + h * h)) / 11 },
    tires: { front: tire, rear: tire, loose: 0.2, wet: 0.77 },
    suspension: { front: axle, rear: axle },
    size: { halfLength, halfWidth, height },
    dragArea: 0.3 * w * h,
    liftArea: 0,
  };
}
