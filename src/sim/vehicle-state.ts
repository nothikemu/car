import { blendQuat, lerp, type Quat, type Vec3 } from '../core/math';
import type { ShiftMode, ShiftProgress } from './gearbox';

export interface WheelState {
  /** Road wheel angle in radians, positive to the left. */
  steer: number;
  /** Total rotation in radians, growing as the car rolls forward. */
  spin: number;
  /** Suspension movement in meters from ride height, positive when compressed. */
  travel: number;
  /** Force pressing the tire on the ground, in newtons. Zero in the air. */
  load: number;
  /** How far into its grip the tire is: 1 is the peak, more is sliding. */
  slip: number;
  /** Dust, spray or grass the ground under it gives off, 0 to 1. */
  loose: number;
  /** How much more the ground lets a tire slip before it grips best, compared to a road. */
  giving: number;
}

/**
 * Everything the outside world may know about the car at one instant. The renderer, camera and gauges read this and
 * nothing else, so the physics behind it can be replaced without touching them.
 */
export interface VehicleState {
  /** Point on the ground midway between the axles, on the centerline. */
  position: Vec3;
  orientation: Quat;
  /** Which way is straight out of the ground that the car stands on. */
  slope: Vec3;
  /** Forward speed in m/s, negative in reverse. */
  speed: number;
  /** Speed to the car's right in m/s: how much it slides. */
  sideways: number;
  /** Rotation rate about the vertical in rad/s, positive to the left. */
  yawRate: number;
  /** What the driver feels pushing the car, in m/s², along its nose and to its right. */
  accelForward: number;
  accelRight: number;
  /** Lean of the body against the road in radians: nose up, and right side up. Already part of `orientation`. */
  pitch: number;
  roll: number;
  /** Steering wheel rotation in radians, positive to the left. */
  steeringWheel: number;
  /** How hard the brakes are applied, 0 to 1. */
  brake: number;
  handbrake: number;
  /** How far down the driver's foot has the accelerator, 0 to 1. */
  accelerator: number;
  /** Front left, front right, rear left, rear right. */
  wheels: [WheelState, WheelState, WheelState, WheelState];

  /** Crankshaft speed. */
  rpm: number;
  /** Throttle plate opening, 0 to 1. Follows the pedal, the idle control and rev-matching blips. */
  throttle: number;
  /** Clutch pedal, 0 up to 1 down, whoever presses it. */
  clutch: number;
  /** Manifold pressure in bar above the air outside. Negative is vacuum. */
  boost: number;
  /** Turbo shaft speed, 0 to about 1. */
  turboSpeed: number;
  /** Crankshaft torque in newton meters. */
  torque: number;
  /** In degrees Celsius. */
  coolant: number;
  oil: number;
  /** In bar. */
  oilPressure: number;
  /** Share of a full tank. */
  fuel: number;
  /** Meters driven since the last reset. */
  trip: number;
  /** How hard the blow-off valve is venting, 0 to 1. */
  blowOff: number;
  /** Strength of the last knock in the driveline, 0 to 1. */
  clunk: number;
  /** Strength of the last hit against something solid, 0 to 1. Fades within half a second. */
  hit: number;
  /** How hard the body scrapes along something right now, 0 to 1. */
  rub: number;
  /** 1 is a sound engine, 0 a dead one. */
  health: number;

  /** Engaged gear: 1 to 6, 0 for neutral, -1 for reverse. */
  gear: number;
  shift: ShiftProgress;
  mode: ShiftMode;
  running: boolean;
  cranking: boolean;
  /** The rev limiter is cutting fuel. */
  limiting: boolean;
  /** Traction control is holding the engine back. */
  traction: boolean;
  /** A slide is what the driver wants: they pulled the handbrake for it, or switched off what would prevent it. */
  meant: boolean;
  /** A shift was just refused, or the gears ground. */
  refused: boolean;
}

