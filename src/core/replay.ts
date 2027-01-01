import type { Chassis } from '../sim/chassis';
import type { Blow, Touch } from '../sim/damage';
import { SURFACES, type Ground, type SurfaceName } from '../sim/ground';
import type { VehicleState } from '../sim/vehicle-state';
import { blendQuat, lerp, type Quat, type Vec3 } from './math';
import { RoadCar } from './road-car';

/** Seconds between two moments on film. */
const EVERY = 1 / 30;
const GROUNDS = Object.keys(SURFACES) as SurfaceName[];
/** What is kept of a car with real physics, besides its place and its wheels. */
const KEPT = [
  'speed', 'sideways', 'yawRate', 'accelForward', 'accelRight', 'pitch', 'roll', 'steeringWheel', 'brake', 'handbrake', 'accelerator', 'rpm', 'throttle', 'clutch', 'boost', 'turboSpeed', 'torque', 'blowOff', 'clunk', 'hit', 'rub', 'coolant', 'oil', 'oilPressure', 'fuel',
] as const satisfies readonly (keyof VehicleState)[];
const SWITCHES = ['running', 'cranking', 'limiting', 'traction'] as const satisfies readonly (keyof VehicleState)[];
/** Numbers for a place: where, which way, and which way the ground faces. */
const PLACE = 10;
const WHEEL = 8;
/** Numbers for one car with real physics at one moment: place, state, wheels, gear, switches, shift, and how many blows it had taken. */
const CAR = PLACE + KEPT.length + 4 * WHEEL + 8;
/** And for one of the traffic: place, turned wheels, brake lights and signals. */
const PASSER = PLACE + 5;

/** Someone in the traffic. */
export interface Passer {
  readonly position: Vec3;
  readonly orientation: Quat;
  readonly slope: Vec3;
  readonly wheels: readonly { steer: number; spin: number; travel: number }[];
  brake: number;
}

interface Moment {
  time: number;
  cars: Float32Array;
  /** Which of the traffic were there, and what they did. */
  who: number[];
  passers: Float32Array;
}

/** What a recording knows about everyone in it. `L` and `P` are whatever the renderer wants to keep for them. */
export interface Recording<L, P> {
  cars: { spec: RoadCar['vehicle']['car']; look: L; blows: readonly Blow[] }[];
  passers: P[];
  moments: Moment[];
}

function writePlace(out: Float32Array, at: number, { position: p, orientation: q, slope: s }: { position: Vec3; orientation: Quat; slope: Vec3 }): number {
  out.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z], at);
  return at + PLACE;
}

const scratch: [Quat, Quat] = [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: 1 }];
function readPlace(a: Float32Array, b: Float32Array, i: number, j: number, t: number, out: { position: Vec3; orientation: Quat; slope: Vec3 }): void {
  const at = (k: number) => lerp(a[i + k]!, b[j + k]!, t);
  Object.assign(out.position, { x: at(0), y: at(1), z: at(2) });
  const [from, to] = scratch;
  Object.assign(from, { x: a[i + 3]!, y: a[i + 4]!, z: a[i + 5]!, w: a[i + 6]! });
  Object.assign(to, { x: b[j + 3]!, y: b[j + 4]!, z: b[j + 5]!, w: b[j + 6]! });
  blendQuat(out.orientation, from, to, t);
  Object.assign(out.slope, { x: at(7), y: at(8), z: at(9) });
}

/** Someone who films something else along with the cars, by the same clock. */
export interface Companion {
  start(): void;
  record(time: number): void;
  rewind(time: number): void;
  /** Everything before this moment is off the film. */
  trim(time: number): void;
}

/** Films the last minutes of everyone on the road, thirty times a second. */
export class Recorder<L, P> {
  private moments: Moment[] = [];
  private time = 0;
  private since = Infinity;
  private cars: { car: RoadCar; look: L }[] = [];
  private passers = new Map<object, { index: number; look: P }>();

  /** `look` and `dress` give what the renderer needs to draw a car and someone in the traffic again. */
  constructor(
    private readonly look: (car: RoadCar, index: number) => L,
    private readonly dress: (passer: Passer) => P,
    private readonly companion?: Companion,
  ) {}

  /** Forgets everything, and films these cars from now on. The player's comes first. */
  start(cars: readonly RoadCar[]): void {
    this.cars = cars.map((car, i) => ({ car, look: this.look(car, i) }));
    this.moments = [];
    this.passers = new Map();
    this.time = 0;
    this.since = Infinity;
    this.companion?.start();
  }

  /** Seconds on film. */
  get length(): number {
    return this.moments.length ? this.moments.at(-1)!.time - this.moments[0]!.time : 0;
  }

