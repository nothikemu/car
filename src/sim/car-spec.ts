import type { GearboxSpec } from './gearbox';
import type { TireSpec } from './tire';

export interface EngineSpec {
  idleRpm: number;
  redlineRpm: number;
  /** Full-load torque at the crankshaft once boost has settled: rpm and newton meters. */
  torque: [number, number][];
  /** Crankshaft, flywheel and clutch cover, in kg m². */
  inertia: number;
  /** Boost the wastegates hold, in bar above the air outside. */
  boostTarget: number;
}

/** Springs of one axle, as felt at one of its wheels. */
export interface AxleSpec {
  /** In newtons per meter. */
  spring: number;
  /** Damping in newton seconds per meter while the wheel goes up into the body, and while it comes back down. */
  bump: number;
  rebound: number;
  /** Anti-roll bar: newtons for each meter that one wheel is higher than the other. */
  antiRoll: number;
  /** Meters up to the bump stop, and down to where the wheel hangs free. */
  up: number;
  down: number;
}

/** The measurements that describe one car. */
export interface CarSpec {
  id: string;

  massKg: number;
  /** Share of the static weight carried by the front axle. */
  frontWeight: number;

  /** Distances in meters. Tracks are measured between tire centers. */
  wheelbase: number;
  trackFront: number;
  trackRear: number;
  tireRadiusFront: number;
  tireRadiusRear: number;
  tireWidthFront: number;
  tireWidthRear: number;
  /** Distance covered per radian of wheel rotation: a loaded tire is a little flat at the bottom. */
  rollingRadius: number;

  engine: EngineSpec;
  gearbox: GearboxSpec;
  /** Most torque the clutch holds without slipping, in newton meters. */
  clutchTorque: number;

  /** Height of the center of mass, in meters. */
  massHeight: number;
  /** How hard it is to turn the car nose up, about its height, and sideways over, in kg m². */
  inertia: { pitch: number; yaw: number; roll: number };
  tires: { front: TireSpec; rear: TireSpec };
  /** Turning mass of one wheel with its tire and brake disc, in kg m². */
  wheelInertia: { front: number; rear: number };
  suspension: { front: AxleSpec; rear: AxleSpec };
  /** Most torque of each brake, in newton meters. */
  brakes: { front: number; rear: number; hand: number };
  /** Torque in newton meters that always ties the rear wheels together, and how much more for each one that drives them. */
  differential: { preload: number; lock: number };
  /** Half the length and half the width of the body, and how high it reaches, in meters. */
  size: { halfLength: number; halfWidth: number; height: number };

  /** Drag coefficient times frontal area, in square meters. */
  dragArea: number;
  /** Downforce coefficient times area, in square meters, and the front axle's share of it. */
  liftArea: number;
  liftFront: number;
  rollingResistance: number;

  /** Steering wheel angle divided by road wheel angle. */
  steeringRatio: number;
  /** How far the steering wheel turns each way from center, in radians. */
  steeringLock: number;
}
