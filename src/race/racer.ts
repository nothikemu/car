import { clamp, headingOf, lerp, moveToward, smoothstep, wrapAngle } from '../core/math';
import type { Pilot, RoadCar } from '../core/road-car';
import type { DriverInputs } from '../sim/driver-inputs';
import { STEP } from '../world/island/road';
import type { RacingLine } from './racing-line';
import type { Runner } from './runner';

/** Air that two cars need between them to be side by side, and one behind the other, in meters. */
const ABREAST = 0.45;
const NOSE_TO_TAIL = 0.21;
/** Narrower than this on top of both cars' width, nobody goes through a gap, in meters. */
const SQUEEZE = 0.3;
/** Room kept to a car beside, and how far ahead its drift is thought of, in seconds. */
const BERTH = 0.55;
const DRIFT = 0.4;
/** How hard a racer plans to brake for a slower car, as a share of what the car can do. */
const STOPPING = 0.73;
/** A change of lanes: how fast at most, in m/s, how gently it begins and ends, in m/s², and how eagerly, in 1/s. */
const MOVE_OVER = { fastest: 2.8, push: 5, eager: 2.6 };
/** Sideways push toward the path of a car that is not on it, in m/s²: at walking pace in a junction, and at speed. */
const CORRECT = { slow: 9, fast: 4.2 };
/** What is left between the bumpers when following: meters, and seconds of the way. */
const FOLLOW = { least: 1.4, seconds: 0.11 };
/** Room between a car's middle and the edge of the pavement. */
const EDGE = 1.2;
/** Angle between a front tire and where it travels for each m/s² of cornering, in radians, on asphalt. Loose ground needs more. */
const SLIP = 0.0078;
/** How firmly a turn of the car that nobody asked for is steered against, in seconds, and how far ahead the eyes are: on asphalt and on gravel. */
const CALM = { firm: 0.07, loose: 0.2 };
const EYES = { firm: { seconds: 0.42, least: 6, most: 34 }, loose: { seconds: 0.85, least: 9, most: 36 } };
/** In the rain a car answers later, so the eyes go farther ahead: this power of the grip that is left. Without it they weave. */
const EYES_IN_RAIN = 1.5;
/** On gravel the right foot keeps the rear tires at this share of what they can hold, so that they still steer. */
const FOOTING = 0.62;
/** The most cornering anyone asks for, as a share of what the car can do, and from where on they slow down instead. */
const CORNERING = 1.047;
const ENOUGH = 0.957;
/** The first car's front tires, which the numbers for steering were found with: their grip, and where they grip best. */
const MEASURED = { grip: 1.3, peak: 0.15 };
const G = 9.80665;
/** The largest useful angle between a front tire and where it travels, in radians. Turned farther it only slides. */
const BITE = { firm: 0.135, loose: 0.24 };
/** Angle of a slide, in radians, from which the driver gives less gas, and how fast it gets less. */
const EASE_FROM = 0.13;
const EASE = 3.6;
/** Standing about for this long, in seconds, a car tries to back out, and later is put back on the road. */
const STUCK = 2.2;
const HOPELESS = 7;

/** How someone races. */
export interface Temper {
  /** Share of the best possible speed they manage. */
  pace: number;
  /** Seconds they need to notice that it is go. */
  reaction: number;
  /** How close they dare to come before they pull out, 0 to 1. */
  nerve: number;
}

/** Drives a car in a race: along the racing line, around whoever is slower, and into nobody if it can be helped. */
export class Racer implements Pilot {
  /** Changes the pace a little during the race, to keep a field together. */
  push = 1;
  /** Not to go faster than this, in m/s. */
  limit = Infinity;
  /** Holds the car on the brake, with the engine up, until the start. */
  waiting = true;
  /** Counts how often the car had to be put back on the road. */
  rescues = 0;

  /** Meters right of the racing line that the car keeps to right now, how fast that changes, and the side it passes on. */
  private offset = 0;
  private moving = 0;
  private side: -1 | 0 | 1 = 0;
  private decided = 0;
  private standing = 0;
  private sinceGo = 0;
  /** How far down the right foot was a moment ago, and how sharply the car would have to turn right now, in 1/m. */
  private foot = 0;
  private demand = 0;
  /** What this car can do, in m/s², and how its front tires compare to the ones the numbers above were found with. */
  private readonly able: { corner: number; stop: number; slip: number; bite: number };

  constructor(
    private readonly me: Runner,
    private readonly field: readonly Runner[],
    private readonly line: RacingLine,
    readonly temper: Temper,
  ) {
    const { cornering, braking } = line.ability;
    const { grip, peakAcross } = me.car.vehicle.car.tires.front;
    const bite = peakAcross / MEASURED.peak;
    this.able = { corner: cornering * G, stop: braking * G * STOPPING, slip: (bite * MEASURED.grip) / grip, bite };
  }

