import { clamp, lerp, quatFromAngles, smoothstep, type Quat, type Vec3 } from '../core/math';
import type { AxleSpec, CarSpec } from './car-spec';
import { Crash } from './crash';
import { bumpAt, createGroundPoint, holdOn, SURFACES, type Ground, type GroundPoint, type Surface } from './ground';
import { RigidBody } from './rigid-body';
import { Tire } from './tire';

const G = 9.80665;
const AIR_DENSITY = 1.2;

/** The ground under each wheel is looked up this often, in steps. In between it goes on as straight as it was. */
const LOOK_EVERY = 4;
const BUMPS_EVERY = 2;
/** Springs that hit the stop are stiff, and the stop gives back only this share of what it took. */
const STOP_SPRING = 420_000;
const STOP_DAMPING = 9000;
const STOP_RETURNS = 0.12;
/** Seconds over which the speed of a wheel's movement is measured. */
const TRAVEL_LAG = 0.004;
/** Where the ground rises like a wall, a wheel gives way this far past its stop and presses no harder than this, in newtons. */
const PAST_STOP = 0.09;
const HARDEST = 48_000;

/** Rolling resistance of a deep puddle at 30 m/s, as a share of the load. */
const WADES = 0.05;

/** One wheel: where it hangs, what it stands on, and how it turns. */
export interface Wheel {
  readonly tire: Tire;
  readonly springs: AxleSpec;
  readonly inertia: number;
  readonly radius: number;
  /** Where its middle is at ride height, to the right, up and back from the center of mass. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Load it carries when the car stands on level ground. */
  readonly rest: number;
  /** Angle it is steered to, left positive. */
  steer: number;
  /** Turning speed in rad/s, and how far it has turned. */
  speed: number;
  spin: number;
  /** Meters above its place at ride height, and how fast that changes. */
  travel: number;
  moving: number;
  load: number;
  /** Torque that turns it and the most that the brake holds against it, in newton meters. */
  drive: number;
  brake: number;
  surface: Surface;
  /** Share of its grip that water leaves it, and how deep the water is there, 0 to 1. */
  hold: number;
  deep: number;
}

interface Footing extends GroundPoint {
  x: number;
  z: number;
  bump: number;
}

/** Body, wheels, springs and tires: everything between the road and what the engine and the driver do. */
export class Chassis {
  readonly body: RigidBody;
  /** Front left, front right, rear left, rear right. */
  readonly wheels: readonly [Wheel, Wheel, Wheel, Wheel];
  readonly crash: Crash;
  /** What the driver feels, in m/s²: forward and to the right. */
  readonly felt = { forward: 0, right: 0 };
  /** Share of the wind that a car ahead keeps off, 0 to 1. */
  shelter = 0;
  /** Which way is straight out of the ground the car stands on, or last stood on. */
  readonly slope: Vec3 = { x: 0, y: 1, z: 0 };

  /** From the center of mass to the point on the ground midway between the axles. */
  readonly middle: { y: number; z: number };
  private readonly footing: Footing[];
  private readonly suited = new Map<Surface, Surface>();
  private count = 0;

  constructor(
    readonly car: CarSpec,
    private readonly ground: Ground,
  ) {
    const { massKg, inertia, frontWeight, wheelbase, massHeight, trackFront, trackRear } = car;
    this.body = new RigidBody(massKg, { x: inertia.pitch, y: inertia.yaw, z: inertia.roll });
    this.middle = { y: -massHeight, z: (frontWeight - 0.5) * wheelbase };
    const wheel = (front: boolean, side: 1 | -1): Wheel => {
      const radius = front ? car.tireRadiusFront : car.tireRadiusRear;
      return {
        tire: new Tire(front ? car.tires.front : car.tires.rear),
        springs: front ? car.suspension.front : car.suspension.rear,
        inertia: front ? car.wheelInertia.front : car.wheelInertia.rear,
        radius,
        x: (side * (front ? trackFront : trackRear)) / 2,
        y: radius - massHeight,
        z: this.middle.z + (front ? -0.5 : 0.5) * wheelbase,
        rest: (massKg * G * (front ? frontWeight : 1 - frontWeight)) / 2,
        steer: 0, speed: 0, spin: 0, travel: 0, moving: 0, load: 0, drive: 0, brake: 0, surface: SURFACES.asphalt, hold: 1, deep: 0,
      };
    };
    this.wheels = [wheel(true, -1), wheel(true, 1), wheel(false, -1), wheel(false, 1)];
    this.footing = this.wheels.map(() => ({ ...createGroundPoint(), x: 0, z: 0, bump: 0 }));
    this.crash = new Crash(car, ground, this.body, this.middle);
  }

