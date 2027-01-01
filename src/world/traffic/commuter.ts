import { clamp, moveToward, quatFromAngles, type Vec3 } from '../../core/math';
import type { CarSpec } from '../../sim/car-spec';
import type { EverydayModel } from '../../../cars/everyday';
import { createRoadPoint, type Road } from '../island/road';
import { laneFor, USE, type Crossroad, type Network } from './network';

/** Comfortable cornering, pulling away and braking, and braking in an emergency, in m/s². */
const CORNERING = 2.7;
const PULL = 1.7;
const BRAKE = 2.4;
const PANIC = 8;
/** Distance kept at a stand, in meters, and the time kept to the one ahead, in seconds. */
const STAND_OFF = 2.4;
const HEADWAY = 1.35;
/** Speed through a junction. */
const TURNING = 5.4;
/** From this far before a junction drivers think about it. */
const AWARE = 75;
/** Chances to turn off at a branch: to the right, and to the left across the other lane. */
const TURN_RIGHT = 0.24;
const TURN_LEFT = 0.13;
/** After so many seconds at a junction people squeeze in. */
const PATIENCE = 11;

/** Anything on a road that others have to mind. */
export interface Mover {
  road: Road | null;
  s: number;
  /** Meters right of the road's middle. */
  lateral: number;
  /** Speed along the road as it runs, in m/s. */
  along: number;
  halfLength: number;
  halfWidth: number;
}

/** What drivers ask about the others. */
export interface Others {
  movers: readonly Mover[];
}

/** A smooth way through a junction. */
interface Turn {
  x: [number, number, number, number];
  z: [number, number, number, number];
  length: number;
  at: number;
  to: { road: Road; s: number; way: 1 | -1 };
}

/** An everyday driver with an everyday vehicle. Follows lanes by rule, without any physics until something hits it. */
export class Commuter implements Mover {
  road: Road;
  s: number;
  way: 1 | -1;
  lateral: number;
  speed: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** Where it is and which way it faces. The renderer and the collision test read this. */
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly orientation = { x: 0, y: 0, z: 0, w: 1 };
  readonly slope: Vec3 = { x: 0, y: 1, z: 0 };
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  readonly wheels = [0, 0, 0, 0].map(() => ({ steer: 0, spin: 0, travel: 0 }));
  heading = 0;
  brake = 0;
  /** The same for the picture, moved on to the exact moment it is taken. */
  readonly pose = { position: { x: 0, y: 0, z: 0 }, orientation: this.orientation, slope: this.slope, wheels: this.wheels, brake: 0 };
  /** Which way it signals: -1 left, 1 right. */
  signal: -1 | 0 | 1 = 0;

  /** How hard it speeds up, in m/s². */
  accel = 0;
  private turn: Turn | null = null;
  /** The branch it has thought about, and whether it takes it. */
  private considered: Crossroad | null = null;
  private takes = false;
  private exit: 1 | -1 = 1;
  private waited = 0;
  /** Meters it moved over to the edge to let someone by. */
  private aside = 0;
  private readonly fast: boolean;
  private readonly eager: number;
  private readonly point = createRoadPoint();

  constructor(
    private readonly network: Network,
    readonly model: EverydayModel,
    readonly spec: CarSpec,
    private readonly random: () => number,
    start: { road: Road; s: number; way: 1 | -1 },
  ) {
    ({ road: this.road, s: this.s, way: this.way } = start);
    this.halfLength = spec.size.halfLength;
    this.halfWidth = spec.size.halfWidth;
    const slow = model === 'truck' ? 0.8 : model === 'van' ? 0.92 : 1;
    this.eager = slow * (0.9 + 0.2 * random());
    this.fast = model !== 'truck' && random() < 0.4;
    this.lateral = laneFor(this.road, this.way, this.fast);
    this.exit = random() < 0.5 ? 1 : -1;
    this.speed = this.limit() * 0.9;
    this.place(0);
  }

  /** Whether the road under it is dirt. */
  get unpaved(): boolean {
    return this.road.kind === 'dirt';
  }

  get along(): number {
    return this.turn ? 0 : this.speed * this.way;
  }

  /** Moves on by `dt` seconds. */
  drive(dt: number, others: Others): void {
    const wanted = this.limit();
    const free = 1 - (this.speed / Math.max(wanted, 0.5)) ** 4;
    let push = PULL * Math.max(free, -1.6);
    const { gap, closing, oncoming } = this.ahead(others);
    if (gap < 140) {
      const keep = STAND_OFF + Math.max(this.speed * HEADWAY + (this.speed * closing) / (2 * Math.sqrt(PULL * BRAKE)), 0);
      push = Math.min(push, PULL * (Math.min(free, 1) - (keep / Math.max(gap, 0.4)) ** 2));
    }
    this.accel = clamp(push, -PANIC, PULL);
    this.speed = Math.max(this.speed + this.accel * dt, 0);
    if (this.speed < 0.05 && this.accel <= 0) this.speed = 0;
    this.brake = moveToward(this.brake, this.accel < -0.7 ? clamp(-this.accel / 5, 0.3, 1) : this.speed === 0 ? 0.35 : 0, dt * 6);

    // Someone comes along in the wrong lane: over to the edge, as far as the road goes.
    this.aside = moveToward(this.aside, oncoming ? 1.5 : 0, dt * (oncoming ? 2.6 : 0.7));
    this.move(this.speed * dt);
    this.place(dt);
  }

