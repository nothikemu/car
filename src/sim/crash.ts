import { clamp, type Vec3 } from '../core/math';
import type { CarSpec } from './car-spec';
import { Damage } from './damage';
import { createGroundPoint, type Ground, type Obstacle } from './ground';
import type { RigidBody } from './rigid-body';

/** Obstacles near the car are gathered this often, in steps, and from this far around it, in meters. */
const LOOK_EVERY = 8;
const NEARBY = 5;
/** How much of its speed the car keeps when it bounces off something, and how much scraping along it slows it down. */
const BOUNCE = 0.12;
const SCRAPE = 0.22;
/** The car's belly and roof on the ground: a stiff spring that hardly bounces, and metal on stone. */
const SKIN_SPRING = 240_000;
const SKIN_DAMPING = 14_000;
const SKIN_GRIP = 0.45;
/** The most one point can push, in newtons. A crash dents things. It never throws the car into the sky. */
const SKIN_MOST = 60_000;
/** Speed into something, in m/s, that counts as a hit of full strength. */
const HARD = 14;
/** Posts thinner than this are made of metal, in meters. */
const POLE = 0.15;

/** Points of the body that can touch the ground: right, up and back from the middle of the car on the ground. */
function skin({ size, wheelbase }: CarSpec): Vec3[] {
  const { halfLength, halfWidth, height } = size;
  const out: Vec3[] = [];
  for (const x of [-halfWidth * 0.9, halfWidth * 0.9]) {
    out.push({ x, y: 0.17, z: -halfLength }, { x, y: 0.2, z: halfLength }, { x, y: 0.13, z: 0 });
    out.push({ x: x * 0.62, y: height, z: -wheelbase * 0.02 }, { x: x * 0.62, y: height * 0.96, z: wheelbase * 0.3 }, { x: x * 0.95, y: height * 0.62, z: -halfLength * 0.8 }, { x: x * 0.95, y: height * 0.68, z: halfLength * 0.85 });
  }
  return out;
}

/** What happens when the car meets anything other than the ground under its tires. */
export class Crash {
  /** Strength of the last hit, 0 to 1. Fades within half a second. */
  hit = 0;
  /** How hard the body scrapes along something, 0 to 1. Gone in a tenth of a second. */
  rub = 0;
  readonly damage: Damage;
  private readonly near: Obstacle[] = [];
  private readonly points: { at: Vec3; ground: ReturnType<typeof createGroundPoint>; x: number; z: number; close: boolean }[];

  constructor(
    private readonly car: CarSpec,
    private readonly ground: Ground,
    private readonly body: RigidBody,
    private readonly middle: { y: number; z: number },
  ) {
    this.damage = new Damage(body, middle);
    this.points = skin(car).map((at) => ({ at, ground: createGroundPoint(), x: 0, z: 0, close: false }));
  }

  reset(): void {
    this.hit = this.rub = 0;
    this.near.length = 0;
    // What lay under the car before is not what lies under it now.
    for (const point of this.points) point.close = false;
  }

  step(dt: number, count: number): void {
    const { body, near } = this;
    this.hit *= Math.exp(-dt / 0.16);
    this.rub *= Math.exp(-dt / 0.045);
    this.damage.step(dt);
    if (count % LOOK_EVERY === 0) {
      near.length = 0;
      this.ground.obstacles(body.position.x, body.position.z, NEARBY, near);
    }
    this.scrapeGround(count);
    for (const obstacle of near) {
      if (obstacle.top < body.position.y - 0.35 || obstacle.bottom > body.position.y + 0.8) continue;
      if (obstacle.kind === 'post') this.meetPost(obstacle.x, obstacle.z, obstacle.radius);
      else this.meetWall(obstacle);
    }
  }

  private scrapeGround(count: number): void {
    const { body, points, middle } = this;
    for (let i = 0; i < points.length; i++) {
      const point = points[i]!;
      const p = body.point(scratch.p, point.at.x, point.at.y + middle.y, point.at.z + middle.z);
      if ((count + i) % LOOK_EVERY === 0) {
        this.ground.at(p.x, p.z, p.y, point.ground);
        point.x = p.x;
        point.z = p.z;
        point.close = p.y - point.ground.height < 0.5;
      }
      if (!point.close) continue;
      const { nx, ny, nz, height } = point.ground;
      const deep = -((p.x - point.x) * nx + (p.y - height) * ny + (p.z - point.z) * nz);
      if (deep <= 0) continue;
      const v = body.speedAt(scratch.v, p);
      const into = -(v.x * nx + v.y * ny + v.z * nz);
      const press = clamp(SKIN_SPRING * deep + SKIN_DAMPING * into, 0, SKIN_MOST);
      const [sx, sy, sz] = [v.x + into * nx, v.y + into * ny, v.z + into * nz];
      const drag = (press * SKIN_GRIP) / Math.max(Math.hypot(sx, sy, sz), 0.5);
      body.push(p, nx * press - sx * drag, ny * press - sy * drag, nz * press - sz * drag);
      this.rub = Math.max(this.rub, clamp((Math.hypot(sx, sy, sz) - 1) / 18, 0, 1) * clamp(press / 9000, 0, 1));
      if (into > 1.5) this.hit = Math.max(this.hit, clamp((into - 1) / HARD, 0, 1));
      if (press > 2500) this.damage.touch({ x: p.x, y: p.y, z: p.z, nx, ny, nz, into: Math.max(into, 0), vx: sx, vy: sy, vz: sz, hard: point.ground.surface.loose === 0 });
    }
  }

