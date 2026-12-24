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

  /** Peak power at the crankshaft, in watts, and the share of it that reaches the wheels. */
  powerW: number;
  drivelineEfficiency: number;

  /** Drag coefficient times frontal area, in square meters. */
  dragArea: number;
  rollingResistance: number;

  /** Steering wheel angle divided by road wheel angle. */
  steeringRatio: number;
  /** How far the steering wheel turns each way from center, in radians. */
  steeringLock: number;
  /** Extra steering the front wheels need per m/s² of cornering, as the tangent of the angle. */
  understeer: number;
}
