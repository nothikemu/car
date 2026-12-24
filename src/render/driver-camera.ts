import { clamp, lerp, smoothstep, type Vec3 } from '../core/math';
import { Spring } from '../core/spring';
import type { VehicleState } from '../sim/vehicle-state';

const STEP = 1 / 240;

/** A weight on a spring, for a head on a neck. */
class Sway {
  value = 0;
  private speed = 0;

  constructor(
    private readonly rate: number,
    private readonly damping: number,
    private readonly limit: number,
  ) {}

  /** Gets it moving with a jolt, in meters per second. */
  knock(speed: number): void {
    this.speed += speed;
  }

  step(push: number): void {
    const w = this.rate * 2 * Math.PI;
    this.speed += (w * w * (push - this.value) - 2 * this.damping * w * this.speed) * STEP;
    this.value += this.speed * STEP;
    if (Math.abs(this.value) > this.limit) {
      this.value = clamp(this.value, -this.limit, this.limit);
      this.speed = 0;
    }
  }
}

/** Meters the head moves per m/s² that the car accelerates. Muscles hold most of it back. */
const FORWARD_GIVE = 0.0032;
const BACK_GIVE = 0.0019;
const SIDE_GIVE = 0.0027;

/** Radians below the horizon. The dials and the road both stay in the picture. */
const REST_PITCH = -0.128;
const SIDE_LOOK = 1.02;
/** The mouse turns the head as far as looking straight back, in radians. The keys alone stay well short of that. */
const FARTHEST_LOOK = Math.PI;
/** Looking back takes the whole upper body: it leans between the seats, or to the window, from here to here. */
const LEAN_FROM = 1.3;
const LEAN_TO = 2.7;
const LEAN_INWARD = 0.17;
const LEAN_OUTWARD = 0.05;
/** How far the mouse nods the head down. */
const LOWEST_NOD = -0.75;
/** Straight back and down there is only the driver's own collar. */
const LOWEST_BACK = -0.3;
/** How eagerly the head follows the mouse, and how gently it goes back to the road, in 1/s. */
const FOLLOW_MOUSE = 20;
const BACK_TO_ROAD = 5.5;
/** Seconds the eyes stay where the mouse left them, and the speed in m/s below which they stay for good. */
const LINGER = 0.9;
const STANDING = 1;
/** The eyes sit this far above and ahead of the joint that the head turns on, in meters. */
const NECK = { up: 0.05, ahead: 0.06 };
const GLANCE_RATE = 9;
/** Share of the car's lean that the eyes make up for by themselves. */
const STEADY = 0.55;

export interface Look {
  left: boolean;
  right: boolean;
}

/** Meters up and back from where the seat stands, and degrees wider than usual. */
export interface SeatPlace {
  height: number;
  reach: number;
  fov: number;
}

/**
 * The driver's eyes, in the car's frame. The head sways with the forces on it, shivers with the engine and the road,
 * turns toward the corner, and looks to the side on request. Knows nothing about graphics.
 */
export class DriverCamera {
  static readonly WIDEST = 74;

  readonly position: Vec3;
  /** Radians: left, up, and tipped to the left are positive. */
  yaw = 0;
  pitch = REST_PITCH;
  roll = 0;
  /** Vertical field of view in degrees. */
  fov = 58;
  /** Where the mouse has turned the head to. */
  readonly drag = { yaw: 0, pitch: 0 };
  private held = false;
  private letGoFor = 0;
  /** Where the head has got to on its way there. */
  private readonly turned = new Spring(FOLLOW_MOUSE);
  private readonly nodded = new Spring(FOLLOW_MOUSE);

  private readonly ahead = new Sway(1.9, 0.62, 0.05);
  private readonly side = new Sway(1.7, 0.6, 0.045);
  private readonly up = new Sway(3.4, 0.4, 0.02);
  private readonly seat: SeatPlace = { height: 0, reach: 0, fov: 0 };
  private glance = 0;
  private lean = 0;
  private late = 0;
  private time = 0;
  private running = true;

  constructor(private readonly eye: Vec3) {
    this.position = { ...eye };
  }

  /** Turns the head by a mouse movement in pixels. */
  look(dx: number, dy: number): void {
    this.held = true;
    this.drag.yaw = clamp(this.drag.yaw - dx * 0.0032, -FARTHEST_LOOK, FARTHEST_LOOK);
    this.drag.pitch = clamp(this.drag.pitch - dy * 0.0028, LOWEST_NOD, 0.45);
  }

