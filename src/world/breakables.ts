import type { InstancedMesh } from 'three/webgpu';
import { clamp, quatFromHeading, type Quat, type Vec3 } from '../core/math';
import type { Chassis } from '../sim/chassis';
import { createGroundPoint, type Ground, type Obstacle } from '../sim/ground';
import { RigidBody } from '../sim/rigid-body';
import type { Lamp } from './island/lamps';

/** What a thing is made of decides what it sounds like. */
export type Stuff = 'wood' | 'steel' | 'cloth';

/** Something that stands where it was put until a car runs into it. */
export interface Thing {
  /** Its foot on the ground, and the way it is turned. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  /** Across, up and deep, in meters. */
  readonly size: readonly [number, number, number];
  /** In kg. */
  readonly mass: number;
  /** What it takes to tear it off the ground, in kJ. Nothing for things that only stand there. */
  readonly holds: number;
  readonly stuff: Stuff;
  /** Where its posts are, in meters to the right of its middle. Left out, it is as wide on the ground as anywhere. */
  readonly feet?: readonly number[];
}

/** A thing and what became of it. */
export interface Prop extends Thing {
  /** Moves once something has hit it. */
  body: RigidBody | null;
  /** The moment it was hit, by the clock of `Breakables`. */
  at: number;
  /** Seconds it has been lying still. */
  rest: number;
  /** Round spots on the ground where a car can hit it, and how large they are. */
  spots: readonly { x: number; z: number }[];
  radius: number;
}

/** Where something is, and how it is turned. */
export interface Place {
  readonly position: Readonly<Vec3>;
  readonly orientation: Readonly<Quat>;
}

/** A thing that is part of something larger in the picture: one copy each of some meshes. */
export interface Loose {
  thing: Thing;
  /** Glass is gone once the thing has fallen. */
  parts: { mesh: InstancedMesh; index: number; glass?: boolean }[];
  /** The light that hangs on it. */
  lamp?: Lamp;
}

/** What just happened, for the ears. */
export interface Knock {
  x: number;
  y: number;
  z: number;
  stuff: Stuff;
  /** From 0 to 1. */
  hard: number;
  /** The car that did it, if it was one, and how heavy the thing was, in kg. */
  by?: Chassis;
  mass: number;
}

const GRAVITY = 9.81;
/** Things are found by squares of this size, in meters. */
const SQUARE = 16;
/** How springy a knock is, and the height at which a car hits things, in meters. */
const SPRING = 0.18;
const BUMPER = 0.45;
/** The most a car feels of it, where 1 is a crash at full strength. */
const MILD = 0.09;
/** On the ground: how much of its speed something bounces back with, and how hard it is to drag along. */
const BOUNCE = 0.3;
const DRAG = 0.5;
/** Steps of the small physics, and how far beyond a frame to look for things in the way, in seconds. */
const STEP = 1 / 240;
const SPARE = 0.004;
/** Slower than this and for so long means it lies still. */
const STILL = 0.12;
const SETTLED = 0.5;
/** Whatever takes longer than this to settle is stopped, in seconds. */
const LONGEST = 9;
/** Someone has put it back by the time the player is this far away, in meters. */
const REPAIRED = 170;

/** Chairs, signs and lamp posts: everything that flies when a car hits it. */
export class Breakables {
  /** Those that are not where they belong. */
  readonly loose: Prop[] = [];
  /** Those whose place has changed since the picture last asked. */
  readonly changed = new Set<Prop>();
  /** What nobody has heard yet. */
  readonly knocks: Knock[] = [];
  /** What a film shows, instead of how things are. */
  private shown: Map<Prop, Place | null> | null = null;
  private readonly squares = new Map<number, Prop[]>();
  private time = 0;
  private readonly spot = createGroundPoint();

  constructor(private readonly ground: Ground) {}

  add(thing: Thing): Prop {
    const prop: Prop = Object.assign(thing, { body: null, at: 0, rest: 0, ...footprint(thing) });
    const key = this.key(Math.floor(thing.x / SQUARE), Math.floor(thing.z / SQUARE));
    const list = this.squares.get(key);
    if (list) list.push(prop);
    else this.squares.set(key, [prop]);
    return prop;
  }

