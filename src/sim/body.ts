import type { CarSpec } from './car-spec';

/**
 * How rough the road is, as the ISO 8608 standard describes it: every wavelength adds height in proportion to its
 * length. This is a good highway, between that standard's classes A and B.
 */
const ROUGHNESS = 22e-6;
const REFERENCE = 0.1;
/** Waves per meter covered, from long swells to the length of a tire's footprint. */
const LONGEST = 0.025;
const SHORTEST = 2.2;
const WAVES = 22;

interface Wave {
  /** Radians per meter. */
  rate: number;
  /** In meters. */
  height: number;
  shift: number;
}

/** A fixed sequence, so the road is the same on every visit. */
function sequence(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

function waves(seed: number, share: number): Wave[] {
  const random = sequence(seed);
  const growth = (SHORTEST / LONGEST) ** (1 / WAVES);
  return Array.from({ length: WAVES }, (_, i) => {
    const from = LONGEST * growth ** i;
    const count = from * (1 + (growth - 1) * random());
    const density = ROUGHNESS * (count / REFERENCE) ** -2;
    return { rate: 2 * Math.PI * count, height: share * Math.sqrt(2 * density * from * (growth - 1)), shift: 2 * Math.PI * random() };
  });
}

const MIDDLE = waves(48271, 1);
/** How much the road tips sideways: the two wheel tracks are never quite level. Per meter of width. */
const TIP = waves(69621, 0.55);

function sum(set: Wave[], distance: number): number {
  let height = 0;
  for (const { rate, height: most, shift } of set) height += most * Math.sin(rate * distance + shift);
  return height;
}

/** Height of the road in meters, a distance along it and to the right of the car's middle. */
export function roadHeight(distance: number, right: number): number {
  return sum(MIDDLE, distance) + right * sum(TIP, distance);
}

/** A weight on a spring and damper that follows a moving target. */
class Spring {
  value = 0;
  private speed = 0;
  private readonly stiffness: number;
  private readonly drag: number;

  constructor(swingsPerSecond: number, damping: number) {
    const rate = 2 * Math.PI * swingsPerSecond;
    this.stiffness = rate * rate;
    this.drag = 2 * damping * rate;
  }

  step(dt: number, target: number): number {
    this.speed += (this.stiffness * (target - this.value) - this.drag * this.speed) * dt;
    this.value += this.speed * dt;
    return this.value;
  }

  rest(value: number): void {
    this.value = value;
    this.speed = 0;
  }
}

const DEGREE = Math.PI / 180;
const G = 9.80665;
/** Lean per g of acceleration. Braking dips the nose more than power lifts it. */
const DIVE = (1.05 * DEGREE) / G;
const SQUAT = (0.74 * DEGREE) / G;
const LEAN = (1.9 * DEGREE) / G;

/** The road is looked at this often, in physics steps. */
const LOOK_EVERY = 4;

/**
 * The body riding on its springs: up and down, nose up or down, and side to side. It takes the car's accelerations as
 * given. Milestone 3 replaces it with a suspension that works them out.
 */
export class Body {
  /** Meters above its usual height. */
  heave = 0;
  /** Radians, nose up. */
  pitch = 0;
  /** Radians, right side up. */
  roll = 0;

  private readonly up = new Spring(1.9, 0.36);
  private readonly nose = new Spring(2.25, 0.42);
  private readonly side = new Spring(2.1, 0.4);
  private readonly half: number;
  /** Height and sideways tip of the road under each axle. */
  private road = { front: 0, rear: 0, frontTip: 0, rearTip: 0 };
  private untilLook = 0;

  constructor(car: CarSpec) {
    this.half = car.wheelbase / 2;
  }

  /** Moves on by `dt` seconds. `distance` is how far along the road the car has come. */
  step(dt: number, distance: number, accelForward: number, accelRight: number): void {
    if (--this.untilLook < 0) {
      this.look(distance);
      this.untilLook = LOOK_EVERY - 1;
    }
    const { heave, pitch, roll } = this.flat();
    this.heave = this.up.step(dt, heave);
    this.pitch = this.nose.step(dt, pitch + accelForward * (accelForward < 0 ? DIVE : SQUAT));
    this.roll = this.side.step(dt, roll + accelRight * LEAN);
  }

  /** Stops all movement, for when the car is put somewhere. */
  settle(distance: number): void {
    this.look(distance);
    const { heave, pitch, roll } = this.flat();
    this.up.rest((this.heave = heave));
    this.nose.rest((this.pitch = pitch));
    this.side.rest((this.roll = roll));
  }

  /** Height of the road under a wheel `right` of the car's middle. */
  roadUnder(front: boolean, right: number): number {
    const { road } = this;
    return front ? road.front + right * road.frontTip : road.rear + right * road.rearTip;
  }

  /** How the body would sit if it followed the road exactly. */
  private flat(): { heave: number; pitch: number; roll: number } {
    const { front, rear, frontTip, rearTip } = this.road;
    return { heave: (front + rear) / 2, pitch: (front - rear) / (2 * this.half), roll: (frontTip + rearTip) / 2 };
  }

  private look(distance: number): void {
    const [front, rear] = [distance + this.half, distance - this.half];
    this.road.front = sum(MIDDLE, front);
    this.road.rear = sum(MIDDLE, rear);
    this.road.frontTip = sum(TIP, front);
    this.road.rearTip = sum(TIP, rear);
  }
}
