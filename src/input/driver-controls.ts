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

/**
 * How a person turns a wheel: briskly into the movement, never faster than arms allow, and settling at the end of it.
 * `eager` is in 1/s and `fastest` in rad/s. Letting it run back through the hands goes quicker than winding it on.
 */
const WIND_ON = { eager: 12, fastest: 6.4 };
const RUN_BACK = { eager: 9, fastest: 9.4 };
/** Arms and the wheel have weight: the most they speed up, in rad/s². */
const HEAVE = 95;
/** Steps for that movement, in seconds, whatever the frame rate. */
const STEER_STEP = 1 / 1000;
/** Close enough to where it was going to call it there, as a share of full lock. */
const ARRIVED = 2e-4;

/** Cornering a held key asks for, in m/s². Just under the grip limit, so keyboard drivers can hold a line. */
const KEY_CORNERING = 0.9 * 9.80665;

function pedal(position: number, pressed: boolean, pressRate: number, dt: number, releaseRate = PEDAL_RELEASE): number {
  return pressed ? moveToward(position, 1, pressRate * dt) : moveToward(position, 0, releaseRate * dt);
}

/** Turns on/off keys into the smooth pedal and steering movements of a person. */
export class DriverControls {
  private readonly inputs = createDriverInputs();
  /** How fast the wheel is turning, in full locks per second. */
  private steerRate = 0;

  constructor(private readonly car: CarSpec) {}

  update(dt: number, keys: DriveKeys, speed: number): DriverInputs {
    const { inputs } = this;
    inputs.throttle = pedal(inputs.throttle, keys.forward, THROTTLE_PRESS, dt);
    inputs.brake = pedal(inputs.brake, keys.back, BRAKE_PRESS, dt);
    inputs.clutch = pedal(inputs.clutch, keys.clutch, CLUTCH_PRESS, dt, CLUTCH_RELEASE);

    this.turnWheel(dt, (Number(keys.right) - Number(keys.left)) * this.steeringReach(speed));
    return inputs;
  }

  private turnWheel(dt: number, wanted: number): void {
    const { inputs, car } = this;
    const steps = Math.ceil(dt / STEER_STEP);
    for (let i = 0; i < steps; i++) {
      const back = Math.abs(wanted) < Math.abs(inputs.steer) || wanted * inputs.steer < 0;
      const { eager, fastest } = back ? RUN_BACK : WIND_ON;
      const limit = fastest / car.steeringLock;
      const heave = HEAVE / car.steeringLock;
      this.steerRate += clamp(eager * eager * (wanted - inputs.steer) - 2 * eager * this.steerRate, -heave, heave) * (dt / steps);
      this.steerRate = clamp(this.steerRate, -limit, limit);
      inputs.steer += this.steerRate * (dt / steps);
    }
    if (Math.abs(wanted - inputs.steer) < ARRIVED && Math.abs(this.steerRate) < ARRIVED * 20) {
      inputs.steer = wanted;
      this.steerRate = 0;
    }
  }

  /** Share of full lock that a held key asks for: all of it when parking, a few degrees on the highway. */
  private steeringReach(speed: number): number {
    const { car } = this;
    const pace = Math.max(Math.abs(speed), 1);
    const angle = Math.atan(KEY_CORNERING * (car.wheelbase / (pace * pace) + car.understeer));
    return clamp((angle * car.steeringRatio) / car.steeringLock, 0, 1);
  }
}