  private key(i: number, j: number): number {
    return i * 65536 + j;
  }

  private *near(x: number, z: number, reach: number): Generator<Prop> {
    for (let i = Math.floor((x - reach) / SQUARE); i <= Math.floor((x + reach) / SQUARE); i++) {
      for (let j = Math.floor((z - reach) / SQUARE); j <= Math.floor((z + reach) / SQUARE); j++) yield* this.squares.get(this.key(i, j)) ?? [];
    }
  }

  /** Poles that still stand are solid for whoever is too slow to break them. */
  readonly solid = (x: number, z: number, radius: number, out: Obstacle[]): void => {
    for (const prop of this.near(x, z, radius)) {
      if (prop.body || prop.holds === 0) continue;
      for (const at of prop.spots) if (Math.hypot(at.x - x, at.z - z) < radius + prop.radius) out.push({ kind: 'post', x: at.x, z: at.z, radius: prop.radius, bottom: prop.y - 0.5, top: prop.y + prop.size[1] });
    }
  };

  /** Runs before the cars move on by `dt` seconds. */
  step(dt: number, cars: readonly Chassis[], eye: { x: number; z: number }): void {
    if (dt <= 0) return;
    this.time += dt;
    for (const car of cars) this.hit(dt, car);
    for (let i = this.loose.length - 1; i >= 0; i--) {
      const prop = this.loose[i]!;
      if (prop.rest < SETTLED && this.time - prop.at < LONGEST) this.tumble(prop, dt);
      else if (Math.hypot(prop.x - eye.x, prop.z - eye.z) > REPAIRED) this.restore(prop, i);
    }
  }

  /** Time runs backward: whatever was hit since then stands again. */
  rewind(dt: number): void {
    this.time -= dt;
    for (let i = this.loose.length - 1; i >= 0; i--) if (this.loose[i]!.at > this.time) this.restore(this.loose[i]!, i);
  }

  /** Where a thing is to be seen that has left its place. Null if it stands where it belongs. */
  where(prop: Prop): Place | null {
    const shown = this.shown?.get(prop);
    return shown === undefined ? prop.body : shown;
  }

  /** Shows things as they were, or as they are again with null. With `loud` one hears them fall. */
  show(places: Map<Prop, Place | null> | null, loud = false): void {
    const before = this.shown;
    for (const prop of new Set([...(before?.keys() ?? []), ...(places?.keys() ?? [])])) {
      const [was, is] = [this.where(prop), places ? (places.get(prop) ?? null) : prop.body];
      if (was === is) continue;
      this.changed.add(prop);
      if (loud && !was && is) this.knocks.push({ x: prop.x, y: prop.y, z: prop.z, stuff: prop.stuff, hard: 0.6, mass: prop.mass });
    }
    this.shown = places;
  }

  /** Puts everything back. */
  reset(): void {
    while (this.loose.length > 0) this.restore(this.loose[0]!, 0);
  }

  private restore(prop: Prop, i: number): void {
    prop.body = null;
    this.loose.splice(i, 1);
    this.changed.add(prop);
  }

