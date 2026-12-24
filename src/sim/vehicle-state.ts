import { blendQuat, lerp, type Quat, type Vec3 } from '../core/math';

export interface WheelState {
  /** Road wheel angle in radians, positive to the left. */
  steer: number;
  /** Total rotation in radians, growing as the car rolls forward. */
  spin: number;
  /** Suspension movement in meters from ride height, positive when compressed. */
  travel: number;
}

/**
 * Everything the outside world may know about the car at one instant. The renderer, camera and gauges read this and
 * nothing else, so the physics behind it can be replaced without touching them.
 */
export interface VehicleState {
  /** Point on the ground midway between the axles, on the centerline. */
  position: Vec3;
  orientation: Quat;
  /** Forward speed in m/s, negative in reverse. */
  speed: number;
  /** Rotation rate about the vertical in rad/s, positive to the left. */
  yawRate: number;
  /** Accelerations in m/s², along the car's nose and to its right. */
  accelForward: number;
  accelRight: number;
  /** Steering wheel rotation in radians, positive to the left. */
  steeringWheel: number;
  /** How hard the brakes are applied, 0 to 1. */
  brake: number;
  /** Front left, front right, rear left, rear right. */
  wheels: [WheelState, WheelState, WheelState, WheelState];
}

const wheel = (): WheelState => ({ steer: 0, spin: 0, travel: 0 });

export function createVehicleState(): VehicleState {
  return {
    position: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    speed: 0,
    yawRate: 0,
    accelForward: 0,
    accelRight: 0,
    steeringWheel: 0,
    brake: 0,
    wheels: [wheel(), wheel(), wheel(), wheel()],
  };
}

export function copyVehicleState(out: VehicleState, from: VehicleState): VehicleState {
  Object.assign(out.position, from.position);
  Object.assign(out.orientation, from.orientation);
  out.speed = from.speed;
  out.yawRate = from.yawRate;
  out.accelForward = from.accelForward;
  out.accelRight = from.accelRight;
  out.steeringWheel = from.steeringWheel;
  out.brake = from.brake;
  for (let i = 0; i < 4; i++) Object.assign(out.wheels[i]!, from.wheels[i]!);
  return out;
}

/** The state a fraction `t` of the way from `a` to `b`. Used to draw between two physics steps. */
export function blendVehicleState(out: VehicleState, a: VehicleState, b: VehicleState, t: number): VehicleState {
  out.position.x = lerp(a.position.x, b.position.x, t);
  out.position.y = lerp(a.position.y, b.position.y, t);
  out.position.z = lerp(a.position.z, b.position.z, t);
  blendQuat(out.orientation, a.orientation, b.orientation, t);
  out.speed = lerp(a.speed, b.speed, t);
  out.yawRate = lerp(a.yawRate, b.yawRate, t);
  out.accelForward = lerp(a.accelForward, b.accelForward, t);
  out.accelRight = lerp(a.accelRight, b.accelRight, t);
  out.steeringWheel = lerp(a.steeringWheel, b.steeringWheel, t);
  out.brake = lerp(a.brake, b.brake, t);
  for (let i = 0; i < 4; i++) {
    const [w, wa, wb] = [out.wheels[i]!, a.wheels[i]!, b.wheels[i]!];
    w.steer = lerp(wa.steer, wb.steer, t);
    w.spin = lerp(wa.spin, wb.spin, t);
    w.travel = lerp(wa.travel, wb.travel, t);
  }
  return out;
}
