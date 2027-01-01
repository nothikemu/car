import { clamp, lerp, moveToward, smoothstep } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import { createDriverInputs, type DriverInputs } from '../sim/driver-inputs';
import type { VehicleState } from '../sim/vehicle-state';

/** What the player asks for right now, on keys (all or nothing) or on a stick and triggers (anything between). */
export interface Wishes extends DriverInputs {
  /** Comes from triggers, which already move at the speed of a finger. */
  analog: boolean;
  /** Comes from a real steering wheel. The car's turns just as far. */
  direct: boolean;
}

export const createWishes = (): Wishes => ({ ...createDriverInputs(), analog: false, direct: false });

/** Pedal travel per second. */
const THROTTLE_PRESS = 3.5;
const BRAKE_PRESS = 4;
const PEDAL_RELEASE = 9;
const TRIGGER = 14;
const HANDBRAKE_PULL = 8;
const CLUTCH_PRESS = 9;
/** Slow enough to feel the clutch bite when pulling away. */
const CLUTCH_RELEASE = 1.6;

/**
 * How a person turns a wheel: briskly into the movement, never faster than arms allow, and settling at the end of it.
 * `eager` is in 1/s and `fastest` in rad/s. Letting it run back through the hands goes quicker than winding it on, and
 * in a slide the front wheels pull it around by themselves.
 */
const WIND_ON = { eager: 12, fastest: 6.4 };
const RUN_BACK = { eager: 9, fastest: 9.4 };
const SLIDING = { eager: 15, fastest: 15 };
/** On the open road hands wind the wheel on more calmly, so that a short tap is a small correction: a share, and between which speeds in m/s. */
const CALM_HANDS = { share: 0.55, from: 24, to: 52 };
/** Arms and the wheel have weight: the most they speed up, in rad/s². */
const HEAVE = 95;
const SLIDING_HEAVE = 190;
/** Steps for that movement, in seconds, whatever the frame rate. */
const STEER_STEP = 1 / 1000;
/** Close enough to where it was going to call it there, as a share of full lock. */
const ARRIVED = 2e-4;

/** Share of the front tires' best slip that a held key asks for: nearly all their grip in town, calmer at top speed. */
const KEY_SLIP = { slow: 0.85, fast: 0.45 };
const SLOW = 20;
const FAST = 75;
/** Between these speeds in m/s steering goes from parking, where a key means full lock, to driving. */
const PARKING = 2;
const DRIVING = 5;
/** Slip of the rear tires, in multiples of their best, between which the car counts as sliding. */
const SLIDE_FROM = 1;
const SLIDE_TO = 1.9;
/** How far the tail hangs out in a fast corner without anyone calling it a slide, in radians. */
const CORNERING_SLIDE = 0.07;
/** The slide that a held key into the corner asks for, in radians: as far as the front wheels can still follow. */
const DRIFT = 0.5;
/** How hard the front wheels work toward it, and against the car swinging, in slip per radian and per rad/s. */
const DRIFT_PULL = 0.9;
const DRIFT_CALM = 0.46;
/** Most slip they use for that, in multiples of their best. */
const DRIFT_SLIP = 1.15;
/** With no key held the wheel works against turning that nobody asked for, in radians per rad/s. */
const STRAIGHTEN = 0.1;
/** Without help a held key asks for this much cornering, in m/s², on a road at the car's present speed. */
const PLAIN_CORNERING = 9.4;
const PLAIN_SLIP = 0.04;

/** Turns keys or sticks into the smooth pedal and steering movements of a person. */
export class DriverControls {
  /** Steer into slides, and never past what the front tires can use. */
  helping = true;
  private readonly inputs = createDriverInputs();
  /** How fast the wheel is turning, in full locks per second. */
  private steerRate = 0;

  /** `car` can be replaced when the player changes cars. */
  constructor(public car: CarSpec) {}

  update(dt: number, wishes: Wishes, state: VehicleState): DriverInputs {
    const { inputs } = this;
    const rate = (press: number) => (wishes.analog ? TRIGGER : press);
    inputs.throttle = follow(inputs.throttle, wishes.throttle, rate(THROTTLE_PRESS), rate(PEDAL_RELEASE), dt);
    inputs.brake = follow(inputs.brake, wishes.brake, rate(BRAKE_PRESS), rate(PEDAL_RELEASE), dt);
    inputs.handbrake = follow(inputs.handbrake, wishes.handbrake, HANDBRAKE_PULL, HANDBRAKE_PULL, dt);
    inputs.clutch = follow(inputs.clutch, wishes.clutch, CLUTCH_PRESS, CLUTCH_RELEASE, dt);
    if (wishes.direct) [inputs.steer, this.steerRate] = [clamp(wishes.steer, -1, 1), 0];
    else this.turnWheel(dt, clamp(wishes.steer, -1, 1), state);
    return inputs;
  }