  /** From middle to middle, side by side and nose to tail, without any air between them. */
  private sizes(other: Runner): { wide: number; long: number } {
    const [mine, theirs] = [this.me.car.vehicle.car.size, other.car.vehicle.car.size];
    return { wide: mine.halfWidth + theirs.halfWidth, long: mine.halfLength + theirs.halfLength };
  }

  /** Keeps to the column of the grid that the car stands in. */
  lineUp(): void {
    this.offset = this.me.lateral - this.line.lateralAt(this.me.s);
  }

  drive(car: RoadCar, dt: number, out: DriverInputs): void {
    const { me, temper } = this;
    out.handbrake = out.clutch = 0;
    if (this.waiting) {
      this.sinceGo = 0;
      Object.assign(out, { throttle: 0.9, brake: 0, steer: 0 });
      return;
    }
    this.sinceGo += dt;
    // Still asleep: the foot stays on the brake for a moment longer.
    if (this.sinceGo < temper.reaction) {
      out.brake = 1;
      return;
    }

    const { state } = car.vehicle;
    const speed = Math.max(state.speed, 0);
    if (this.getsOut(car, dt, speed, out)) return;

    const traffic = this.lookAround(speed);
    this.decided = Math.max(this.decided - dt, 0);
    const aside = this.changeLanes(dt, speed, traffic);
    this.steer(car, speed, out);

    const { line } = this;
    // What the way back to the path asks of the tires counts as well. If it is too much, only less speed helps.
    const bearable = Math.sqrt((ENOUGH * this.able.corner * this.gripAt(me.s)) / Math.max(Math.abs(this.demand), 1e-4));
    const target = Math.min(line.speedOff(me.s + speed * 0.11, aside) * temper.pace * this.push, bearable, traffic.hold, this.limit);
    const over = speed - target;
    out.throttle = clamp(0.45 - over * 0.55, 0, 1);
    out.brake = clamp((over - 0.35) * 0.32, 0, 1);
    if (out.brake > 0) out.throttle = 0;
    // A tail that hangs out needs grip more than it needs power.
    const slide = Math.abs(Math.atan2(state.sideways, speed + 4));
    out.throttle *= clamp(1 - (slide - EASE_FROM) * EASE, 0.2, 1);
    if (this.isLoose(me.s)) {
      // Wheels that are not driven just roll along.
      const spin = Math.max(...state.wheels.map((wheel) => wheel.slip));
      out.throttle = Math.min(out.throttle, clamp(this.foot + (FOOTING - spin) * 6 * dt, 0.12, 1));
    }
    this.foot = out.throttle;
  }

  /** Room for the car's middle at a distance along the route, left and right of the route's middle. */
  private room(s: number): [number, number] {
    const { route } = this.line;
    const k = Math.round(route.path.wrap(s) / STEP) % route.count;
    return [-(route.left[k]! - EDGE), route.right[k]! - EDGE];
  }

  private isLoose(s: number): boolean {
    return this.line.gripOn(this.pointAt(s), 0) < 0.9;
  }

  private gripAt(s: number): number {
    return this.line.gripOn(this.pointAt(s));
  }

  private pointAt(s: number): number {
    const { route } = this.line;
    return Math.round(route.path.wrap(s) / STEP) % route.count;
  }

