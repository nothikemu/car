import { clamp, lerp, smoothstep, type Vec3 } from '../core/math';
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
/** As far as neck and eyes turn together with a belt on, in radians. */
const FARTHEST_LOOK = 1.9;
/** The eyes sit this far above and ahead of the joint that the head turns on, in meters. */
const NECK = { up: 0.05, ahead: 0.06 };
const GLANCE_RATE = 9;
/** Share of the car's lean that the eyes make up for by themselves. */
const STEADY = 0.55;

export interface Look {
  left: boolean;
  right: boolean;
}

export interface SeatChange {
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
  /** Extra turn from dragging the mouse. */
  readonly drag = { yaw: 0, pitch: 0 };
  private held = false;

  private readonly ahead = new Sway(1.9, 0.62, 0.05);
  private readonly side = new Sway(1.7, 0.6, 0.045);
  private readonly up = new Sway(3.4, 0.4, 0.02);
  private readonly seat: SeatChange = { height: 0, reach: 0, fov: 0 };
  private glance = 0;
  private lean = 0;
  private late = 0;
  private time = 0;

  constructor(private readonly eye: Vec3) {
    this.position = { ...eye };
  }

  /** Turns the head by a mouse movement in pixels. It stays there until `letGo`. */
  look(dx: number, dy: number): void {
    this.held = true;
    this.drag.yaw = clamp(this.drag.yaw - dx * 0.0032, -FARTHEST_LOOK, FARTHEST_LOOK);
    this.drag.pitch = clamp(this.drag.pitch - dy * 0.0028, -0.75, 0.45);
  }

  /** Lets the eyes go back to the road. */
  letGo(): void {
    this.held = false;
  }

  /** Moves the seat, within what the runners allow. */
  adjust({ height, reach, fov }: SeatChange): void {
    this.seat.height = clamp(this.seat.height + height, -0.05, 0.045);
    this.seat.reach = clamp(this.seat.reach + reach, -0.09, 0.12);
    this.seat.fov = clamp(this.seat.fov + fov, -16, 12);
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

    if (!this.held) {
      const back = Math.exp(-5 * dt);
      this.drag.yaw *= back;
      this.drag.pitch *= back;
    }

    // The idle shake of a big V8 fades as the revs rise. Rough air and tarmac take over with speed.
    const t = this.time;
    const idle = state.running ? 0.00022 * Math.max(0, 1 - (state.rpm - 700) / 1400) : 0;
    const road = 0.00055 * smoothstep(4, 70, Math.abs(speed));
    const buzz = (a: number, b: number) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.7) * 0.4;

    // Turning or nodding moves the eyes around the top of the neck, which shifts near things against far ones.
    this.yaw = clamp(this.lean + this.glance + this.drag.yaw, -FARTHEST_LOOK, FARTHEST_LOOK);
    const nod = this.drag.pitch;
    const ahead = NECK.ahead * Math.cos(nod) - NECK.up * Math.sin(nod);
    const above = NECK.up * Math.cos(nod) + NECK.ahead * Math.sin(nod);

    const { eye, seat, position } = this;
    position.x = eye.x - ahead * Math.sin(this.yaw) + this.side.value + idle * buzz(71, 53);
    position.y = eye.y + above - NECK.up + seat.height + this.up.value + idle * buzz(83, 61) + road * buzz(39, 67);
    position.z = eye.z + NECK.ahead - ahead * Math.cos(this.yaw) + seat.reach - this.ahead.value;
    this.pitch = REST_PITCH - seat.height * 0.5 + this.ahead.value * -0.35 + road * 1.1 * buzz(33, 57) - Math.abs(this.glance) * 0.03 + this.drag.pitch - state.pitch * STEADY * Math.cos(this.glance);
    this.roll = -this.side.value * 0.55 + this.lean * 0.12 - state.roll * STEADY * Math.cos(this.glance);
    this.fov = Math.min(lerp(58, 65, smoothstep(12, 88, Math.abs(speed))) + seat.fov, DriverCamera.WIDEST);
  }

  /** Forgets all motion, for when the car is moved. */
  snap(): void {
    for (const sway of [this.ahead, this.side, this.up]) sway.value = 0;
    this.glance = this.lean = this.late = 0;
  }
}
