import { clamp, moveToward, quatFromHeading } from '../core/math';
import type { CarSpec } from './car-spec';
import type { DriverInputs } from './driver-inputs';
import { copyVehicleState, createVehicleState, type VehicleState } from './vehicle-state';

const G = 9.80665;
const AIR_DENSITY = 1.2;

/** Grip caps in g. Milestone 3's tire model replaces them. */
const DRIVE_GRIP = 0.95;
const BRAKE_GRIP = 1.1;
const CORNER_GRIP = 1.0;

/** Speed at which the car needs twice the steering angle it would need at a crawl. */
const CHARACTERISTIC_SPEED = 32;
/** How quickly the car takes up a new turning rate, in seconds. */
const YAW_LAG = 0.1;

const REVERSE_DELAY = 0.35;
const REVERSE_GRIP = 0.35;
const REVERSE_TOP_SPEED = 12;

/**
 * Milestone 1's stand-in for the car: enough to drive around, with believable speed and grip, and nothing more.
 * Milestone 2 replaces the drive force with a powertrain, Milestone 3 the rest with tires and suspension.
 */
export class PlaceholderVehicle {
  readonly state: VehicleState = createVehicleState();

  /** Ground position of the middle of the rear axle, which always moves straight along the car's heading. */
  private rearX = 0;
  private rearZ = 0;
  private heading = 0;
  private direction: 1 | -1 = 1;
  private stoppedOnBrake = 0;

  constructor(readonly car: CarSpec) {
    this.reset(0, 0, 0);
  }

  reset(x: number, z: number, heading: number, speed = 0): void {
    copyVehicleState(this.state, createVehicleState());
    this.heading = heading;
    this.direction = 1;
    this.stoppedOnBrake = 0;
    this.rearX = x + (Math.sin(heading) * this.car.wheelbase) / 2;
    this.rearZ = z + (Math.cos(heading) * this.car.wheelbase) / 2;
    this.state.speed = speed;
    this.place(x, z);
  }

  step(dt: number, inputs: DriverInputs): void {
    const throttle = clamp(inputs.throttle, 0, 1);
    const brake = clamp(inputs.brake, 0, 1);

    this.chooseDirection(dt, throttle, brake);
    const forward = this.direction === 1;
    this.changeSpeed(dt, forward ? throttle : brake, forward ? brake : throttle);
    this.turn(dt, clamp(inputs.steer, -1, 1));
    this.move(dt);
  }

  /** Holding the brake at a standstill selects reverse, and then the pedals swap roles until the car drives off. */
  private chooseDirection(dt: number, throttle: number, brake: number): void {
    const stopped = Math.abs(this.state.speed) < 0.05;
    if (this.direction === 1) {
      this.stoppedOnBrake = stopped && brake > 0.5 && throttle < 0.05 ? this.stoppedOnBrake + dt : 0;
      if (this.stoppedOnBrake > REVERSE_DELAY) this.direction = -1;
    } else if (throttle > 0.05 && stopped) {
      this.direction = 1;
      this.stoppedOnBrake = 0;
    }
  }

  private changeSpeed(dt: number, drive: number, slow: number): void {
    const { car, state } = this;
    const before = state.speed;
    const pace = Math.abs(before);

    let push: number;
    if (this.direction === 1) {
      push = Math.min(DRIVE_GRIP * G * car.massKg, (car.powerW * car.drivelineEfficiency) / Math.max(pace, 1));
    } else {
      push = -REVERSE_GRIP * G * car.massKg * clamp((REVERSE_TOP_SPEED - pace) / 2, 0, 1);
    }

    const drag = 0.5 * AIR_DENSITY * car.dragArea * pace * pace;
    const rolling = car.rollingResistance * car.massKg * G;
    const resisting = (drag + rolling) / car.massKg + slow * BRAKE_GRIP * G;

    // Resistance can stop the car but never push it, so it moves the speed toward zero and no further.
    state.speed = moveToward(before + ((drive * push) / car.massKg) * dt, 0, resisting * dt);
    state.accelForward = (state.speed - before) / dt;
  }

  private turn(dt: number, steer: number): void {
    const { car, state } = this;
    const v = state.speed;

    state.steeringWheel = -steer * car.steeringLock;
    const angle = state.steeringWheel / car.steeringRatio;

    const sharpness = 1 + (v / CHARACTERISTIC_SPEED) ** 2;
    const wanted = (v * Math.tan(angle)) / (car.wheelbase * sharpness);
    const most = (CORNER_GRIP * G) / Math.max(Math.abs(v), 0.1);

    state.yawRate += (wanted - state.yawRate) * (1 - Math.exp(-dt / YAW_LAG));
    state.yawRate = clamp(state.yawRate, -most, most);
    state.accelRight = -v * state.yawRate;
  }

  private move(dt: number): void {
    const { car, state } = this;
    const v = state.speed;
    const r = state.yawRate;

    const middle = this.heading + (r * dt) / 2;
    this.rearX -= Math.sin(middle) * v * dt;
    this.rearZ -= Math.cos(middle) * v * dt;
    this.heading += r * dt;

    const half = car.wheelbase / 2;
    this.place(this.rearX - Math.sin(this.heading) * half, this.rearZ - Math.cos(this.heading) * half);

    const angle = state.steeringWheel / car.steeringRatio;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const side = i % 2 === 0 ? -1 : 1;
      const right = (side * (front ? car.trackFront : car.trackRear)) / 2;
      const steer = front ? angle : 0;
      // Speed of the ground under this wheel, along the direction the wheel points.
      const rolling = (v + r * right) * Math.cos(steer) + (front ? r * car.wheelbase : 0) * Math.sin(steer);
      const wheel = state.wheels[i]!;
      wheel.steer = steer;
      wheel.spin += (rolling / (front ? car.tireRadiusFront : car.tireRadiusRear)) * dt;
    }
  }

  private place(x: number, z: number): void {
    this.state.position.x = x;
    this.state.position.y = 0;
    this.state.position.z = z;
    quatFromHeading(this.state.orientation, this.heading);
  }
}
