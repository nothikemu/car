import { clamp, headingOf } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import type { DriverInputs } from '../sim/driver-inputs';
import type { VehicleState } from '../sim/vehicle-state';
import { laneCenter } from './highway';
import type { RoadPath } from './road-path';

/** Cornering and braking the autopilot plans for, in m/s². */
const CORNERING = 8.2;
const BRAKING = 4;
/** Extra angle the front tires need for each m/s² of cornering, in radians. */
const SLIP = 0.0034;

/** How far ahead it checks for bends, in meters. */
const HORIZON = [0, 25, 50, 80, 120, 170, 230, 300, 380];

/** Drives along a lane by steering toward a point on it a little way ahead. Used by the benchmark and in tests. */
export class Autopilot {
  private s: number | undefined;

  constructor(
    private readonly path: RoadPath,
    private readonly car: CarSpec,
  ) {}

  /** Forget where the car was. Call this after moving it by hand. */
  reset(): void {
    this.s = undefined;
  }

  drive(state: VehicleState, lane: number, targetSpeed: number, out: DriverInputs): DriverInputs {
    const { car } = this;
    const heading = headingOf(state.orientation);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    // Aim from the rear axle: it follows the car's heading exactly, so the arc through the aim point is the true path.
    const rearX = state.position.x + (sin * car.wheelbase) / 2;
    const rearZ = state.position.z + (cos * car.wheelbase) / 2;
    const speed = Math.max(state.speed, 0);

    const here = this.path.project(rearX, rearZ, this.s).s;
    this.s = here;

    const aim = this.path.offsetAt(here + clamp(speed * 0.55, 8, 50), laneCenter(lane));
    const [dx, dz] = [aim.x - rearX, aim.z - rearZ];
    const left = -dx * cos + dz * sin;
    const curvature = (2 * left) / (dx * dx + dz * dz);
    const angle = Math.atan(curvature * car.wheelbase) + SLIP * curvature * speed * speed;
    out.steer = clamp((-angle * car.steeringRatio) / car.steeringLock, -1, 1);

    const over = speed - Math.min(targetSpeed, this.safeSpeed(here));
    out.throttle = clamp(0.25 - over * 0.4, 0, 1);
    out.brake = clamp((over - 1) * 0.15, 0, 1);
    return out;
  }

  /** The highest speed from which the car can still slow for every bend within the horizon. */
  private safeSpeed(s: number): number {
    let limit = Infinity;
    for (const ahead of HORIZON) {
      const bend = Math.abs(this.path.pointAt(s + ahead).curvature);
      const cornerSpeedSquared = CORNERING / Math.max(bend, 1e-6);
      limit = Math.min(limit, cornerSpeedSquared + 2 * BRAKING * ahead);
    }
    return Math.sqrt(limit);
  }
}
