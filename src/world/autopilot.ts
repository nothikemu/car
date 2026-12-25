import { clamp, headingOf } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import type { DriverInputs } from '../sim/driver-inputs';
import type { VehicleState } from '../sim/vehicle-state';
import type { Road } from './island/road';

/** Cornering and braking the autopilot plans for, in m/s². */
const CORNERING = 7.6;
const BRAKING = 4;
/** Extra angle the front tires need for each m/s² of cornering, in radians. */
const SLIP = 0.0034;

/** How far ahead it checks for bends, in meters. */
const HORIZON = [0, 6, 14, 25, 40, 60, 85, 120, 170, 230, 300, 380];

/** Drives along a road by steering toward a point on it a little way ahead. Used by the benchmark and in tests. */
export class Autopilot {
  private s: number | undefined;
  private road: Road | undefined;

  constructor(private readonly car: CarSpec) {}

  /** Forget where the car was. Call this after moving it by hand. */
  reset(): void {
    this.s = undefined;
  }

  /** `lateral` is how far right of the road's middle to drive. Goes the way the road runs. */
  drive(state: VehicleState, road: Road, lateral: number, targetSpeed: number, out: DriverInputs): DriverInputs {
    if (road !== this.road) this.reset();
    this.road = road;
    const { car } = this;
    const heading = headingOf(state.orientation);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    // Aim from the rear axle: it follows the car's heading, so the arc through the aim point is the true path.
    const rearX = state.position.x + (sin * car.wheelbase) / 2;
    const rearZ = state.position.z + (cos * car.wheelbase) / 2;
    const speed = Math.max(state.speed, 0);

    const here = road.project(rearX, rearZ, this.s).s;
    this.s = here;

    const aim = road.offsetAt(here + clamp(speed * 0.5, 6.5, 50), lateral);
    const [dx, dz] = [aim.x - rearX, aim.z - rearZ];
    const left = -dx * cos + dz * sin;
    const curvature = (2 * left) / (dx * dx + dz * dz);
    const angle = Math.atan(curvature * car.wheelbase) + SLIP * curvature * speed * speed;
    out.steer = clamp((-angle * car.steeringRatio) / car.steeringLock, -1, 1);

    const over = speed - Math.min(targetSpeed, this.safeSpeed(road, here));
    const done = !road.record.closed && road.length - here < 13;
    out.throttle = done ? 0 : clamp(0.25 - over * 0.4, 0, 1);
    out.brake = done ? 0.6 : clamp((over - 0.7) * 0.18, 0, 1);
    out.handbrake = out.clutch = 0;
    return out;
  }

  /** The highest speed from which the car can still slow for every bend within the horizon. */
  private safeSpeed(road: Road, s: number): number {
    let limit = Infinity;
    for (const ahead of HORIZON) {
      const bend = Math.abs(road.pointAt(s + ahead).curvature);
      limit = Math.min(limit, CORNERING / Math.max(bend, 1e-6) + 2 * BRAKING * ahead);
    }
    // Where the road ends, so does the drive.
    if (!road.record.closed) limit = Math.min(limit, 2 * BRAKING * Math.max(road.length - s - 12, 0));
    return Math.sqrt(limit);
  }
}
