import { clamp } from '../core/math';
import type { Surface } from './ground';

export interface TireSpec {
  /** Friction on dry asphalt when warm, at the rated load. */
  grip: number;
  /** Load the friction is given for, in newtons, and how much of it is lost each time the load grows by that much. */
  ratedLoad: number;
  loadLoss: number;
  /** Slip at which the tire pulls hardest: along, as a share of its speed, and across, as the tangent of the slip angle. */
  peakAlong: number;
  peakAcross: number;
  /** What is left of the peak force once the tire slides all the way. */
  slide: number;
  /** Meters the tire rolls while it winds up to a new slip, along and across. */
  stretchAlong: number;
  stretchAcross: number;
}

/** The most slip remembered, in multiples of the peak. Beyond it nothing changes any more. */
const MOST_SLIP = 12;
/** Below this speed, in m/s, a standing tire's springiness is damped so that a parked car does not tremble. */
const SLOW = 2.5;
const STANDING_DAMPING = 9000;

/**
 * One tire on the ground. Slip along and across is brought to the same scale and shares one curve: force grows steeply,
 * peaks at a scale of 1, then falls off gently. The harder it works in one direction, the less is left for the other.
 */
export class Tire {
  /** Slip the rubber has wound up to, along (positive when it drives) and across (positive when it pushes right). */
  along = 0;
  across = 0;
  /** Force on the car in newtons, forward and to the right of the way the wheel points. */
  forward = 0;
  right = 0;
  /** How far into its grip the tire is: 1 is the peak, more is sliding. */
  strain = 0;
  /** The most force it could give right now. */
  most = 0;

  private readonly shape: { stiff: number; bend: number };

  constructor(readonly spec: TireSpec) {
    // Chosen so that the curve peaks at exactly 1 and ends up at the sliding share of it.
    const bend = (2 / Math.PI) * (Math.PI - Math.asin(spec.slide));
    this.shape = { bend, stiff: Math.tan(Math.PI / (2 * bend)) };
  }

  reset(): void {
    this.along = this.across = this.forward = this.right = this.strain = 0;
  }

  /**
   * Advances by `dt` seconds. `rolling` is the speed of the tread over the wheel's middle, `ahead` and `sideways` the
   * speed of the wheel over the ground, forward and to the right, all in m/s. `hold` is the share of its grip that water
   * leaves it.
   */
  step(dt: number, load: number, rolling: number, ahead: number, sideways: number, surface: Surface, hold = 1): void {
    const { spec, shape } = this;
    const pace = Math.max(Math.abs(ahead), Math.abs(rolling));
    const [slipAlong, slipAcross] = [rolling - ahead, -sideways];
    this.along = wind(this.along, slipAlong, pace, spec.stretchAlong, dt);
    this.across = wind(this.across, slipAcross, pace, spec.stretchAcross, dt);

    if (load <= 0) {
      this.forward = this.right = this.strain = this.most = 0;
      return;
    }

    const [peakAlong, peakAcross] = [spec.peakAlong * surface.slip, spec.peakAcross * surface.slip];
    let [x, y] = [this.along / peakAlong, this.across / peakAcross];
    let strain = Math.hypot(x, y);
    if (strain > MOST_SLIP) {
      const cut = MOST_SLIP / strain;
      this.along *= cut;
      this.across *= cut;
      [x, y, strain] = [x * cut, y * cut, MOST_SLIP];
    }

    const friction = spec.grip * surface.grip * hold * clamp(1 - (spec.loadLoss * (load - spec.ratedLoad)) / spec.ratedLoad, 0.5, 1.25);
    this.most = friction * load;
    const share = strain < 1e-6 ? shape.stiff * shape.bend : Math.sin(shape.bend * Math.atan(shape.stiff * strain)) / strain;
    this.forward = this.most * share * x;
    this.right = this.most * share * y;
    this.strain = strain;

    if (pace < SLOW) {
      const calm = STANDING_DAMPING * (1 - pace / SLOW);
      this.forward = clamp(this.forward + calm * slipAlong, -this.most, this.most);
      this.right = clamp(this.right + calm * slipAcross, -this.most, this.most);
    }
  }
}

/** Rubber takes up a new slip over a stretch of road, not over time. At a standstill that makes it a spring. */
function wind(now: number, slip: number, pace: number, stretch: number, dt: number): number {
  const fade = Math.exp((-pace * dt) / stretch);
  return pace > 1e-3 ? (slip / pace) * (1 - fade) + now * fade : now + (slip * dt) / stretch;
}
