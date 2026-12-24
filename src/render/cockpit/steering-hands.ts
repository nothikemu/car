import { lerp, smoothstep } from '../../core/math';

/** One hand, as the picture needs it. */
export interface HandPlace {
  /**
   * Which way it is turned: as if it held the rim at this angle, in radians counterclockwise from three o'clock, whichever
   * way the wheel is turned.
   */
  angle: number;
  /** Where it is on the wheel's face, with the hub at 0, 0 and the rim at a distance of 1. */
  x: number;
  y: number;
  /** 0 on the rim, 1 fully off it. */
  lift: number;
  /** 0 with the fingers closed around the rim, 1 with them open. */
  open: number;
  /** 0 at the wheel, 1 on the gear knob. */
  away: number;
}

const DEGREE = Math.PI / 180;
/**
 * How far around a hand goes along with the wheel before it takes a new grip, and where it takes it. On its own side, and
 * so that two hands never want the same bit of rim.
 */
const LOWEST = -82 * DEGREE;
const HIGHEST = 100 * DEGREE;
const FRESH_LOW = -30 * DEGREE;
const FRESH_HIGH = 47 * DEGREE;
/** Past this the rim slides through the fingers instead. */
const SLIP = 24 * DEGREE;

/** Seconds for a new grip, unhurried and with the wheel spinning, and how many more for each wheel radius of the way. */
const CALM_MOVE = { least: 0.32, each: 0.08 };
const FAST_MOVE = { least: 0.17, each: 0.078 };
/** Turning the wheel this fast, in rad/s, at less than this speed, in m/s, means a big turn: time to change grips early. */
const BIG_TURN = 2.4;
const SLOW_CAR = 11;
/** Running back faster than this, in rad/s, the wheel is left to slide through the fingers, until it has all but stopped. */
const RUNNING_BACK = 2;
const RUN_OUT = 0.12;

const REACH_TIME = 0.17;
const RETURN_TIME = 0.4;
/** Once the wheel has been held still for this long, the hands go back to their usual places on it if they can. */
const SETTLED = 0.4;
const STILL = 0.8;
/** Up to this far the first grip is still comfortable. Beyond, the hands rest near where they started, one a bit higher. */
const EASY = 70 * DEGREE;
const TILT = 14 * DEGREE;
/** A hand this near to where it should rest stays put. */
const NEAR = 9 * DEGREE;
/** How quickly a loose hand drifts to where it rests, and fingers open and close around the rim, in 1/s. */
const DRIFT = 9;
const FINGERS = 14;
/** How much the places for a new grip differ from one time to the next. */
const VARIETY = 8 * DEGREE;
/** Fingers around a rim that slides through them. */
const LOOSE = 0.42;

/** Runs from `from` to `to` in one unit of time, leaving at the speed `leave` and arriving at `arrive`, without a jerk. */
function glide(from: number, to: number, leave: number, arrive: number, t: number): number {
  const way = to - from;
  return from + leave * t + (10 * way - 6 * leave - 4 * arrive) * t ** 3 + (-15 * way + 8 * leave + 7 * arrive) * t ** 4 + (6 * way - 3 * leave - 3 * arrive) * t ** 5;
}

interface Regrip {
  from: number;
  to: number;
  /** Speeds of the rim where the hand lets go and where it lands, in rad/s. */
  leave: number;
  arrive: number;
  time: number;
  length: number;
}

class Hand {
  /** On this hand's own side: 0 is level with the hub, up is positive. */
  angle: number;
  x = 1;
  y = 0;
  lift = 0;
  open = 0;
  away = 0;
  /** The rim runs through the fingers, which stay around it. */
  sliding = false;
  private move: Regrip | null = null;
  private drift = 0;

  constructor(
    private readonly home: number,
    private chance: number,
  ) {
    this.angle = home;
    this.onRim();
  }

  private onRim(): void {
    this.x = Math.cos(this.angle);
    this.y = Math.sin(this.angle);
  }

  /** On the rim and able to turn it. */
  get holding(): boolean {
    return this.move === null && this.away === 0 && !this.sliding;
  }

  /** `rate` is how fast the rim passes on this hand's side, in rad/s, up being positive. */
  regrip(to: number, rate: number): void {
    // Nobody does the same thing twice in quite the same way.
    this.chance = (this.chance * 16807) % 2147483647;
    const vary = this.chance / 2147483647 - 0.5;
    const goal = to + vary * VARIETY;
    const way = 2 * Math.abs(Math.sin((goal - this.angle) / 2));
    const hurry = smoothstep(1, 5, Math.abs(rate));
    const length = lerp(CALM_MOVE.least, FAST_MOVE.least, hurry) + way * lerp(CALM_MOVE.each, FAST_MOVE.each, hurry);
    this.move = { from: this.angle, to: goal, leave: rate, arrive: rate, time: 0, length: length * (1 + vary * 0.12) };
  }