  /** Puts the car on the ground, pointing along `heading` and moving that way at `speed`. */
  place(x: number, z: number, heading: number, speed: number): void {
    const at = this.ground.at(x, z, Infinity, createGroundPoint());
    // Lies flat on the slope: nose up or down along the heading, and tipped to the side.
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const pitch = Math.asin(clamp(at.nx * sin + at.nz * cos, -1, 1));
    const roll = -Math.asin(clamp((at.nx * cos - at.nz * sin) / Math.cos(pitch), -1, 1));
    const turned: Quat = quatFromAngles({ x: 0, y: 0, z: 0, w: 1 }, heading, pitch, roll);
    const { body, middle } = this;
    body.place({ x: 0, y: 0, z: 0 }, turned);
    const offset = body.point({ x: 0, y: 0, z: 0 }, 0, middle.y, middle.z);
    Object.assign(body.position, { x: x - offset.x, y: at.height - offset.y, z: z - offset.z });
    Object.assign(body.velocity, { x: -body.back.x * speed, y: -body.back.y * speed, z: -body.back.z * speed });
    Object.assign(this.slope, { x: at.nx, y: at.ny, z: at.nz });
    for (const wheel of this.wheels) {
      wheel.tire.reset();
      Object.assign(wheel, { steer: 0, speed: speed / this.car.rollingRadius, travel: 0, moving: 0, load: wheel.rest, drive: 0, brake: 0 });
    }
    this.felt.forward = this.felt.right = 0;
    this.count = 0;
    this.crash.reset();
  }

  /** The point on the ground midway between the axles, which is what the rest of the game calls the car's position. */
  middleInto(out: Vec3): Vec3 {
    return this.body.point(out, 0, this.middle.y, this.middle.z);
  }

  /** Speed of that point, forward and to the right. */
  speeds(out: { forward: number; right: number }): { forward: number; right: number } {
    const { body } = this;
    const v = body.speedAt(scratch.v, this.middleInto(scratch.p));
    out.forward = -(v.x * body.back.x + v.y * body.back.y + v.z * body.back.z);
    out.right = v.x * body.right.x + v.y * body.right.y + v.z * body.right.z;
    return out;
  }

  step(dt: number): void {
    const { body, wheels } = this;
    this.feelGround(dt);
    this.springs();
    for (const wheel of wheels) this.roll(dt, wheel, this.footing[wheels.indexOf(wheel)]!);
    this.air();
    this.crash.step(dt, this.count);

    const { force: f, right, back, mass } = body;
    const lag = 1 - Math.exp(-dt / 0.012);
    this.felt.forward += (-(f.x * back.x + f.y * back.y + f.z * back.z) / mass - this.felt.forward) * lag;
    this.felt.right += ((f.x * right.x + f.y * right.y + f.z * right.z) / mass - this.felt.right) * lag;
    f.y -= mass * G;
    body.step(dt);
    this.count++;
  }

  /** The ground as this car's tires find it. */
  private rollOn(surface: Surface): Surface {
    const { loose } = this.car.tires;
    if (loose === 0 || surface.loose === 0) return surface;
    let known = this.suited.get(surface);
    if (!known) {
      const share = loose * 0.6;
      known = { ...surface, grip: lerp(surface.grip, 1, share), slip: lerp(surface.slip, 1, share * 0.6), drag: surface.drag * (1 - share * 0.7) };
      this.suited.set(surface, known);
    }
    return known;
  }