  private hit(dt: number, car: Chassis): void {
    const { body } = car;
    const { velocity: v, back } = body;
    if (Math.hypot(v.x, v.z) < 0.5) return;
    const { halfLength, halfWidth, height } = car.car.size;
    const middle = { ...body.point(scratch.p, 0, car.middle.y, car.middle.z) };
    const k = 1 / Math.max(Math.hypot(back.x, back.z), 1e-6);
    const [bx, bz] = [back.x * k, back.z * k];
    const [rx, rz] = [bz, -bx];
    // How far it gets until the next look, or a little farther: the car's own steps never fit exactly.
    const soon = dt + SPARE;
    const [right, behind] = [(v.x * rx + v.z * rz) * soon, (v.x * bx + v.z * bz) * soon];
    for (const prop of this.near(middle.x, middle.z, halfLength + 5)) {
      if (prop.y > middle.y + height || prop.y + prop.size[1] < middle.y + 0.12) continue;
      for (const spot of prop.spots) {
        if (prop.body) break;
        const [dx, dz] = [spot.x - middle.x, spot.z - middle.z];
        const [px, pz] = [dx * rx + dz * rz, dx * bx + dz * bz];
        const [wide, long] = [halfWidth + prop.radius, halfLength + prop.radius];
        if (Math.min(Math.abs(px), Math.abs(px - right)) > wide || Math.min(Math.abs(pz), Math.abs(pz - behind)) > long) continue;
        // The side of the car that gets there first.
        const end = Math.abs(pz) > long * 0.72 ? Math.sign(pz) : 0;
        const [nx, nz] = end ? [bx * end, bz * end] : [rx * Math.sign(px), rz * Math.sign(px)];
        this.meet(car, prop, { x: spot.x - nx * prop.radius, y: middle.y + Math.min(BUMPER, prop.size[1] * 0.7), z: spot.z - nz * prop.radius }, nx, nz);
      }
    }
  }

  /** A car touches a thing at a point. `nx`, `nz` leads out of the car. */
  private meet(car: Chassis, prop: Prop, at: Vec3, nx: number, nz: number): void {
    const { body } = car;
    const { mass } = body;
    const speed = { ...body.speedAt(scratch.v, at) };
    const into = speed.x * nx + speed.z * nz;
    if (into < 0.3) return;
    // Too slow, and a pole stays where it is.
    if (prop.holds > 0 && 0.0005 * mass * into * into < prop.holds) return;
    this.launch(prop);
    const thing = prop.body!;
    const push = ((1 + SPRING) * into) / (thing.give(at, nx, 0, nz) + body.give(at, nx, 0, nz));
    // It slides along with whatever brushes past it, and a little up the bodywork.
    const [tx, tz] = [-nz, nx];
    const along = (speed.x * tx + speed.z * tz) * thing.mass * 0.35;
    thing.knock(at, nx * push + tx * along, push * 0.16, nz * push + tz * along);
    const torn = mass * (into - Math.sqrt(Math.max(into * into - (2000 * prop.holds) / mass, 0)));
    body.knock(at, -nx * (push + torn), 0, -nz * (push + torn));
    // Felt, but no crash: what gives way does not stop anybody.
    car.crash.hit = Math.max(car.crash.hit, clamp((push + torn) / mass / 12 + prop.mass / 900, 0.02, MILD));
    if (prop.holds > 0) car.crash.damage.touch({ ...at, nx: -nx, ny: 0, nz: -nz, into: Math.min(into * 0.35, 6), vx: 0, vy: 0, vz: 0, hard: prop.stuff === 'steel' });
    this.knocks.push({ x: prop.x, y: prop.y, z: prop.z, stuff: prop.stuff, hard: clamp(into / 18, 0.15, 1), by: car, mass: prop.mass });
  }

  /** From now on physics moves it. */
  private launch(prop: Prop): void {
    const [w, h, d] = prop.size.map((v) => Math.max(v, 0.08)) as [number, number, number];
    const { mass } = prop;
    const body = new RigidBody(mass, { x: (mass * (h * h + d * d)) / 12, y: (mass * (w * w + d * d)) / 12, z: (mass * (w * w + h * h)) / 12 });
    body.place({ x: prop.x, y: prop.y + h / 2, z: prop.z }, quatFromHeading({ x: 0, y: 0, z: 0, w: 1 }, prop.heading));
    Object.assign(prop, { body, at: this.time, rest: 0 });
    this.loose.push(prop);
    this.changed.add(prop);
  }