  /** `back` means that the wheel runs back by itself, so there is no point in catching up with it. */
  step(dt: number, rate: number, back: boolean, reach: boolean): void {
    if (reach || this.away > 0) {
      this.move = null;
      this.sliding = false;
      this.away = reach ? Math.min(1, this.away + dt / REACH_TIME) : Math.max(0, this.away - dt / RETURN_TIME);
      // It comes back to its usual place wherever the wheel has gone meanwhile.
      this.angle = this.home;
      this.onRim();
      this.lift = this.open = this.away === 0 ? 0 : 1;
      return;
    }

    if (this.move) {
      const { move } = this;
      const t = Math.min((move.time += dt) / move.length, 1);
      move.arrive += ((back ? 0 : rate) - move.arrive) * (1 - Math.exp(-dt * 25));
      this.angle = glide(move.from, move.to, move.leave * move.length, move.arrive * move.length, t);
      // Straight across the wheel's face, not around the rim: that is how arms move.
      const across = (axis: (angle: number) => number, slope: (angle: number) => number) =>
        glide(axis(move.from), axis(move.to), slope(move.from) * move.leave * move.length, slope(move.to) * move.arrive * move.length, t);
      this.x = across(Math.cos, (angle) => -Math.sin(angle));
      this.y = across(Math.sin, Math.cos);
      // Fingers let go first and close last. The palm leaves after them and is back before them.
      this.open = smoothstep(0, 0.22, t) * smoothstep(1, 0.8, t);
      this.lift = smoothstep(0.1, 0.36, t) * smoothstep(0.95, 0.66, t);
      if (t < 1) return;
      // Back on the rim, and along with it for whatever is left of this step.
      this.angle += move.arrive * (move.time - move.length);
      this.onRim();
      this.move = null;
      this.sliding = back;
      this.drift = move.arrive;
      return;
    }

    const loosen = this.sliding ? LOOSE : 0;
    this.open += (loosen - this.open) * (1 - Math.exp(-FINGERS * dt));
    this.lift = 0;
    if (this.sliding) {
      this.drift += (DRIFT * DRIFT * (this.home - this.angle) - 2 * DRIFT * this.drift) * dt;
      this.angle += this.drift * dt;
      this.onRim();
      return;
    }
    this.drift = rate;
    this.angle = Math.min(Math.max(this.angle + rate * dt, LOWEST - SLIP), HIGHEST + SLIP);
    this.onRim();
  }

  /** The new place it wants on the rim, or null if it is comfortable. */
  wants(rate: number): number | null {
    if (this.angle > HIGHEST && rate >= 0) return FRESH_LOW;
    if (this.angle < LOWEST && rate <= 0) return FRESH_HIGH;
    return null;
  }
}

/**
 * Two hands that turn a wheel the way people do. They go along with it for a good quarter turn. In a tight turn the inner
 * hand then goes to the top and pulls while the outer one pushes, one always holding on. When the wheel runs back, it runs
 * through their fingers.
 */
export class SteeringHands {
  readonly right: HandPlace = { angle: 0, x: 1, y: 0, lift: 0, open: 0, away: 0 };
  readonly left: HandPlace = { angle: 0, x: -1, y: 0, lift: 0, open: 0, away: 0 };
  private readonly hands: { right: Hand; left: Hand };
  private wheel = 0;
  private stillFor = 0;
  private first = true;

  constructor(private readonly home: number) {
    this.hands = { right: new Hand(home, 4711), left: new Hand(home, 815) };
    this.publish();
  }

  /**
   * `wheel` is how far the steering wheel is turned, left positive, and `speed` the car's. `reach` sends the right hand to
   * the gear knob.
   */
  update(dt: number, wheel: number, speed: number, reach: boolean): void {
    if (dt <= 0) return;
    const rate = this.first ? 0 : (wheel - this.wheel) / dt;
    this.first = false;
    this.wheel = wheel;
    const { right, left } = this.hands;
    const pace = Math.abs(rate);

    this.letSlide(wheel, rate);
    // A left turn carries the right hand up and the left hand down.
    const back = wheel * rate < 0 && pace > RUNNING_BACK;
    right.step(dt, rate, back, reach && (left.holding || right.away > 0));
    left.step(dt, -rate, back, false);

    const sides = [
      [right, left, 1],
      [left, right, -1],
    ] as const;
    for (const [hand, other, sign] of sides) {
      const place = hand.wants(sign * rate);
      if (place !== null && hand.holding && other.holding) hand.regrip(place, sign * rate);
    }

    // The start of a big turn: the inner hand, on its way down, goes for the top at once.
    const winding = wheel * rate > 0 && pace > BIG_TURN && Math.abs(speed) < SLOW_CAR;
    const [inner, outer, sign] = rate > 0 ? sides[1] : sides[0];
    if (winding && inner.holding && outer.holding && inner.angle < this.home - 8 * DEGREE && outer.angle < HIGHEST - 45 * DEGREE) {
      inner.regrip(FRESH_HIGH, sign * rate);
    }

    this.stillFor = pace < STILL ? this.stillFor + dt : 0;
    if (this.stillFor > SETTLED) this.settle(wheel);
    this.publish();
  }

  /** Lets go a little while the wheel runs back, unless a hand still has its first grip: that one just goes along. */
  private letSlide(wheel: number, rate: number): void {
    const { right, left } = this.hands;
    const back = wheel * rate < 0 ? Math.abs(rate) : 0;
    for (const [hand, sign] of [[right, 1], [left, -1]] as const) {
      const firstGrip = Math.abs(hand.angle - (this.home + sign * wheel)) < NEAR;
      if (hand.sliding) hand.sliding = back > RUN_OUT;
      else if (hand.holding) hand.sliding = back > RUNNING_BACK && !firstGrip;
    }
  }

  /** Back to the usual places, one hand at a time. */
  private settle(wheel: number): void {
    const { right, left } = this.hands;
    for (const [hand, sign] of [[right, 1], [left, -1]] as const) {
      const usual = this.home + sign * (Math.abs(wheel) < EASY ? wheel : Math.sign(wheel) * TILT);
      if (Math.abs(hand.angle - usual) > NEAR && right.holding && left.holding) hand.regrip(usual, 0);
    }
  }

  private publish(): void {
    const { right, left } = this.hands;
    Object.assign(this.right, { angle: right.angle, x: right.x, y: right.y, lift: right.lift, open: right.open, away: right.away });
    Object.assign(this.left, { angle: Math.PI - left.angle, x: -left.x, y: left.y, lift: left.lift, open: left.open, away: 0 });
  }
}
