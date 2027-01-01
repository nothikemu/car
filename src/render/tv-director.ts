import { clamp, lerp, type Vec3 } from '../core/math';

/** Where the filmed car is, and which way it goes. */
export interface Filmed {
  position: Vec3;
  /** Radians, as for every car: 0 is north, left is positive. */
  heading: number;
  speed: number;
}

type Kind = 'roadside' | 'heli' | 'wheel' | 'nose' | 'low';

interface Shot {
  kind: Kind;
  from: number;
  to: number;
  /** Where the camera stands, for those that stand. */
  at: Vec3;
  /** 1 on the right of the car, -1 on its left. */
  side: 1 | -1;
}

/** What follows what. Cameras by the road see the most, so they get the most time. */
const ORDER: readonly Kind[] = ['roadside', 'heli', 'roadside', 'wheel', 'roadside', 'low', 'nose'];
/** Seconds that each kind lasts at most. A camera by the road is done once the car is far past it. */
const LASTS: Record<Kind, number> = { roadside: 9, heli: 6.5, wheel: 4.5, nose: 4.5, low: 4.5 };
/** A roadside camera stands where the car will be after this many seconds, this far beside its way, and this high, in meters. */
const AHEAD = [2, 3.4] as const;
const BESIDE = [6.5, 15] as const;
const HIGH = [0.7, 4.6] as const;
/** The car fills the picture from this far away, and after so many meters behind the camera it is too small. */
const SIZE = 3.1;
const PAST = 75;
/** How closely the camera operator follows, in 1/s. */
const FOLLOWS = 7;

/** Films a car like a race on television: cameras along the road, one on a helicopter, and some on the car itself. */
export class Director {
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly target: Vec3 = { x: 0, y: 0, z: 0 };
  /** Vertical angle of view in degrees. */
  fov = 40;
  private readonly shots: Shot[] = [];
  private current: Shot | null = null;
  private shake = 0;
  private turned = 0;

  /**
   * `where` tells where the car is at a time of the film, `heightAt` the height of the ground, and `free` whether a camera
   * could stand somewhere. The same film always gets the same cameras.
   */
  constructor(
    readonly length: number,
    private readonly where: (time: number, out: Vec3) => Vec3,
    private readonly heightAt: (x: number, z: number, near: number) => number,
    private readonly free: (x: number, z: number) => boolean,
    seed = 7,
  ) {
    let state = seed;
    const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
    for (let from = 0, i = 0; from < length - 0.01; i++) {
      const shot = this.plan(ORDER[i % ORDER.length]!, from, random);
      // A short rest at the end belongs to the last one.
      if (length - shot.to < 2.5) shot.to = length;
      this.shots.push(shot);
      from = shot.to;
    }
  }

  private plan(kind: Kind, from: number, random: () => number): Shot {
    const side = random() < 0.5 ? -1 : 1;
    const shot: Shot = { kind, from, to: Math.min(from + LASTS[kind], this.length), at: { x: 0, y: 0, z: 0 }, side };
    if (kind !== 'roadside') return shot;
    const [p, q] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
    for (let tries = 0; tries < 10; tries++) {
      const then = Math.min(from + lerp(AHEAD[0], AHEAD[1], random()), this.length);
      this.where(then, p);
      this.where(Math.max(then - 0.25, 0), q);
      const [dx, dz] = [p.x - q.x, p.z - q.z];
      const way = Math.hypot(dx, dz);
      // It stands still, or hardly moves: any side is as good.
      const [nx, nz] = way > 0.3 ? [-dz / way, dx / way] : [1, 0];
      const beside = (tries % 2 ? -side : side) * lerp(BESIDE[0], BESIDE[1], random());
      const [x, z] = [p.x + nx * beside, p.z + nz * beside];
      if (!this.free(x, z)) continue;
      const ground = Math.max(this.heightAt(x, z, p.y + 3), -0.5);
      const at = { x, y: ground + lerp(HIGH[0], HIGH[1], random() ** 1.6), z };
      const to = this.leaves(at, then, shot.to);
      if (!this.sees(at, from, to)) continue;
      return { ...shot, at, to };
    }
    // Nowhere to stand here: the helicopter takes over.
    return { ...shot, kind: 'heli', to: Math.min(from + LASTS.heli, this.length) };
  }