  /**
   * Decides how far off the racing line to drive because of the others, between which limits, and how fast behind someone
   * there is no way around.
   */
  private lookAround(speed: number): { offset: number; hold: number; from: number; to: number } {
    const { me, field, line, temper } = this;
    let [offset, hold, from, to] = [0, Infinity, -Infinity, Infinity];
    let nearest = Infinity;
    const [left, right] = this.room(me.s);
    const stop = this.able.stop * line.holdOn(this.pointAt(me.s));
    for (const other of field) {
      if (other === me) continue;
      const gap = me.gapTo(other);
      const theirs = Math.max(other.car.vehicle.state.speed, 0);
      const closing = speed - theirs;
      const { wide, long } = this.sizes(other);
      const [abreast, length, berth] = [wide + ABREAST, long + NOSE_TO_TAIL, wide + BERTH];
      if (gap < -16 || gap > 60 + Math.max(closing, 0) * 4) continue;

      // Beside, or about to be: leave them their room, wherever they are drifting to.
      const near = length + 0.8 + Math.max(gap > 0 ? closing : -closing, 0) * 0.55;
      const between = Math.abs(other.lateral - me.lateral);
      if (Math.abs(gap) < near && (between > abreast - 0.75 || Math.abs(gap) < length)) {
        const soon = other.lateral + other.drift * DRIFT;
        const onRight = other.lateral > me.lateral;
        const room = onRight ? Math.min(other.lateral, soon) - berth : Math.max(other.lateral, soon) + berth;
        if (onRight) to = Math.min(to, room);
        else from = Math.max(from, room);
        // The nose is at their tail, and the gap is hardly wider than the car: wait until there is more of it.
        if (gap > long * 0.8 && between < wide + SQUEEZE) hold = Math.min(hold, theirs);
        // No room left. Whoever is behind gives in.
        if (gap > 0.3 && (onRight ? room < left - 0.15 : room > right + 0.15)) hold = Math.min(hold, theirs - 2);
        continue;
      }
      if (gap < 0) continue;

      // Ahead, and in the way: find a side to pass on, in time.
      const clear = gap - length;
      // Until the nose is clear of their tail, no faster than there is room to stop.
      const passing = this.side !== 0 ? 0.4 : 1;
      if (between < abreast - 0.1) hold = Math.min(hold, behind(theirs, clear - FOLLOW.least - passing * FOLLOW.seconds * speed, stop));
      if (gap > nearest) continue;
      const sees = Math.max(10 + 6 * (1 - temper.nerve), closing * 2.8);
      const planned = line.lateralAt(other.s) + this.offset;
      if (clear > sees || (Math.abs(other.lateral - planned) > abreast && between > abreast)) continue;
      nearest = gap;
      const [theirLeft, theirRight] = this.room(other.s);
      // Pulling out right before a corner ends in the barrier, or in the other's door.
      const soon = line.speedAt(me.s + speed * (1.7 - 0.7 * temper.nerve));
      const straight = soon > speed * 0.86 || this.side !== 0;
      let best = Infinity;
      let chosen: -1 | 0 | 1 = 0;
      for (const side of straight ? ([-1, 1] as const) : []) {
        const spot = other.lateral + side * (berth + 0.1);
        if (spot < theirLeft || spot > theirRight) continue;
        const taken = field.some((third) => third !== me && third !== other && me.gapTo(third) > -7 && other.gapTo(third) < length + 3 && Math.abs(third.lateral - spot) < abreast);
        if (taken) continue;
        // The shorter way, without changing one's mind all the time.
        const cost = Math.abs(spot - me.lateral) + 0.5 * Math.abs(spot - line.lateralAt(other.s)) + (this.side !== 0 && this.side !== side && this.decided > 0 ? 6 : 0);
        if (cost < best) [best, chosen] = [cost, side];
      }
      if (chosen !== 0 && (closing > -0.5 || clear < 7)) {
        if (chosen !== this.side) [this.side, this.decided] = [chosen, 1.6];
        offset = other.lateral + chosen * (berth + 0.1) - line.lateralAt(other.s);
      }
    }
    if (nearest === Infinity && this.decided === 0) this.side = 0;
    return { offset, hold, from, to };
  }

  /** Moves the car's own lane over to where it wants to be, as smoothly as a car can. Returns how far right of the route's middle that is. */
  private changeLanes(dt: number, speed: number, { offset, from, to }: { offset: number; from: number; to: number }): number {
    const { me, line } = this;
    const [left, right] = this.room(me.s);
    const here = line.lateralAt(me.s);
    const free = clamp(here + offset, Math.min(left, right), Math.max(left, right));
    // Between two others it stays in the middle. Beside one it stays on the road.
    const wanted = from > to ? clamp((from + to) / 2, left, right) : clamp(clamp(free, from, to), left - 0.3, right + 0.3);
    // Gently at first: everyone pulls away in the column they stood in.
    // In the middle of a corner the tires have little left for it.
    const used = (line.curvatureAt(me.s) * speed * speed) / (CORNERING * this.able.corner * this.gripAt(me.s));
    const spare = Math.sqrt(clamp(1 - used * used, 0.09, 1));
    const fastest = Math.min(MOVE_OVER.fastest, 0.4 + speed * 0.1) * clamp(this.sinceGo / 4, 0.2, 1) * spare;
    const rate = clamp((wanted - here - this.offset) * MOVE_OVER.eager, -fastest, fastest);
    this.moving = moveToward(this.moving, rate, MOVE_OVER.push * spare * dt);
    this.offset += this.moving * dt;
    return here + this.offset;
  }