  /** Call once a frame. Keeps the last `reach` seconds. */
  record(dt: number, traffic: readonly Passer[], reach: number): void {
    this.time += dt;
    this.since += dt;
    if (this.since < EVERY || dt === 0) return;
    this.since = this.since > EVERY * 2 ? 0 : this.since - EVERY;
    const cars = new Float32Array(this.cars.length * CAR);
    this.cars.forEach(({ car }, i) => writeCar(cars, i * CAR, car));
    const passers = new Float32Array(traffic.length * PASSER);
    const who = traffic.map((one, i) => {
      let known = this.passers.get(one);
      if (!known) this.passers.set(one, (known = { index: this.passers.size, look: this.dress(one) }));
      const at = writePlace(passers, i * PASSER, one);
      passers.set([one.wheels[0]!.steer, one.wheels[0]!.spin, one.wheels[2]!.spin, one.brake, 0], at);
      return known.index;
    });
    this.moments.push({ time: this.time, cars, who, passers });
    this.companion?.record(this.time);
    if (this.moments.length < 3 || this.time - this.moments[1]!.time <= reach) return;
    while (this.moments.length > 2 && this.time - this.moments[1]!.time > reach) this.moments.shift();
    this.companion?.trim(this.moments[0]!.time);
  }

  /** What happened in these last seconds never did. */
  rewind(seconds: number): void {
    this.time -= seconds;
    while (this.moments.length && this.moments.at(-1)!.time > this.time) this.moments.pop();
    this.companion?.rewind(this.time);
  }

  /** The film so far. Going on filming does not change it. */
  develop(): Recording<L, P> {
    return {
      cars: this.cars.map(({ car, look }) => ({ spec: car.vehicle.car, look, blows: [...car.vehicle.chassis.crash.damage.blows] })),
      passers: [...this.passers.values()].sort((a, b) => a.index - b.index).map(({ look }) => look),
      moments: [...this.moments],
    };
  }
}

function writeCar(out: Float32Array, from: number, { vehicle, state }: RoadCar): void {
  let at = writePlace(out, from, state);
  for (const key of KEPT) out[at++] = state[key];
  const { chassis } = vehicle;
  chassis.wheels.forEach((wheel, i) => {
    const { steer, spin, travel, load } = state.wheels[i]!;
    const { tire, surface, deep, speed, radius } = wheel;
    const pace = Math.max(Math.abs(state.speed), Math.abs(speed * radius));
    out.set([steer, spin, travel, load, tire.strain, pace * Math.hypot(tire.along, tire.across), GROUNDS.indexOf(surface.name as SurfaceName), deep], at);
    at += WHEEL;
  });
  const { shift, gear } = state;
  out.set([gear, SWITCHES.reduce((sum, key, i) => sum + (state[key] ? 1 << i : 0), 0), shift.active ? 1 : 0, shift.from, shift.to, shift.progress, shift.lever, chassis.crash.damage.count], at);
}

/** One of the traffic, as it is played back. */
export interface Ghost<P> extends Passer {
  readonly look: P;
  readonly velocity: Vec3;
  heading: number;
  here: boolean;
}

/** Plays a recording back: the same cars, moved by what was written down instead of by physics. */
export class Replay<L, P> {
  readonly length: number;
  /** Seconds from the beginning. */
  time = 0;
  /** Everyone with real physics, the player first. */
  readonly cars: RoadCar[];
  /** Everyone who was ever in the traffic. Look at `here` for who is on the road now. */
  readonly passers: Ghost<P>[];
  private readonly start: number;

  constructor(
    readonly recording: Recording<L, P>,
    ground: Ground,
  ) {
    const { cars, passers, moments } = recording;
    this.start = moments[0]?.time ?? 0;
    this.length = Math.max((moments.at(-1)?.time ?? 0) - this.start, 0);
    this.cars = cars.map(({ spec, blows }) => {
      const car = new RoadCar(spec, ground);
      car.vehicle.chassis.crash.damage.blows.push(...blows);
      return car;
    });
    this.passers = passers.map((look) => ({
      look, here: false, heading: 0, brake: 0,
      position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, slope: { x: 0, y: 1, z: 0 }, velocity: { x: 0, y: 0, z: 0 },
      wheels: [0, 0, 0, 0].map(() => ({ steer: 0, spin: 0, travel: 0 })),
    }));
    this.seek(0);
  }

  get me(): RoadCar {
    return this.cars[0]!;
  }

  /** The moment it shows, by the clock of whoever filmed it. */
  get clock(): number {
    return this.start + this.time;
  }

  /** The two moments around a time, and how far it is from the first to the second. */
  private around(time: number): [Moment, Moment, number] {
    const { moments } = this.recording;
    const at = this.start + time;
    let [low, high] = [0, moments.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (moments[middle]!.time <= at) low = middle;
      else high = middle;
    }
    const [a, b] = [moments[low]!, moments[high]!];
    return [a, b, b.time > a.time ? Math.min(Math.max((at - a.time) / (b.time - a.time), 0), 1) : 0];
  }

  /** Where the player's car was at some time. For cameras that plan ahead. */
  placeAt(time: number, out: Vec3): Vec3 {
    const [a, b, t] = this.around(time);
    out.x = lerp(a.cars[0]!, b.cars[0]!, t);
    out.y = lerp(a.cars[1]!, b.cars[1]!, t);
    out.z = lerp(a.cars[2]!, b.cars[2]!, t);
    return out;
  }