  /** The mouse is done. The eyes go back to the road after a moment, or stay while the car stands still. */
  letGo(): void {
    this.held = false;
    this.letGoFor = 0;
  }

  /** Puts the seat where the driver likes it, within what its runners allow. */
  sit({ height, reach, fov }: SeatPlace): void {
    this.seat.height = clamp(height, -0.05, 0.045);
    this.seat.reach = clamp(reach, -0.09, 0.12);
    this.seat.fov = clamp(fov, -16, 12);
  }

  update(dt: number, state: VehicleState, look: Look): void {
    this.late = Math.min(this.late + dt, 0.1);
    const { accelForward, accelRight, speed } = state;
    const forward = -accelForward * (accelForward < 0 ? FORWARD_GIVE : BACK_GIVE);
    const sideways = -accelRight * SIDE_GIVE;
    while (this.late >= STEP) {
      this.late -= STEP;
      this.time += STEP;
      this.ahead.step(forward);
      this.side.step(sideways);
      this.up.step(-Math.abs(accelRight) * 0.0004 - state.clunk * 0.004);
    }

    // Looking where the car is going, not where it points.
    const corner = clamp(state.yawRate * 0.62, -0.34, 0.34) * smoothstep(3, 14, Math.abs(speed));
    this.lean += (corner - this.lean) * (1 - Math.exp(-3.2 * dt));
    const wanted = (look.left ? SIDE_LOOK : 0) - (look.right ? SIDE_LOOK * 0.94 : 0);
    this.glance += (wanted - this.glance) * (1 - Math.exp(-GLANCE_RATE * dt));

    if (!this.held && Math.abs(speed) > STANDING) {
      this.letGoFor += dt;
      if (this.letGoFor > LINGER) {
        const back = Math.exp(-BACK_TO_ROAD * dt);
        this.drag.yaw *= back;
        this.drag.pitch *= back;
      }
    }
    const turned = this.turned.step(dt, this.drag.yaw);

    // The engine rocks on its mounts as it catches, and takes the car along.
    if (state.running && !this.running && state.rpm > 0 && dt > 0) {
      this.side.knock(0.07);
      this.up.knock(0.05);
    }
    this.running = state.running;

    // The idle shake of a big V8 fades as the revs rise. Rough air and tarmac take over with speed.
    const t = this.time;
    const idle = state.cranking ? 0.0008 : state.running ? 0.00022 * Math.max(0, 1 - (state.rpm - 700) / 1400) : 0;
    const road = 0.00055 * smoothstep(4, 70, Math.abs(speed));
    const buzz = (a: number, b: number) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.7) * 0.4;

    // Turning or nodding moves the eyes around the top of the neck, which shifts near things against far ones.
    this.yaw = clamp(this.lean + this.glance + turned, -FARTHEST_LOOK, FARTHEST_LOOK);
    const twist = smoothstep(LEAN_FROM, LEAN_TO, Math.abs(this.yaw));
    const nod = this.nodded.step(dt, Math.max(this.drag.pitch, lerp(LOWEST_NOD, LOWEST_BACK, twist)));
    const ahead = NECK.ahead * Math.cos(nod) - NECK.up * Math.sin(nod);
    const above = NECK.up * Math.cos(nod) + NECK.ahead * Math.sin(nod);

    const { eye, seat, position } = this;
    position.x = eye.x - ahead * Math.sin(this.yaw) + twist * (this.yaw < 0 ? LEAN_INWARD : -LEAN_OUTWARD) + this.side.value + idle * buzz(71, 53);
    position.y = eye.y + above - NECK.up + seat.height + this.up.value + idle * buzz(83, 61) + road * buzz(39, 67);
    position.z = eye.z + NECK.ahead - ahead * Math.cos(this.yaw) + seat.reach - this.ahead.value;
    this.pitch = REST_PITCH - seat.height * 0.5 + this.ahead.value * -0.35 + road * 1.1 * buzz(33, 57) - Math.abs(this.glance) * 0.03 + nod - state.pitch * STEADY * Math.cos(this.glance);
    this.roll = -this.side.value * 0.55 + this.lean * 0.12 - state.roll * STEADY * Math.cos(this.glance);
    this.fov = Math.min(lerp(58, 65, smoothstep(12, 88, Math.abs(speed))) + seat.fov, DriverCamera.WIDEST);
  }

  /** Forgets all motion, for when the car is moved. */
  snap(): void {
    for (const sway of [this.ahead, this.side, this.up]) sway.value = 0;
    this.glance = this.lean = this.late = 0;
    this.turned.set(this.drag.yaw);
    this.nodded.set(this.drag.pitch);
  }
}