  private tumble(prop: Prop, dt: number): void {
    const body = prop.body!;
    const [w, h, d] = prop.size.map((v) => v / 2) as [number, number, number];
    const { position: p, velocity: v, spin } = body;
    // The ground under its middle, as a plane. That is enough for the size of these things.
    const { spot } = this;
    this.ground.at(p.x, p.z, p.y + 0.3, spot);
    const [gx, gy, gz, height, nx, ny, nz] = [p.x, spot.height, p.z, spot.height, spot.nx, spot.ny, spot.nz];
    const before = Math.hypot(v.x, v.y, v.z);
    let touched = 0;
    for (let left = dt; left > 1e-6; left -= STEP) {
      const step = Math.min(left, STEP);
      body.push(p, 0, -GRAVITY * body.mass, 0);
      body.step(step);
      // Air slows cloth more than steel.
      const air = Math.exp(-step * (prop.stuff === 'cloth' ? 0.9 : 0.12));
      for (const way of [v, spin]) [way.x, way.y, way.z] = [way.x * air, way.y * air, way.z * air];
      if (p.y - height > Math.hypot(w, h, d) + 0.6 + Math.abs(p.x - gx) + Math.abs(p.z - gz)) continue;
      let deepest = 0;
      for (const [sx, sy, sz] of CORNERS) {
        const at = body.point(scratch.p, sx * w, sy * h, sz * d);
        const deep = -((at.x - gx) * nx + (at.y - gy) * ny + (at.z - gz) * nz);
        if (deep <= 0) continue;
        deepest = Math.max(deepest, deep);
        const speed = body.speedAt(scratch.v, at);
        const into = -(speed.x * nx + speed.y * ny + speed.z * nz);
        if (into <= 0) continue;
        const push = ((1 + (into > 0.8 ? BOUNCE : 0)) * into) / body.give(at, nx, ny, nz);
        const [ax, ay, az] = [speed.x + into * nx, speed.y + into * ny, speed.z + into * nz];
        const slide = Math.hypot(ax, ay, az);
        const drag = slide > 1e-3 ? Math.min(DRAG * push, slide / body.give(at, ax / slide, ay / slide, az / slide)) / slide : 0;
        body.knock(at, nx * push - ax * drag, ny * push - ay * drag, nz * push - az * drag);
        touched = Math.max(touched, into);
      }
      if (deepest > 0) {
        p.x += nx * deepest * 0.3;
        p.y += ny * deepest * 0.3;
        p.z += nz * deepest * 0.3;
        // Lying on the ground it stops rolling after a while.
        const calm = Math.exp(-step * 2.2);
        [spin.x, spin.y, spin.z] = [spin.x * calm, spin.y * calm, spin.z * calm];
      }
    }
    if (touched > 2.5 && before > 2) this.knocks.push({ x: p.x, y: p.y, z: p.z, stuff: prop.stuff, hard: clamp(touched / 16, 0.05, 0.7), mass: prop.mass });
    const slow = Math.hypot(v.x, v.y, v.z) < STILL + GRAVITY * STEP * 2 && Math.hypot(spin.x, spin.y, spin.z) < 0.5;
    prop.rest = slow && p.y - height < Math.hypot(w, h, d) + 0.1 ? prop.rest + dt : 0;
    this.changed.add(prop);
  }
}

const CORNERS = [[-1, -1, -1], [1, -1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, -1], [1, 1, -1], [-1, 1, 1], [1, 1, 1]] as const;
const scratch: { p: Vec3; v: Vec3 } = { p: { x: 0, y: 0, z: 0 }, v: { x: 0, y: 0, z: 0 } };

/** Where a thing touches the ground: round spots side by side, as many as it takes. */
function footprint({ x, z, heading, size: [wide, , deep], feet }: Thing): { spots: { x: number; z: number }[]; radius: number } {
  const radius = feet ? 0.05 : Math.max(Math.min(wide, deep) / 2, 0.05);
  const reach = Math.max(wide / 2 - radius, 0);
  const count = Math.ceil((reach * 2) / (radius * 1.6)) + 1;
  const along = feet ?? (wide > deep ? Array.from({ length: count }, (_, i) => (count > 1 ? -reach + (2 * reach * i) / (count - 1) : 0)) : [0]);
  return { radius, spots: along.map((a) => ({ x: x + Math.cos(heading) * a, z: z - Math.sin(heading) * a })) };
}