  /** The speed that fits the road here, its bends ahead, and what the driver is about to do. */
  private limit(): number {
    const { road, s, way, point, turn } = this;
    if (turn) return TURNING;
    const { care } = this.network;
    let most = USE[road.kind]!.speed * this.eager * care;
    for (const ahead of [0, 10, 24, 42, 64]) {
      const { curvature } = road.pointAt(s + way * ahead, point);
      const bend = care * Math.sqrt(CORNERING / Math.max(Math.abs(curvature), 1e-5));
      most = Math.min(most, Math.sqrt(bend * bend + 2 * 1.6 * ahead));
    }
    const end = this.toEnd();
    if (end < AWARE) most = Math.min(most, Math.sqrt(TURNING * TURNING + 2 * BRAKE * Math.max(end - this.cutAt(this.network.ends[road.index]![way > 0 ? 1 : 0]), 0)));
    if (this.takes && this.considered) {
      const off = this.toBranch(this.considered) - this.cutBefore(this.considered);
      most = Math.min(most, Math.sqrt(TURNING * TURNING + 2 * BRAKE * Math.max(off, 0)));
    }
    return most;
  }

  private toEnd(): number {
    const { road, s, way } = this;
    return road.record.closed ? Infinity : way > 0 ? road.length - s : s;
  }

  private toBranch(branch: Crossroad): number {
    const ahead = (branch.s - this.s) * this.way;
    return this.road.record.closed ? this.road.wrap(ahead) : ahead;
  }

  /** How far before the end of a road the turn begins. Where a road just goes on there is none. */
  private cutAt(end: Crossroad | null): number {
    return !end || end.side === 0 ? 0 : end.road.pointAt(end.at, this.point).flat + 1.5;
  }

  private cutBefore(branch: Crossroad): number {
    return branch.road.pointAt(branch.at, this.point).half + 5;
  }

  /** Distance to the next one in the way, how fast it comes closer, and whether someone comes head-on. */
  private ahead({ movers }: Others): { gap: number; closing: number; oncoming: boolean } {
    let [gap, closing, oncoming] = [Infinity, 0, false];
    const { road, s, way, halfWidth, halfLength } = this;
    const [on, from, dir] = this.turn ? [this.turn.to.road, this.turn.to.s - this.turn.to.way * (this.turn.length - this.turn.at), this.turn.to.way] : [road, s, way];
    const lane = this.turn ? laneFor(on, dir, this.fast) : this.lateral;
    for (const other of movers) {
      if (other === this || other.road !== on) continue;
      let ahead = (other.s - from) * dir;
      if (on.record.closed) ahead = on.wrap(ahead + on.length / 2) - on.length / 2;
      if (ahead < 0.5 || ahead > 150) continue;
      if (Math.abs(other.lateral - lane) > halfWidth + other.halfWidth + 0.25) continue;
      const room = ahead - halfLength - other.halfLength;
      const theirs = other.along * dir;
      if (theirs < -2 && room < 90) oncoming = true;
      if (room < gap) [gap, closing] = [room, this.speed - theirs];
    }
    const stop = this.waitsFor(movers);
    if (stop < gap) [gap, closing] = [stop, this.speed];
    return { gap: Math.max(gap, 0.1), closing, oncoming };
  }

  /** At the mouth of a road, or before turning left: how far to the line where it has to wait for others. Infinity if it can go. */
  private waitsFor(movers: readonly Mover[]): number {
    if (this.turn) return Infinity;
    const end = this.network.ends[this.road.index]![this.way > 0 ? 1 : 0];
    if (end && end.side !== 0) {
      const line = this.toEnd() - this.cutAt(end) - this.halfLength + 1.2;
      if (line > 26 || line < -1.5) return Infinity;
      if (this.waited > PATIENCE || this.isClear(movers, end.road, end.at, 0)) return Infinity;
      return Math.max(line, 0) + STAND_OFF - 0.4;
    }
    if (this.takes && this.considered && this.considered.side !== this.way) {
      const line = this.toBranch(this.considered) - this.cutBefore(this.considered) - this.halfLength + 1.5;
      if (line > 26 || line < -1.5) return Infinity;
      if (this.waited > PATIENCE || this.isClear(movers, this.road, this.considered.s, -this.way as 1 | -1)) return Infinity;
      return Math.max(line, 0) + STAND_OFF - 0.4;
    }
    return Infinity;
  }

