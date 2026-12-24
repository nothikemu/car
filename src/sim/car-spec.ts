import type { GearboxSpec } from './gearbox';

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

/** The measurements that describe one car. Later milestones add the powertrain, tires, suspension and aero. */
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
  /** Friction of warm tires on dry asphalt. */
  tireGrip: number;

  /** Drag coefficient times frontal area, in square meters. */
  dragArea: number;
  /** Downforce coefficient times area, in square meters. */
  liftArea: number;
  rollingResistance: number;

  /** Steering wheel angle divided by road wheel angle. */
  steeringRatio: number;
  /** How far the steering wheel turns each way from center, in radians. */
  steeringLock: number;
  /** Extra steering the front wheels need per m/s² of cornering, as the tangent of the angle. */
  understeer: number;
}