  /** Moves everyone to where they were at a time. */
  seek(time: number): void {
    this.time = Math.min(Math.max(time, 0), this.length);
    const [a, b, t] = this.around(this.time);
    const gap = Math.max(b.time - a.time, 1e-3);
    this.cars.forEach((car, i) => readCar(a.cars, b.cars, i * CAR, t, gap, car));
    for (const one of this.passers) one.here = false;
    b.who.forEach((index, j) => {
      const i = a.who.indexOf(index);
      const one = this.passers[index]!;
      if (i < 0) return;
      const [from, to] = [i * PASSER, j * PASSER];
      one.here = true;
      readPlace(a.passers, b.passers, from, to, t, one);
      const [p, q] = [a.passers, b.passers];
      Object.assign(one.velocity, { x: (q[to]! - p[from]!) / gap, y: (q[to + 1]! - p[from + 1]!) / gap, z: (q[to + 2]! - p[from + 2]!) / gap });
      const { x, y, z, w } = one.orientation;
      one.heading = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
      const at = (k: number) => lerp(p[from + PLACE + k]!, q[to + PLACE + k]!, t);
      one.wheels.forEach((wheel, k) => {
        wheel.steer = k < 2 ? at(0) : 0;
        wheel.spin = k < 2 ? at(1) : at(2);
      });
      one.brake = at(3);
    });
  }
}

function readCar(a: Float32Array, b: Float32Array, from: number, t: number, gap: number, car: RoadCar): void {
  const { state, vehicle } = car;
  const { chassis } = vehicle;
  readPlace(a, b, from, from, t, state);
  let k = from + PLACE;
  const at = (i: number) => lerp(a[i]!, b[i]!, t);
  for (const key of KEPT) state[key] = at(k++);
  chassis.wheels.forEach((wheel, i) => {
    const seen = state.wheels[i]!;
    [seen.steer, seen.spin, seen.travel, seen.load, seen.slip] = [at(k), at(k + 1), at(k + 2), at(k + 3), at(k + 4)];
    [wheel.steer, wheel.spin, wheel.travel, wheel.load, wheel.tire.strain] = [seen.steer, seen.spin, seen.travel, seen.load, seen.slip];
    wheel.speed = (b[k + 1]! - a[k + 1]!) / gap;
    wheel.surface = SURFACES[GROUNDS[b[k + 6]!] ?? 'asphalt'];
    wheel.deep = at(k + 7);
    seen.loose = wheel.surface.loose;
    seen.giving = wheel.surface.slip;
    const pace = Math.max(Math.abs(state.speed), Math.abs(wheel.speed * wheel.radius), 0.1);
    [wheel.tire.along, wheel.tire.across] = [at(k + 5) / pace, 0];
    k += WHEEL;
  });
  state.gear = b[k]!;
  SWITCHES.forEach((key, i) => (state[key] = (b[k + 1]! & (1 << i)) > 0));
  Object.assign(state.shift, { active: b[k + 2]! > 0, from: b[k + 3]!, to: b[k + 4]!, progress: at(k + 5), lever: at(k + 6), asked: false });
  const { damage } = chassis.crash;
  const taken = damage.count;
  damage.count = a[k + 7]!;
  pose(chassis, state);
  // What hit it just now throws sparks again.
  if (damage.count > taken && damage.count - taken < 12) for (const blow of damage.blows.slice(taken, damage.count)) damage.touches.push(strike(blow, chassis));
  // Whoever asks the physics gets the same answer.
  const own = vehicle.state;
  const { position, orientation, slope, wheels, shift } = own;
  Object.assign(own, state, { position, orientation, slope, wheels, shift });
  Object.assign(position, state.position);
}

/** The contact that left a blow on a car, as far as its marks tell. */
function strike({ x, y, z, nx, ny, nz, deep }: Blow, { body, middle }: Chassis): Touch {
  const { right, up, back, velocity: v } = body;
  const at = body.point({ x: 0, y: 0, z: 0 }, x, y + middle.y, z + middle.z);
  const turn = (axis: 'x' | 'y' | 'z') => right[axis] * nx + up[axis] * ny + back[axis] * nz;
  return { ...at, nx: turn('x'), ny: turn('y'), nz: turn('z'), into: deep * 45, vx: v.x, vy: 0, vz: v.z, hard: true };
}

/** Brings the chassis to where the car is seen. */
function pose({ body, middle, slope }: Chassis, state: VehicleState): void {
  const { right, up, back, position: o, velocity: v } = body;
  // Turns its axes along.
  body.place(state.position, state.orientation);
  Object.assign(slope, state.slope);
  const { position: p, speed, sideways } = state;
  // From the middle on the ground up to the center of mass.
  o.x = p.x - up.x * middle.y - back.x * middle.z;
  o.y = p.y - up.y * middle.y - back.y * middle.z;
  o.z = p.z - up.z * middle.y - back.z * middle.z;
  v.x = -back.x * speed + right.x * sideways;
  v.y = -back.y * speed;
  v.z = -back.z * speed + right.z * sideways;
}
