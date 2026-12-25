import { followRamp, headingOf, lerp, smoothstep, wrapAngle, type Vec3 } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';

const DISTANCE = 6.1;
const HEIGHT = 1.62;
const LOOK_AHEAD = 4;
const LOOK_HEIGHT = 0.95;

/** How quickly the view swings around behind the car, per second. The lag shows the car nosing into a bend. */
const YAW_RATE = 4.5;
/** Meters the camera falls back per m/s² of acceleration, and how quickly. */
const ACCEL_PULL = 0.035;
const ACCEL_RATE = 2.5;
/** How quickly it takes up the slope of the road, per second, and how far it keeps from the ground, in meters. */
const CLIMB_RATE = 3.2;
const CLEARANCE = 0.55;

const FOV_SLOW = 48;
/** Vertical field of view at full speed, in degrees. Never wider than this. */
export const WIDEST_FOV = 62;

/** Below this width-to-height ratio the view opens up, so a narrow window does not crop the car. */
const NARROW = 1.4;
const TALLEST_FOV = 100;

/** Vertical field of view for a window of the given shape. */
export function fitFov(fov: number, aspect: number): number {
  if (aspect >= NARROW) return fov;
  const half = Math.atan((Math.tan((fov * Math.PI) / 360) * NARROW) / aspect);
  return Math.min((half * 360) / Math.PI, TALLEST_FOV);
}

/** Rise per meter of the ground that the car stands on, along the way it points. */
function climbOf({ slope, orientation }: VehicleState): number {
  const heading = headingOf(orientation);
  return (slope.x * Math.sin(heading) + slope.z * Math.cos(heading)) / Math.max(slope.y, 0.3);
}

/**
 * Follows the car from behind. Only the direction lags. The distance is rigid apart from a small pull under
 * acceleration, so high speed adds no rubber-banding. Positions are in world meters.
 */
export class ChaseCamera {
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly target: Vec3 = { x: 0, y: 0, z: 0 };
  /** Vertical field of view in degrees. */
  fov = FOV_SLOW;

  private heading = 0;
  private carHeading = 0;
  private pull = 0;
  private carAccel = 0;
  /** Rise of the road per meter, as the camera has it and as the car has it. */
  private climb = 0;
  private carClimb = 0;

  /** `groundAt` tells how high the ground is, so that the camera stays above it. */
  constructor(private readonly groundAt: (x: number, z: number, near: number) => number = () => -Infinity) {}

  /** Jumps straight to its resting place behind the car. */
  snap(state: VehicleState): void {
    this.heading = this.carHeading = headingOf(state.orientation);
    this.pull = this.carAccel = state.accelForward;
    this.climb = this.carClimb = climbOf(state);
    this.place(state);
  }

  update(dt: number, state: VehicleState): void {
    const carHeading = this.carHeading + wrapAngle(headingOf(state.orientation) - this.carHeading);
    this.heading = followRamp(this.heading, this.carHeading, carHeading, YAW_RATE, dt);
    this.carHeading = carHeading;

    this.pull = followRamp(this.pull, this.carAccel, state.accelForward, ACCEL_RATE, dt);
    this.carAccel = state.accelForward;

    const climb = climbOf(state);
    this.climb = followRamp(this.climb, this.carClimb, climb, CLIMB_RATE, dt);
    this.carClimb = climb;

    this.place(state);
  }

  private place(state: VehicleState): void {
    const { x, y, z } = state.position;
    const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
    const back = DISTANCE + this.pull * ACCEL_PULL;

    this.position.x = x + sin * back;
    this.position.y = Math.max(y + HEIGHT - this.climb * back, this.groundAt(x + sin * back, z + cos * back, y + HEIGHT) + CLEARANCE);
    this.position.z = z + cos * back;
    this.target.x = x - sin * LOOK_AHEAD;
    this.target.y = y + LOOK_HEIGHT + this.climb * LOOK_AHEAD;
    this.target.z = z - cos * LOOK_AHEAD;
    this.fov = lerp(FOV_SLOW, WIDEST_FOV, smoothstep(5, 90, Math.abs(state.speed)));
  }
}
