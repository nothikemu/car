import { clamp, moveToward } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import { createDriverInputs, type DriverInputs } from '../sim/driver-inputs';

export interface DriveKeys {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  clutch: boolean;
}

/** Pedal travel per second. */
const THROTTLE_PRESS = 3.5;
const BRAKE_PRESS = 4;
const PEDAL_RELEASE = 9;
const CLUTCH_PRESS = 9;
/** Slow enough to feel the clutch bite when pulling away. */
const CLUTCH_RELEASE = 1.6;

/** Seconds from center to as far as the key asks for, and how much faster the wheel comes back. */
const STEER_TIME = 0.5;
const RETURN_FACTOR = 1.6;

/** Cornering a held key asks for, in m/s². Just under the grip limit, so keyboard drivers can hold a line. */
const KEY_CORNERING = 0.9 * 9.80665;

function pedal(position: number, pressed: boolean, pressRate: number, dt: number, releaseRate = PEDAL_RELEASE): number {
  return pressed ? moveToward(position, 1, pressRate * dt) : moveToward(position, 0, releaseRate * dt);
}

/** Turns on/off keys into the smooth pedal and steering movements of a person. */
export class DriverControls {
  private readonly inputs = createDriverInputs();

  constructor(private readonly car: CarSpec) {}

  update(dt: number, keys: DriveKeys, speed: number): DriverInputs {
    const { inputs } = this;
    inputs.throttle = pedal(inputs.throttle, keys.forward, THROTTLE_PRESS, dt);
    inputs.brake = pedal(inputs.brake, keys.back, BRAKE_PRESS, dt);
    inputs.clutch = pedal(inputs.clutch, keys.clutch, CLUTCH_PRESS, dt, CLUTCH_RELEASE);

    const reach = this.steeringReach(speed);
    const wanted = (Number(keys.right) - Number(keys.left)) * reach;
    const returning = Math.abs(wanted) < Math.abs(inputs.steer) || wanted * inputs.steer < 0;
    const rate = (Math.max(reach, Math.abs(inputs.steer)) / STEER_TIME) * (returning ? RETURN_FACTOR : 1);
    inputs.steer = moveToward(inputs.steer, wanted, rate * dt);
    return inputs;
  }

  /** Share of full lock that a held key asks for: all of it when parking, a few degrees on the highway. */
  private steeringReach(speed: number): number {
    const { car } = this;
    const pace = Math.max(Math.abs(speed), 1);
    const angle = Math.atan(KEY_CORNERING * (car.wheelbase / (pace * pace) + car.understeer));
    return clamp((angle * car.steeringRatio) / car.steeringLock, 0, 1);
  }
}
