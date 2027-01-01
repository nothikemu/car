import { smoothstep } from '../../core/math';

/** A wiper as the driver sees the windshield: where it turns, in meters from the middle of the lower edge, and what it sweeps. */
export interface Wiper {
  x: number;
  /** Radius at which the blade begins and ends, in meters. */
  inner: number;
  outer: number;
  /** Angle at rest and at the far end, from level in radians. */
  rest: number;
  far: number;
}

export const WIPERS: readonly Wiper[] = [
  { x: -0.44, inner: 0.1, outer: 0.68, rest: 0.085, far: 1.7 },
  { x: 0.13, inner: 0.1, outer: 0.515, rest: 0.085, far: 1.62 },
];
/** They turn on a point this far below the lower edge of the glass. */
export const PIVOT_BELOW = 0.03;

/** How a sensor in the windshield sets them: from how much rain, seconds for there and back, and seconds of rest in between. */
const PROGRAMS = [
  { from: 0.72, stroke: 0.92, rest: 0 },
  { from: 0.4, stroke: 1.3, rest: 0.25 },
  { from: 0.18, stroke: 1.4, rest: 2 },
  { from: 0.02, stroke: 1.5, rest: 4.5 },
] as const;

/** When the wipers move, and where they are. They work by themselves: one key less for the driver. */
export class WiperMotion {
  /** Seconds since the current wipe began, and how long one takes. */
  time = 1e3;
  stroke = 1.3;
  /** Seconds between the start of the wipe before and this one. */
  before = 1e3;

  update(dt: number, rain: number): void {
    this.time += dt;
    const program = PROGRAMS.find(({ from }) => rain >= from);
    if (!program || this.time < this.stroke + program.rest) return;
    this.before = this.time;
    this.stroke = program.stroke;
    this.time = 0;
  }

  /** How far they have turned, 0 at rest and 1 at the far end. */
  get share(): number {
    return this.time >= this.stroke ? 0 : (1 - Math.cos((2 * Math.PI * this.time) / this.stroke)) / 2;
  }

  /** How fast the blades run over the glass, as a share of their most. Positive on the way out. */
  get pace(): number {
    return this.time >= this.stroke ? 0 : Math.sin((2 * Math.PI * this.time) / this.stroke);
  }

  /** Seconds since a blade last passed the spot that far along its way. */
  since(share: number): number {
    const out = (this.stroke * Math.acos(1 - 2 * Math.min(Math.max(share, 0), 1))) / (2 * Math.PI);
    const back = this.stroke - out;
    if (this.time >= back) return this.time - back;
    return this.time >= out ? this.time - out : this.time + this.before - back;
  }
}

/** Speed of water creeping over the glass in m/s: down when the car stands, and up against gravity once it is fast. */
export function creepOf(speed: number): number {
  return -0.02 + 0.02 * smoothstep(6, 16, speed) + 0.16 * smoothstep(14, 50, speed);
}
