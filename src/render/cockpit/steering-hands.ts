/** One hand, as the picture needs it. */
export interface HandPlace {
  /** Where on the wheel's circle it is, in radians counterclockwise from three o'clock, whichever way the wheel is turned. */
  angle: number;
  /** 0 holding on, 1 fully off the rim. */
  lift: number;
  /** 0 at the wheel, 1 on the gear knob. */
  away: number;
}

const DEGREE = Math.PI / 180;
/** How far around a hand follows the wheel before it takes a new grip, and where it takes it. Measured on its own side. */
const LOWEST = -72 * DEGREE;
const HIGHEST = 84 * DEGREE;
const FRESH_LOW = -38 * DEGREE;
const FRESH_HIGH = 56 * DEGREE;
/** Past this the rim slides through the fingers instead. */
const SLIP = 26 * DEGREE;

const SLOWEST_MOVE = 0.3;
const FASTEST_MOVE = 0.12;
const REACH_TIME = 0.17;
const RETURN_TIME = 0.34;
/** The wheel must be this straight for this long before the hands go back to their usual places. */
const STRAIGHT = 14 * DEGREE;
const SETTLED = 0.35;

class Hand {
  /** On this hand's own side: 0 is level with the hub, up is positive. */
  angle: number;
  lift = 0;
  away = 0;
  private move: { from: number; to: number; time: number; length: number } | null = null;

  constructor(private readonly home: number) {
    this.angle = home;
  }

  get busy(): boolean {
    return this.move !== null || this.away > 0;
  }

  get holding(): boolean {
    return !this.busy;
  }

  regrip(to: number, length: number): void {
    this.move = { from: this.angle, to, time: 0, length };
  }

  /** Follows the wheel by `turned`, and finishes whatever move it is making. */
  step(dt: number, turned: number, reach: boolean): void {
    if (reach || this.away > 0) {
      this.move = null;
      this.away = reach ? Math.min(1, this.away + dt / REACH_TIME) : Math.max(0, this.away - dt / RETURN_TIME);
      // It comes back to its usual place wherever the wheel has gone meanwhile.
      this.angle = this.home;
      this.lift = this.away === 0 ? 0 : 1;
      return;
    }
    if (this.move) {
      const move = this.move;
      move.time += dt;
      const t = Math.min(move.time / move.length, 1);
      this.angle = move.from + (move.to - move.from) * t * t * (3 - 2 * t);
      this.lift = t >= 1 ? 0 : Math.sin(Math.PI * t) ** 0.7;
      if (t >= 1) this.move = null;
      return;
    }
    this.angle = Math.min(Math.max(this.angle + turned, LOWEST - SLIP), HIGHEST + SLIP);
  }

  /** The new place it wants on the rim, or null if it is comfortable. */
  wants(): number | null {
    if (this.angle > HIGHEST) return FRESH_LOW;
    if (this.angle < LOWEST) return FRESH_HIGH;
    return null;
  }

  isAwayFromHome(): boolean {
    return Math.abs(this.angle - this.home) > 5 * DEGREE;
  }
}

/** Two hands that turn a wheel the way people do: they follow it as far as is comfortable, then take turns re-gripping. */
export class SteeringHands {
  readonly right: HandPlace = { angle: 0, lift: 0, away: 0 };
  readonly left: HandPlace = { angle: 0, lift: 0, away: 0 };
  private readonly hands: { right: Hand; left: Hand };
  private wheel = 0;
  private straightFor = 0;
  private first = true;

  constructor(private readonly home: number) {
    this.hands = { right: new Hand(home), left: new Hand(home) };
    this.publish();
  }

  /** `wheel` is how far the steering wheel is turned, left positive. `reach` sends the right hand to the gear knob. */
  update(dt: number, wheel: number, reach: boolean): void {
    if (dt <= 0) return;
    const turned = this.first ? 0 : wheel - this.wheel;
    this.first = false;
    this.wheel = wheel;
    const { right, left } = this.hands;
    const speed = Math.abs(turned) / dt;
    const length = Math.min(Math.max(1.5 / Math.max(speed, 1e-3), FASTEST_MOVE), SLOWEST_MOVE);

    // A left turn carries the right hand up and the left hand down.
    const canReach = reach && left.holding;
    right.step(dt, turned, canReach || (reach && right.away > 0));
    left.step(dt, -turned, false);

    for (const [hand, other] of [[right, left], [left, right]] as const) {
      const place = hand.wants();
      if (place !== null && hand.holding && other.holding) hand.regrip(place, length);
    }

    this.straightFor = Math.abs(wheel) < STRAIGHT && speed < 0.8 ? this.straightFor + dt : 0;
    if (this.straightFor > SETTLED) {
      for (const [hand, sign] of [[right, 1], [left, -1]] as const) {
        const { holding } = hand;
        const comfortable = Math.abs(hand.angle - (this.home + sign * wheel)) < 5 * DEGREE;
        if (holding && !comfortable && right.holding && left.holding) hand.regrip(this.home + sign * wheel, SLOWEST_MOVE);
      }
    }
    this.publish();
  }

  private publish(): void {
    const { right, left } = this.hands;
    Object.assign(this.right, { angle: right.angle, lift: right.lift, away: right.away });
    Object.assign(this.left, { angle: Math.PI - left.angle, lift: left.lift, away: 0 });
  }
}