  /** The car seen from above: turns a direction or a place of the world into right and back of the car. */
  private flat(): { rx: number; rz: number; bx: number; bz: number; ox: number; oz: number } {
    const { body, middle } = this;
    const k = 1 / Math.max(Math.hypot(body.back.x, body.back.z), 1e-6);
    const [bx, bz] = [body.back.x * k, body.back.z * k];
    const o = body.point(scratch.p, 0, middle.y, middle.z);
    // Right is back turned a quarter to the left, seen from above.
    return { bx, bz, rx: bz, rz: -bx, ox: o.x, oz: o.z };
  }

  private meetPost(x: number, z: number, radius: number): void {
    const { halfWidth, halfLength } = this.car.size;
    const { rx, rz, bx, bz, ox, oz } = this.flat();
    const [px, pz] = [(x - ox) * rx + (z - oz) * rz, (x - ox) * bx + (z - oz) * bz];
    const [cx, cz] = [clamp(px, -halfWidth, halfWidth), clamp(pz, -halfLength, halfLength)];
    let [dx, dz] = [cx - px, cz - pz];
    let deep: number;
    if (dx === 0 && dz === 0) {
      // Its middle is inside the car: out by the shortest way.
      const [sideways, along] = [halfWidth - Math.abs(px), halfLength - Math.abs(pz)];
      if (sideways < along) [dx, deep] = [-Math.sign(px) || 1, sideways + radius];
      else [dz, deep] = [-Math.sign(pz) || 1, along + radius];
    } else {
      const far = Math.hypot(dx, dz);
      if (far >= radius) return;
      deep = radius - far;
      [dx, dz] = [dx / far, dz / far];
    }
    // Trees are thicker than poles and posts.
    this.bounce(ox + rx * cx + bx * cz, oz + rz * cx + bz * cz, dx * rx + dz * bx, dx * rz + dz * bz, deep, radius < POLE);
  }

  private meetWall({ ax, az, bx: ex, bz: ez }: Extract<Obstacle, { kind: 'wall' }>): void {
    const { halfWidth, halfLength } = this.car.size;
    const { rx, rz, bx, bz, ox, oz } = this.flat();
    const length = Math.hypot(ex - ax, ez - az);
    if (length < 1e-3) return;
    const [tx, tz] = [(ex - ax) / length, (ez - az) / length];
    // The side of the wall that the car is on.
    const side = Math.sign((ox - ax) * -tz + (oz - az) * tx) || 1;
    const [nx, nz] = [-tz * side, tx * side];
    for (const [cx, cz] of [[-halfWidth, -halfLength], [halfWidth, -halfLength], [-halfWidth, halfLength], [halfWidth, halfLength]] as const) {
      const [x, z] = [ox + rx * cx + bx * cz, oz + rz * cx + bz * cz];
      const along = (x - ax) * tx + (z - az) * tz;
      const deep = -((x - ax) * nx + (z - az) * nz);
      if (deep > 0 && deep < 1.6 && along > 0 && along < length) this.bounce(x, z, nx, nz, deep, true);
    }
    // Its ends can poke into the car's sides.
    this.meetPost(ax, az, 0.06);
    this.meetPost(ex, ez, 0.06);
  }

  /** Stops the car from going any farther in at a point seen from above. `nx`, `nz` leads out of the obstacle. */
  private bounce(x: number, z: number, nx: number, nz: number, deep: number, hard: boolean): void {
    const { body } = this;
    const at = { x, y: body.position.y - 0.04, z };
    body.position.x += nx * deep * 0.4;
    body.position.z += nz * deep * 0.4;
    const v = body.speedAt(scratch.v, at);
    const into = -(v.x * nx + v.z * nz);
    if (into <= 0) return;
    const knock = ((1 + (into > 1 ? BOUNCE : 0)) * into) / body.give(at, nx, 0, nz);
    const [tx, tz] = [-nz, nx];
    const along = v.x * tx + v.z * tz;
    const scrape = clamp(-along / body.give(at, tx, 0, tz), -SCRAPE * knock, SCRAPE * knock);
    body.knock(at, nx * knock + tx * scrape, 0, nz * knock + tz * scrape);
    this.rub = Math.max(this.rub, clamp((Math.abs(along) - 1) / 18, 0, 1));
    this.hit = Math.max(this.hit, clamp((into - 0.6) / HARD, 0, 1));
    this.damage.touch({ ...at, nx, ny: 0, nz, into, vx: tx * along, vy: 0, vz: tz * along, hard });
  }
}

const scratch = { p: { x: 0, y: 0, z: 0 }, v: { x: 0, y: 0, z: 0 } };