  /** Whether nobody arrives at a spot of a road soon. `way` limits that to those who drive in one direction. */
  private isClear(movers: readonly Mover[], road: Road, at: number, way: -1 | 0 | 1): boolean {
    for (const other of movers) {
      if (other === this || other.road !== road) continue;
      let d = at - other.s;
      if (road.record.closed) d = road.wrap(d + road.length / 2) - road.length / 2;
      if (Math.abs(other.along) < 0.5) {
        if (Math.abs(d) < 7) return false;
        continue;
      }
      const dir = Math.sign(other.along);
      if (way !== 0 && dir !== way) continue;
      const toGo = d * dir;
      if (toGo > -9 && toGo < 9 + Math.abs(other.along) * 4.2) return false;
    }
    return true;
  }

  private move(distance: number): void {
    for (const wheel of this.wheels) wheel.spin += distance / this.spec.rollingRadius;
    if (this.turn) {
      this.turn.at += distance;
      if (this.turn.at < this.turn.length) return;
      const { road, s, way } = this.turn.to;
      Object.assign(this, { road, s, way });
      this.s += way * (this.turn.at - this.turn.length);
      this.lateral = laneFor(road, way, this.fast);
      this.aside = 0;
      this.turn = this.considered = null;
      this.takes = false;
      this.exit = this.random() < 0.5 ? 1 : -1;
      return;
    }
    this.waited = this.speed < 0.3 ? this.waited + 0.01 : 0;
    this.s += this.way * distance;
    if (this.road.record.closed) this.s = this.road.wrap(this.s);
    this.lateral = moveToward(this.lateral, laneFor(this.road, this.way, this.fast) + this.aside * this.way, 0.03 + this.speed * 0.002);
    this.think();
  }

  /** Decides about the branches it comes by, and starts to turn where it has to. */
  private think(): void {
    const { network, road, way } = this;
    const end = network.ends[road.index]![way > 0 ? 1 : 0];
    if (end && this.toEnd() <= this.cutAt(end)) return this.leave(end);
    const next = network.nextBranch(road, this.s, way, AWARE);
    if (next && next.branch !== this.considered) {
      this.considered = next.branch;
      const right = next.branch.side === way;
      const leads = network.leadsOn(next.branch.road, next.branch.at === 0 ? 1 : -1);
      // Too late to brake for it now, or nothing to go to.
      this.takes = leads && next.ahead > 45 && this.random() < (right ? TURN_RIGHT : TURN_LEFT);
    } else if (!next && this.considered && this.toBranch(this.considered) > AWARE) {
      this.considered = null;
      this.takes = false;
    }
    if (this.takes && this.considered && this.toBranch(this.considered) <= this.cutBefore(this.considered)) this.enter(this.considered);
    const turnsOff = this.takes && this.considered ? (this.considered.side === way ? 1 : -1) : 0;
    this.signal = turnsOff && this.toBranch(this.considered!) < 55 ? turnsOff : end && end.side !== 0 && this.toEnd() < 55 ? this.exitSide(end) : 0;
  }

  /** Which way a driver turns at the end of a road who then drives along the main one in direction `exit`. */
  private exitSide(end: Crossroad): 1 | -1 {
    // Coming from the right of the main road, going along with it is a turn to the right.
    return end.side * this.exit > 0 ? 1 : -1;
  }

  /** From the end of a road onto the one it joins. */
  private leave(end: Crossroad): void {
    if (end.side === 0) {
      // It just goes on under another name.
      const way = end.at < end.road.length / 2 ? 1 : -1;
      Object.assign(this, { road: end.road, s: end.at, way });
      this.considered = null;
      this.takes = false;
      return;
    }
    const half = this.road.pointAt(this.s, this.point).half;
    this.begin({ road: end.road, s: end.at + this.exit * (half + 5.5), way: this.exit });
  }

  /** From a road into one that branches off. */
  private enter(branch: Crossroad): void {
    const way = branch.at === 0 ? 1 : -1;
    const inside = this.road.pointAt(branch.s, this.point).flat + 2.5;
    this.begin({ road: branch.road, s: branch.at + way * inside, way });
  }

