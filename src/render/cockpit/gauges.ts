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

/** In the units printed on the face: mph, rpm, psi and degrees Fahrenheit. */
export const SCALES: Record<GaugeName, Scale> = {
  speed: { from: 0, to: 220, start: -132, end: 132 },
  tach: { from: 0, to: 9000, start: -132, end: 132 },
  boost: { from: -15, to: 25, start: -84, end: 84 },
  fuel: { from: 0, to: 1, start: -52, end: 52 },
  oil: { from: 100, to: 320, start: -118, end: 118 },
  pressure: { from: 0, to: 120, start: -118, end: 118 },
  water: { from: 100, to: 280, start: -118, end: 118 },
};

export const REDLINE = 7500;

/** Degrees clockwise from straight up. Needles stop at a pin just past each end of the scale. */
export function angleOf({ from, to, start, end }: Scale, reading: number, slack = 2.5): number {
  const angle = start + ((reading - from) / (to - from)) * (end - start);
  return Math.min(Math.max(angle, start - slack), end + slack);
}
