import type { GearboxSpec } from './gearbox';
import type { TireSpec } from './tire';

export interface EngineSpec {
  idleRpm: number;
  redlineRpm: number;
  /** Full-load torque at the crankshaft once boost has settled: rpm and newton meters. */
  torque: [number, number][];
  /** Crankshaft, flywheel and clutch cover, in kg m². */
  inertia: number;
  /** Boost the wastegates hold, in bar above the air outside. 0 for an engine without a turbo. */
  boostTarget: number;
  /** Revs that launch control holds, in rpm. */
  launchRpm: number;
  voice: VoiceSpec;
}

/** A stretch of an exhaust: its length and width in meters, and how much its walls swallow, 0 to 1. */
export interface PipeSection {
  long: number;
  wide: number;
  soft?: number;
}

/** What makes one engine sound unlike another. */
export interface VoiceSpec {
  /** For each exhaust, the crank angles in degrees, out of 720, at which its cylinders fire. */
  fires: readonly (readonly number[])[];
  /** Meters between the shortest and the longest way from a cylinder to where they meet. */
  uneven: number;
  /** The exhaust from there to its open end. */
  pipe: readonly PipeSection[];
  /** How loud it is compared to what the makers of quiet cars had in mind. Left out it is 1. */
  loud?: number;
  /** How sharp its puffs are: 0 soft, 1 like a race car. */
  edge: number;
  /** How gladly it pops when the driver lifts, 0 to 1. */
  pops: number;
  /** Loudness of the air it draws in, of its valves and of its gears, 1 being the first car's. */
  intake: number;
  valves: number;
  gears: number;
  /** Loudness of the turbo's whistle and of the air it lets go, 0 without one. */
  whistle: number;
  vent: number;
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
  tires: {
    front: TireSpec;
    rear: TireSpec;
    /** How well they cope with gravel, dirt and grass: 0 like road tires, 1 as if it were nearly a road, less than 0 even worse. */
    loose: number;
    /** Share of their grip that stays on a soaked road. Less tread, less of it. */
    wet: number;
  };
  /** Turning mass of one wheel with its tire and brake disc, in kg m². */
  wheelInertia: { front: number; rear: number };
  suspension: { front: AxleSpec; rear: AxleSpec };
  /** Most torque of each brake, in newton meters. */
  brakes: { front: number; rear: number; hand: number };
  /** Share of the engine's torque for the front wheels: 0 drives the rear ones, 1 the front ones, anything between all four. */
  frontDrive: number;
  /**
   * Torque in newton meters that always ties the two wheels of a driven axle together, and how much more for each one that
   * drives them. The same between both axles of a car that drives all four.
   */
  differential: { preload: number; lock: number };
  center: { preload: number; lock: number };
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