  /**
   * Steers for a spot on the wanted path a little way ahead. Starts from where the rear axle is really going rather than
   * from where the nose points, so that a car that slides gets steered into the slide without any special case.
   */
  private steer(car: RoadCar, speed: number, out: DriverInputs): void {
    const { me, line } = this;
    const { path } = line.route;
    const { state, car: spec } = car.vehicle;
    const nose = headingOf(state.orientation);
    const { wheelbase } = spec;
    const rearX = state.position.x + (Math.sin(nose) * wheelbase) / 2;
    const rearZ = state.position.z + (Math.cos(nose) * wheelbase) / 2;
    const travel = Math.atan2(-state.sideways - (state.yawRate * wheelbase) / 2, Math.max(speed, 3));
    const [sin, cos] = [Math.sin(nose + travel), Math.cos(nose + travel)];
    const loose = this.isLoose(me.s);
    const eyes = loose ? EYES.loose : EYES.firm;
    const hold = line.holdOn(this.pointAt(me.s));
    const farther = 1 / hold ** EYES_IN_RAIN;
    const ahead = me.s + clamp(speed * eyes.seconds * farther, eyes.least, eyes.most * farther);
    const [left, right] = this.room(ahead);
    const wanted = clamp(line.lateralAt(ahead) + this.offset, Math.min(left, right) - 0.3, Math.max(left, right) + 0.3);
    // A car that was thrown off its path comes back to it no harder than its tires allow.
    const parallel = me.lateral + line.lateralAt(ahead) - line.lateralAt(me.s);
    const step = 0.5 * lerp(CORRECT.slow, CORRECT.fast, smoothstep(12, 22, speed)) * this.gripAt(me.s) * ((ahead - me.s) / Math.max(speed, 6)) ** 2;
    // At the edge of the pavement there is no such patience.
    const lateral = clamp(parallel + clamp(wanted - parallel, -step, step), Math.min(left, wanted), Math.max(right, wanted));
    const aim = path.offsetAt(ahead, lateral);
    const [dx, dz] = [aim.x - rearX, aim.z - rearZ];
    const toLeft = -dx * cos + dz * sin;
    const grip = this.gripAt(me.s);
    const most = (CORNERING * this.able.corner * grip) / Math.max(speed * speed, 1);
    this.demand = (2 * toLeft) / (dx * dx + dz * dz);
    const curvature = clamp(this.demand, -Math.max(most, 0.02), Math.max(most, 0.02));
    // Rain takes grip, but a tire still has it at the same angles. On loose ground it has to slip more.
    const angle = travel + Math.atan(curvature * wheelbase) + ((SLIP * this.able.slip) / ((grip / hold) ** 1.7 * hold)) * curvature * speed * speed + (loose ? CALM.loose : CALM.firm) * (curvature * speed - state.yawRate);
    const front = Math.atan2(-state.sideways + (state.yawRate * wheelbase) / 2, Math.max(speed, 3));
    const bite = (loose ? BITE.loose : BITE.firm) * this.able.bite;
    out.steer = clamp((-clamp(angle, front - bite, front + bite) * spec.steeringRatio) / spec.steeringLock, -1, 1);
  }

  /** Backs out of a corner, and gives up after a while. Returns whether it is busy with that. */
  private getsOut(car: RoadCar, dt: number, speed: number, out: DriverInputs): boolean {
    const { me, line } = this;
    const p = line.route.path.pointAt(me.s);
    const astray = wrapAngle(headingOf(car.vehicle.state.orientation) - p.heading);
    const lost = me.astray || car.vehicle.chassis.body.up.y < 0.3 || Math.abs(astray) > 1.9;
    if (speed > 2 && !lost) {
      this.standing = 0;
      return false;
    }
    if (this.limit <= 0) return false;
    this.standing += dt;
    if (this.standing > (lost ? STUCK : HOPELESS) && this.rescue()) return true;
    if (this.standing < STUCK || this.standing > STUCK + 2.2) return false;
    // Slowly backward. In reverse the brake pedal is the gas.
    Object.assign(out, { throttle: 0, brake: car.vehicle.state.speed > -3.5 ? 1 : 0.1, steer: clamp(astray * 2, -1, 1) });
    return true;
  }

  /** Puts the car back on the route, already rolling. Returns whether there was room. */
  rescue(): boolean {
    if (!this.me.putBack(this.field, (s) => this.line.lateralAt(s), 9)) return false;
    this.standing = this.offset = this.moving = 0;
    this.rescues++;
    return true;
  }
}

/** The most speed from which a car can still slow down to that of another one, `room` meters ahead. */
function behind(theirs: number, room: number, stopping: number): number {
  return room > 0 ? Math.sqrt(theirs * theirs + 2 * stopping * room) : theirs + room * 0.9;
}