  private turnWheel(dt: number, wish: number, state: VehicleState): void {
    const { inputs, car } = this;
    const { angle, sliding } = this.helping ? this.helpedAngle(wish, state) : { angle: wish * this.plainReach(state.speed), sliding: 0 };
    const wanted = clamp((angle * car.steeringRatio) / car.steeringLock, -1, 1);

    const steps = Math.ceil(dt / STEER_STEP);
    for (let i = 0; i < steps; i++) {
      const back = Math.abs(wanted) < Math.abs(inputs.steer) || wanted * inputs.steer < 0;
      const hands = back ? RUN_BACK : WIND_ON;
      const calm = back ? 1 : lerp(1, CALM_HANDS.share, smoothstep(CALM_HANDS.from, CALM_HANDS.to, Math.abs(state.speed)));
      const eager = hands.eager * calm + (SLIDING.eager - hands.eager * calm) * sliding;
      const limit = (hands.fastest + (SLIDING.fastest - hands.fastest) * sliding) / car.steeringLock;
      const heave = (HEAVE + (SLIDING_HEAVE - HEAVE) * sliding) / car.steeringLock;
      this.steerRate += clamp(eager * eager * (wanted - inputs.steer) - 2 * eager * this.steerRate, -heave, heave) * (dt / steps);
      this.steerRate = clamp(this.steerRate, -limit, limit);
      inputs.steer += this.steerRate * (dt / steps);
    }
    if (Math.abs(wanted - inputs.steer) < ARRIVED && Math.abs(this.steerRate) < ARRIVED * 20) {
      inputs.steer = wanted;
      this.steerRate = 0;
    }
  }

  /**
   * Where a good driver would point the front wheels, in radians to the right. They look along the way the front of the
   * car is moving, plus as much as its tires can use. Once the car slides, looking along the way it moves is what
   * catches it, and that happens without being asked.
   */
  private helpedAngle(wish: number, state: VehicleState): { angle: number; sliding: number } {
    const { speed, sideways, yawRate, accelRight, wheels } = state;
    const { car } = this;
    const lock = car.steeringLock / car.steeringRatio;
    const driving = smoothstep(PARKING, DRIVING, speed);
    if (driving === 0) return { angle: wish * this.plainReach(speed), sliding: 0 };

    const half = car.wheelbase / 2;
    const front = Math.atan2(sideways - yawRate * half, speed);
    const rear = Math.atan2(sideways + yawRate * half, speed);
    const sliding = driving * smoothstep(SLIDE_FROM, SLIDE_TO, Math.abs(rear) / (car.tires.rear.peakAcross * Math.max(wheels[2].giving, wheels[3].giving)));

    const share = lerp(KEY_SLIP.slow, KEY_SLIP.fast, smoothstep(SLOW, FAST, speed));
    const best = Math.atan(car.tires.front.peakAcross * Math.max(wheels[0].giving, wheels[1].giving));
    const steady = yawRate * STRAIGHTEN * (1 - Math.min(Math.abs(wish) * 4, 1));
    const gripping = front * Math.abs(wish) + wish * best * share + steady;

    // How far the nose points to the right of the way the car goes, and how fast that grows.
    const out = -Math.atan2(sideways, speed);
    const swing = -yawRate - accelRight / Math.max(speed, 4);
    // In a slide that is meant, the key says how deep it should be. Out of any other the car is steered straight again.
    const work = clamp(DRIFT_PULL * (wish * (state.meant ? DRIFT : CORNERING_SLIDE) - out) - DRIFT_CALM * swing, -DRIFT_SLIP * best, DRIFT_SLIP * best);
    const angle = lerp(gripping, front + work, sliding);
    return { angle: clamp(wish * lock + (angle - wish * lock) * driving, -lock, lock), sliding };
  }

  /** Angle of the front wheels at full wish without help: full lock when parking, a few degrees on the highway. */
  private plainReach(speed: number): number {
    const { car } = this;
    const pace = Math.max(Math.abs(speed), 1);
    return Math.min(Math.atan((PLAIN_CORNERING * car.wheelbase) / (pace * pace) + PLAIN_SLIP), car.steeringLock / car.steeringRatio);
  }
}

function follow(position: number, wanted: number, press: number, release: number, dt: number): number {
  return moveToward(position, wanted, (wanted > position ? press : release) * dt);
}
