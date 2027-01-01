import { MPH } from '../../core/math';
import type { VehicleState } from '../../sim/vehicle-state';
import { SCALES, angleOf, type GaugeName, type Scales } from './gauges';

const STEP = 1 / 480;
const PSI = 14.504;

/** A pointer on a spring: it has weight, so it lags, swings a little past, and settles. Angles are in degrees. */
export class Needle {
  angle: number;
  private speed = 0;
  private late = 0;

  /** `rate` is how fast it would swing freely, in swings per second. `damping` of 1 never overshoots. */
  constructor(
    private readonly rate: number,
    private readonly damping: number,
    private readonly low = -Infinity,
    private readonly high = Infinity,
    start = Math.max(low, -1e9) > -1e8 ? low : 0,
  ) {
    this.angle = start;
  }

  step(dt: number, target: number): number {
    const pull = (this.rate * 2 * Math.PI) ** 2;
    const drag = 2 * this.damping * this.rate * 2 * Math.PI;
    this.late += dt;
    while (this.late >= STEP) {
      this.late -= STEP;
      this.speed += (pull * (target - this.angle) - drag * this.speed) * STEP;
      this.angle += this.speed * STEP;
      if (this.angle < this.low || this.angle > this.high) {
        // It knocks against its pin and bounces back a little.
        this.angle = Math.min(Math.max(this.angle, this.low), this.high);
        this.speed *= -0.25;
      }
    }
    return this.angle;
  }
}

/** Swings per second and damping. The tach is light and quick. Temperature needles crawl. */
const FEEL: Record<GaugeName, [number, number]> = {
  speed: [2.6, 0.75],
  tach: [6.5, 0.62],
  boost: [5, 0.55],
  fuel: [0.35, 1],
  oil: [0.5, 1],
  pressure: [2.2, 0.7],
  water: [0.5, 1],
};

/** Seconds the needles take to sweep up when the ignition comes on. */
const SWEEP = 0.75;

const fahrenheit = (celsius: number) => celsius * 1.8 + 32;

/** All seven needles. */
export class Needles {
  /** What the faces below the needles show. */
  scales: Scales = SCALES;
  /** Degrees clockwise from straight up. */
  readonly angles = Object.fromEntries(Object.entries(SCALES).map(([name, { start }]) => [name, start])) as Record<GaugeName, number>;
  private readonly needles = Object.fromEntries(
    Object.entries(SCALES).map(([name, { start, end }]) => [name, new Needle(...FEEL[name as GaugeName], start - 2.5, end + 2.5)]),
  ) as Record<GaugeName, Needle>;
  private live = false;
  private sweep = 0;
  private time = 0;
  private first = true;

  update(dt: number, state: VehicleState): void {
    const live = state.running || state.cranking;
    // The first look at a running car is not a start.
    if (live && !this.live && !this.first) this.sweep = SWEEP;
    this.live = live;
    this.first = false;
    this.sweep = Math.max(0, this.sweep - dt);
    this.time += dt;

    const readings: Record<GaugeName, number> = {
      speed: Math.abs(state.speed) / MPH,
      tach: state.rpm,
      boost: state.boost * PSI,
      fuel: state.fuel,
      oil: fahrenheit(state.oil),
      pressure: state.oilPressure * PSI,
      water: fahrenheit(state.coolant),
    };
    // The engine shakes the light needles a touch, most at idle.
    const shake = state.running ? 0.22 * Math.max(0.25, 1 - (state.rpm - 700) / 2500) : 0;
    for (const name of Object.keys(SCALES) as GaugeName[]) {
      const scale = this.scales[name];
      let target = live ? angleOf(scale, readings[name]) : scale.start - 2.5;
      if (this.sweep > 0) target = scale.end;
      const tremble = name === 'tach' || name === 'boost' || name === 'pressure' ? shake * Math.sin(this.time * 47 + scale.end) : 0;
      this.angles[name] = this.needles[name].step(dt, target) + tremble;
    }
  }
}