  /** Finds how far each wheel has to move for its tire to touch the ground. */
  private feelGround(dt: number): void {
    const { body, wheels, footing, slope } = this;
    const { up } = body;
    let [sx, sy, sz] = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const [wheel, foot] = [wheels[i]!, footing[i]!];
      const p = body.point(scratch.p, wheel.x, wheel.y, wheel.z);
      if ((this.count + i) % LOOK_EVERY === 0 || this.count === 0) {
        this.ground.at(p.x, p.z, p.y, foot);
        foot.x = p.x;
        foot.z = p.z;
        wheel.surface = this.rollOn(foot.surface);
        const { moisture } = this.ground;
        if (moisture && moisture.wet > 0) {
          const { velocity: v } = body;
          wheel.deep = foot.surface.soaks > 0 ? moisture.depthAt(p.x, p.z) : 0;
          wheel.hold = holdOn(foot.surface, this.car.tires.wet, moisture.wet, wheel.deep, Math.hypot(v.x, v.z));
        } else [wheel.hold, wheel.deep] = [1, 0];
      }
      if ((this.count + i) % BUMPS_EVERY === 0 || this.count === 0) foot.bump = bumpAt(p.x, p.z) * foot.surface.rough;

      const { nx, ny, nz } = foot;
      const height = (p.x - foot.x) * nx + (p.y - foot.height) * ny + (p.z - foot.z) * nz - foot.bump;
      const lean = Math.max(up.x * nx + up.y * ny + up.z * nz, 0.2);
      const reach = (wheel.radius - height) / lean;
      const travel = clamp(reach, -wheel.springs.down, wheel.springs.up + PAST_STOP);
      wheel.moving += ((travel - wheel.travel) / dt - wheel.moving) * (1 - Math.exp(-dt / TRAVEL_LAG));
      wheel.travel = travel;
      wheel.load = reach < -wheel.springs.down ? 0 : 1;
      if (wheel.load) [sx, sy, sz] = [sx + nx, sy + ny, sz + nz];
    }
    if (sy > 0) {
      const k = 1 / Math.hypot(sx, sy, sz);
      Object.assign(slope, { x: sx * k, y: sy * k, z: sz * k });
    }
  }

  private springs(): void {
    const { wheels } = this;
    for (let i = 0; i < 4; i++) {
      const wheel = wheels[i]!;
      if (!wheel.load) continue;
      const { springs, travel, moving, rest } = wheel;
      const other = wheels[i ^ 1]!;
      let push = rest + springs.spring * travel + (moving > 0 ? springs.bump : springs.rebound) * clamp(moving, -4, 4);
      push += springs.antiRoll * (travel - other.travel);
      if (travel > springs.up) push += STOP_SPRING * (travel - springs.up) * lerp(STOP_RETURNS, 1, smoothstep(-0.25, 0.05, moving)) + STOP_DAMPING * Math.max(moving, 0);
      wheel.load = clamp(push, 0, HARDEST);
    }
  }

  /** One wheel rolls, grips and turns. */
  private roll(dt: number, wheel: Wheel, foot: Footing): void {
    const { body } = this;
    const { up, right, back } = body;
    const { nx, ny, nz } = foot;
    const { tire, radius, surface } = wheel;

    if (wheel.load > 0) {
      // Where the tire touches the ground.
      const p = body.point(scratch.p, wheel.x, wheel.y + wheel.travel, wheel.z);
      p.x -= nx * radius;
      p.y -= ny * radius;
      p.z -= nz * radius;
      const v = body.speedAt(scratch.v, p);

      // Its axle, and the ways it points along and across the ground.
      const [sin, cos] = [Math.sin(wheel.steer), Math.cos(wheel.steer)];
      const [ax, ay, az] = [right.x * cos - back.x * sin, right.y * cos - back.y * sin, right.z * cos - back.z * sin];
      let [fx, fy, fz] = [ny * az - nz * ay, nz * ax - nx * az, nx * ay - ny * ax];
      const k = 1 / Math.max(Math.hypot(fx, fy, fz), 1e-6);
      [fx, fy, fz] = [fx * k, fy * k, fz * k];
      const [lx, ly, lz] = [fy * nz - fz * ny, fz * nx - fx * nz, fx * ny - fy * nx];

      tire.step(dt, wheel.load, wheel.speed * radius, v.x * fx + v.y * fy + v.z * fz, v.x * lx + v.y * ly + v.z * lz, surface, wheel.hold);
      // Springs push along the body's own up, the ground along its normal and its surface.
      const lean = Math.max(up.x * nx + up.y * ny + up.z * nz, 0.2);
      const press = Math.min(wheel.load / lean, HARDEST);
      body.push(p, nx * press + fx * tire.forward + lx * tire.right, ny * press + fy * tire.forward + ly * tire.right, nz * press + fz * tire.forward + lz * tire.right);
    } else {
      tire.step(dt, 0, wheel.speed * radius, wheel.speed * radius, 0, surface);
    }

    // What turns the wheel, and then what holds it back, which can stop it but never turn it the other way.
    // Water has to get out of the way, and pulls at the wheel that hits it.
    const plows = wheel.deep && WADES * wheel.deep * Math.min((wheel.speed * radius) / 30, 1.3) ** 2;
    const resistance = wheel.load * radius * (this.car.rollingResistance + surface.drag + plows) + wheel.brake;
    const free = wheel.speed + ((wheel.drive - tire.forward * radius) / wheel.inertia) * dt;
    const hold = (resistance / wheel.inertia) * dt;
    wheel.speed = Math.abs(free) <= hold ? 0 : free - Math.sign(free) * hold;
    wheel.spin += wheel.speed * dt;
  }

  /** Drag against the wind, and downforce on each axle. */
  private air(): void {
    const { body, car, wheels } = this;
    const { velocity: v, up, back } = body;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < 0.5) return;
    const wind = 0.5 * AIR_DENSITY * speed * (1 - this.shelter);
    body.push(body.position, -wind * car.dragArea * v.x, -wind * car.dragArea * v.y, -wind * car.dragArea * v.z);
    const ahead = -(v.x * back.x + v.y * back.y + v.z * back.z);
    const press = 0.5 * AIR_DENSITY * car.liftArea * ahead * ahead * (1 - this.shelter);
    for (const [share, wheel] of [[car.liftFront, wheels[0]], [1 - car.liftFront, wheels[2]]] as const) {
      body.push(body.point(scratch.p, 0, 0, wheel.z), -up.x * press * share, -up.y * press * share, -up.z * press * share);
    }
  }
}

const scratch = { p: { x: 0, y: 0, z: 0 }, v: { x: 0, y: 0, z: 0 } };