  /** When a car that passes a camera at a time is too far past it to go on. */
  private leaves(at: Vec3, passes: number, latest: number): number {
    const p = { x: 0, y: 0, z: 0 };
    for (let t = passes; t < latest; t += 0.1) {
      this.where(t, p);
      if (Math.hypot(p.x - at.x, p.z - at.z) > PAST) return Math.max(t, passes + 1.2);
    }
    return latest;
  }

  /** Whether the ground leaves the view to the car free all the time. */
  private sees(at: Vec3, from: number, to: number): boolean {
    const p = { x: 0, y: 0, z: 0 };
    for (let i = 0; i <= 8; i++) {
      this.where(lerp(from, to, i / 8), p);
      for (const share of [0.25, 0.5, 0.75]) {
        const [x, y, z] = [lerp(at.x, p.x, share), lerp(at.y, p.y + 0.6, share), lerp(at.z, p.z, share)];
        if (this.heightAt(x, z, y) > y - 0.15) return false;
      }
    }
    return true;
  }

  /** Kind of the shot that is on, for anyone who wants to know. */
  get kind(): Kind | null {
    return this.current?.kind ?? null;
  }

  /** Points the camera for a time of the film. `dt` is how much time went by for whoever watches. */
  update(dt: number, time: number, { position: p, heading, speed }: Filmed): void {
    const shot = this.shots.find(({ to }) => time < to) ?? this.shots.at(-1);
    if (!shot) return;
    const cut = shot !== this.current;
    this.current = shot;
    this.shake += dt;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    /** A place measured from the car: right, up and back. */
    const by = (right: number, up: number, back: number, h: readonly [number, number] = [sin, cos]): Vec3 => ({ x: p.x + h[1] * right + h[0] * back, y: p.y + up, z: p.z - h[0] * right + h[1] * back });
    const wanted = by(0, 0.55, -0.4);
    const { position, target } = this;
    const share = cut ? 1 : 1 - Math.exp(-FOLLOWS * dt);

    if (shot.kind === 'roadside') {
      Object.assign(position, shot.at);
      // The operator follows by eye, and is never perfectly steady.
      const t = this.shake;
      for (const axis of ['x', 'y', 'z'] as const) target[axis] += (wanted[axis] - target[axis]) * Math.min(share * (1 + Math.abs(speed) / 12), 1);
      const away = Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z);
      const wobble = away * 0.0022;
      target.x += Math.sin(t * 1.9) * wobble * dt * 4;
      target.y += Math.sin(t * 2.7 + 1) * wobble * dt * 4;
      const fits = clamp((2 * Math.atan(SIZE / Math.max(away, 2)) * 180) / Math.PI, 9, 52);
      this.fov += (fits - this.fov) * (cut ? 1 : 1 - Math.exp(-2.2 * dt));
      return;
    }
    if (shot.kind === 'heli') {
      this.turned = cut ? heading + shot.side * 0.5 : this.turned + Math.atan2(Math.sin(heading + shot.side * 0.5 - this.turned), Math.cos(heading + shot.side * 0.5 - this.turned)) * (1 - Math.exp(-0.9 * dt));
      const h = [Math.sin(this.turned), Math.cos(this.turned)] as const;
      const at = by(0, 15, 24, h);
      at.y = Math.max(at.y, this.heightAt(at.x, at.z, at.y) + 7);
      for (const axis of ['x', 'y', 'z'] as const) position[axis] += (at[axis] - position[axis]) * (cut ? 1 : 1 - Math.exp(-3 * dt));
      Object.assign(target, wanted);
      this.fov = 32;
      return;
    }
    const seats: Record<'wheel' | 'nose' | 'low', [Vec3, Vec3, number]> = {
      wheel: [by(shot.side * 1.42, 0.52, 2.3), by(shot.side * 0.75, 0.42, -4), 56],
      nose: [by(shot.side * 0.9, 0.62, -5.4), by(0, 0.55, 2), 46],
      low: [by(shot.side * 2.6, 0.3, 4.9), by(0, 0.6, -0.8), 44],
    };
    const [at, to, fov] = seats[shot.kind];
    at.y = Math.max(at.y, this.heightAt(at.x, at.z, at.y) + 0.16);
    Object.assign(position, at);
    Object.assign(target, to);
    this.fov = fov;
  }
}