/** Values that change smoothly and can be blended between two physics steps. */
const SMOOTH = [
  'speed',
  'sideways',
  'yawRate',
  'accelForward',
  'accelRight',
  'pitch',
  'roll',
  'steeringWheel',
  'brake',
  'handbrake',
  'accelerator',
  'rpm',
  'throttle',
  'clutch',
  'boost',
  'turboSpeed',
  'torque',
  'coolant',
  'oil',
  'oilPressure',
  'fuel',
  'trip',
  'blowOff',
  'clunk',
  'hit',
  'rub',
  'health',
] as const satisfies readonly (keyof VehicleState)[];

/** Values that jump. A blend takes them from the newer state. */
const SUDDEN = ['gear', 'mode', 'running', 'cranking', 'limiting', 'traction', 'meant', 'refused'] as const satisfies readonly (keyof VehicleState)[];

const wheel = (): WheelState => ({ steer: 0, spin: 0, travel: 0, load: 0, slip: 0, loose: 0, giving: 1 });

export function createVehicleState(): VehicleState {
  return {
    position: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    slope: { x: 0, y: 1, z: 0 },
    speed: 0,
    sideways: 0,
    yawRate: 0,
    accelForward: 0,
    accelRight: 0,
    pitch: 0,
    roll: 0,
    steeringWheel: 0,
    brake: 0,
    handbrake: 0,
    accelerator: 0,
    wheels: [wheel(), wheel(), wheel(), wheel()],
    rpm: 0,
    throttle: 0,
    clutch: 0,
    boost: 0,
    turboSpeed: 0,
    torque: 0,
    coolant: 20,
    oil: 20,
    oilPressure: 0,
    fuel: 0,
    trip: 0,
    blowOff: 0,
    clunk: 0,
    hit: 0,
    rub: 0,
    health: 1,
    gear: 0,
    shift: { active: false, from: 0, to: 0, progress: 0, lever: 1, asked: false },
    mode: 'automatic',
    running: false,
    cranking: false,
    limiting: false,
    traction: false,
    meant: false,
    refused: false,
  };
}

export function copyVehicleState(out: VehicleState, from: VehicleState): VehicleState {
  const { position, orientation, slope, wheels, shift } = out;
  Object.assign(out, from, { position, orientation, slope, wheels, shift });
  Object.assign(position, from.position);
  Object.assign(slope, from.slope);
  Object.assign(orientation, from.orientation);
  Object.assign(shift, from.shift);
  for (let i = 0; i < 4; i++) Object.assign(wheels[i]!, from.wheels[i]!);
  return out;
}

/** The state a fraction `t` of the way from `a` to `b`. Used to draw between two physics steps. */
export function blendVehicleState(out: VehicleState, a: VehicleState, b: VehicleState, t: number): VehicleState {
  out.position.x = lerp(a.position.x, b.position.x, t);
  out.position.y = lerp(a.position.y, b.position.y, t);
  out.position.z = lerp(a.position.z, b.position.z, t);
  blendQuat(out.orientation, a.orientation, b.orientation, t);
  for (const axis of ['x', 'y', 'z'] as const) out.slope[axis] = lerp(a.slope[axis], b.slope[axis], t);
  for (const key of SMOOTH) out[key] = lerp(a[key], b[key], t);
  for (const key of SUDDEN) out[key] = b[key] as never;
  Object.assign(out.shift, b.shift);
  if (a.shift.active && b.shift.active) {
    out.shift.progress = lerp(a.shift.progress, b.shift.progress, t);
    out.shift.lever = lerp(a.shift.lever, b.shift.lever, t);
  }
  for (let i = 0; i < 4; i++) {
    const [w, wa, wb] = [out.wheels[i]!, a.wheels[i]!, b.wheels[i]!];
    w.steer = lerp(wa.steer, wb.steer, t);
    w.spin = lerp(wa.spin, wb.spin, t);
    w.travel = lerp(wa.travel, wb.travel, t);
    w.load = lerp(wa.load, wb.load, t);
    w.slip = lerp(wa.slip, wb.slip, t);
    w.loose = wb.loose;
    w.giving = wb.giving;
  }
  return out;
}
