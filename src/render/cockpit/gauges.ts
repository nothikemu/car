import { MPH } from '../../core/math';
import type { CarSpec } from '../../sim/car-spec';

/** Where each needle points for a reading, shared by the painted faces and the needles that move over them. */
export interface Scale {
  /** Readings at the two ends. */
  from: number;
  to: number;
  /** Angles there, in degrees clockwise from straight up. */
  start: number;
  end: number;
}

export type GaugeName = 'speed' | 'tach' | 'boost' | 'fuel' | 'oil' | 'pressure' | 'water';

export type Scales = Record<GaugeName, Scale>;

/** In the units printed on the face: mph, rpm, psi and degrees Fahrenheit. Those of the first car. */
export const SCALES: Scales = {
  speed: { from: 0, to: 220, start: -132, end: 132 },
  tach: { from: 0, to: 9000, start: -132, end: 132 },
  boost: { from: -15, to: 25, start: -84, end: 84 },
  fuel: { from: 0, to: 1, start: -52, end: 52 },
  oil: { from: 100, to: 320, start: -118, end: 118 },
  pressure: { from: 0, to: 120, start: -118, end: 118 },
  water: { from: 100, to: 280, start: -118, end: 118 },
};

/** What the dials of a car have to show. */
export interface Dials {
  scales: Scales;
  redline: number;
  /** Without a turbo the third dial shows how hard the engine sucks. */
  turbo: boolean;
}

/** Works out scales that fit a car: round numbers, with the needle well up the dial at full speed. */
export function dialsFor({ engine, gearbox, rollingRadius }: CarSpec): Dials {
  const fastest = ((engine.redlineRpm * Math.PI) / 30 / (gearbox.ratios.at(-1)! * gearbox.final)) * rollingRadius;
  const speed = Math.min(Math.max(Math.ceil((fastest / MPH) * 1.02 / 20) * 20, 140), 240);
  const revs = Math.ceil((engine.redlineRpm + 900) / 1000) * 1000;
  const turbo = engine.boostTarget > 0;
  const most = Math.max(Math.ceil((engine.boostTarget * 14.504 * 1.25) / 5) * 5, 15);
  return {
    scales: { ...SCALES, speed: { ...SCALES.speed, to: speed }, tach: { ...SCALES.tach, to: revs }, boost: turbo ? { ...SCALES.boost, to: most } : { ...SCALES.boost, from: -15, to: 0 } },
    redline: engine.redlineRpm,
    turbo,
  };
}

/** Degrees clockwise from straight up. Needles stop at a pin just past each end of the scale. */
export function angleOf({ from, to, start, end }: Scale, reading: number, slack = 2.5): number {
  const angle = start + ((reading - from) / (to - from)) * (end - start);
  return Math.min(Math.max(angle, start - slack), end + slack);
}