  private begin(to: Turn['to']): void {
    const from = this.spotOn(this.road, this.s, this.way, this.lateral);
    const end = this.spotOn(to.road, to.s, to.way, laneFor(to.road, to.way, this.fast));
    const reach = Math.hypot(end.x - from.x, end.z - from.z) * 0.42;
    const x: Turn['x'] = [from.x, from.x - Math.sin(from.heading) * reach, end.x + Math.sin(end.heading) * reach, end.x];
    const z: Turn['z'] = [from.z, from.z - Math.cos(from.heading) * reach, end.z + Math.cos(end.heading) * reach, end.z];
    let length = 0;
    let [px, pz] = [x[0], z[0]];
    for (let i = 1; i <= 16; i++) {
      const [qx, qz] = [bezier(x, i / 16), bezier(z, i / 16)];
      length += Math.hypot(qx - px, qz - pz);
      [px, pz] = [qx, qz];
    }
    this.turn = { x, z, length, at: 0, to };
  }

  private spotOn(road: Road, s: number, way: 1 | -1, lateral: number): { x: number; z: number; heading: number } {
    const p = road.offsetAt(s, lateral);
    return { x: p.x, z: p.z, heading: p.heading + (way < 0 ? Math.PI : 0) };
  }

  /** Works out where the car is and how it stands. */
  private place(dt: number): void {
    const { position: p, slope, wheels, turn, road, way, point, speed } = this;
    const before = this.heading;
    let [pitch, roll] = [0, 0];
    if (turn) {
      const t = clamp(turn.at / turn.length, 0, 1);
      p.x = bezier(turn.x, t);
      p.z = bezier(turn.z, t);
      const e = 0.02;
      this.heading = Math.atan2(-(bezier(turn.x, t + e) - bezier(turn.x, t - e)), -(bezier(turn.z, t + e) - bezier(turn.z, t - e)));
      const ground = this.network.land.at(p.x, p.z, p.y + 1, GROUND);
      p.y = ground.height;
      Object.assign(slope, { x: ground.nx, y: ground.ny, z: ground.nz });
      const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
      pitch = Math.asin(clamp(ground.nx * sin + ground.nz * cos, -1, 1));
      roll = -Math.asin(clamp(ground.nx * cos - ground.nz * sin, -1, 1));
    } else {
      road.pointAt(this.s, point);
      const [sin, cos] = [Math.sin(point.heading), Math.cos(point.heading)];
      p.x = point.x + cos * this.lateral;
      p.z = point.z - sin * this.lateral;
      p.y = point.y + point.bank * this.lateral;
      this.heading = point.heading + (way < 0 ? Math.PI : 0);
      pitch = Math.atan(point.grade * way);
      roll = Math.atan(point.bank * way);
      const [dx, dz] = [-sin * point.grade + cos * point.bank, -cos * point.grade - sin * point.bank];
      const k = 1 / Math.hypot(dx, 1, dz);
      Object.assign(slope, { x: -dx * k, y: k, z: -dz * k });
    }
    const turned = Math.atan2(Math.sin(this.heading - before), Math.cos(this.heading - before));
    const rate = dt > 0 ? clamp(turned / dt, -1.5, 1.5) : 0;
    // A soft body squats, dives and leans.
    quatFromAngles(this.orientation, this.heading, pitch + this.accel * 0.0055, roll + rate * speed * 0.0045);
    const steer = Math.atan((rate / Math.max(speed, 2)) * this.spec.wheelbase);
    for (const i of [0, 1]) wheels[i]!.steer = moveToward(wheels[i]!.steer, steer, dt * 1.4);
    // Along the slope, which leans back from straight up.
    const rise = (slope.x * Math.sin(this.heading) + slope.z * Math.cos(this.heading)) / Math.max(slope.y, 0.3);
    Object.assign(this.velocity, { x: -Math.sin(this.heading) * speed, y: rise * speed, z: -Math.cos(this.heading) * speed });
  }

  /** Everything about it at this moment, and the way back there. */
  save(): object {
    const { road, s, way, lateral, speed, brake, signal, accel, turn, considered, takes, exit, waited, aside, heading, position, wheels } = this;
    return { road, s, way, lateral, speed, brake, signal, accel, turn: turn && { ...turn }, considered, takes, exit, waited, aside, heading, y: position.y, turned: wheels.map(({ steer, spin }) => [steer, spin]) };
  }

  load(saved: object): void {
    const { y, turned, turn, ...rest } = saved as ReturnType<Commuter['save']> & { y: number; turned: [number, number][]; turn: Turn | null };
    Object.assign(this, rest);
    this.turn = turn && { ...turn };
    this.position.y = y;
    turned.forEach(([steer, spin], i) => Object.assign(this.wheels[i]!, { steer, spin }));
    this.place(0);
    turned.forEach(([steer], i) => void (this.wheels[i]!.steer = steer));
  }

  /** Brings the pose up to a moment `later` seconds after the last move. */
  show(later: number): void {
    const { pose, position: p, velocity: v } = this;
    Object.assign(pose.position, { x: p.x + v.x * later, y: p.y + v.y * later, z: p.z + v.z * later });
    pose.brake = this.brake;
  }
}

const GROUND = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never };

function bezier([a, b, c, d]: readonly [number, number, number, number], t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}
