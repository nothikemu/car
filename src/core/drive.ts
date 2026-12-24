import type { CarSpec } from '../sim/car-spec';
import { createDriverInputs, type DriverInputs } from '../sim/driver-inputs';
import { PlaceholderVehicle } from '../sim/placeholder-vehicle';
import { blendVehicleState, copyVehicleState, createVehicleState } from '../sim/vehicle-state';
import { Autopilot } from '../world/autopilot';
import { laneCenter, poseOnRoad } from '../world/highway';
import type { RoadPath } from '../world/road-path';
import { FixedStepClock } from './fixed-step';

/** Physics steps per second. Tires and clutches are stiff enough to need this many. */
export const PHYSICS_RATE = 1000;

/** The autopilot looks at the road this often, in physics steps. A hundred times a second is far better than a person. */
const PILOT_INTERVAL = 10;

const START_LANE = 2;

/** One car on one road: steps the physics and works out what to show each frame. Knows nothing about graphics. */
export class Drive {
  readonly vehicle: PlaceholderVehicle;
  readonly clock = new FixedStepClock(1 / PHYSICS_RATE);
  /** The car as it should appear now, between the last two physics steps. */
  readonly state = createVehicleState();
  /** Lane and speed for the autopilot, or null while the player drives. */
  autopilot: { lane: number; speed: number } | null = null;

  private readonly previous = createVehicleState();
  private readonly pilot: Autopilot;
  private readonly pilotInputs = createDriverInputs();
  private stepsToPilot = 0;

  constructor(
    readonly highway: RoadPath,
    car: CarSpec,
  ) {
    this.vehicle = new PlaceholderVehicle(car);
    this.pilot = new Autopilot(highway, car);
    this.place(0, START_LANE);
  }

  /** Puts the car `s` meters along the road, already moving at `speed`. */
  place(s: number, lane: number, speed = 0): void {
    const { x, z, heading } = this.highway.offsetAt(s, laneCenter(lane));
    this.vehicle.reset(x, z, heading, speed);
    this.jumped();
  }

  /** Puts the car back in the nearest lane, stopped and facing along the road. */
  backToRoad(): void {
    const { x, z } = this.vehicle.state.position;
    const pose = poseOnRoad(this.highway, x, z);
    this.vehicle.reset(pose.x, pose.z, pose.heading);
    this.jumped();
  }

  advance(frameSeconds: number, player: DriverInputs): void {
    const blend = this.clock.advance(frameSeconds, (dt) => {
      copyVehicleState(this.previous, this.vehicle.state);
      if (this.autopilot && --this.stepsToPilot < 0) {
        this.pilot.drive(this.vehicle.state, this.autopilot.lane, this.autopilot.speed, this.pilotInputs);
        this.stepsToPilot = PILOT_INTERVAL - 1;
      }
      this.vehicle.step(dt, this.autopilot ? this.pilotInputs : player);
    });
    blendVehicleState(this.state, this.previous, this.vehicle.state, blend);
  }

  /** After a jump there is nothing to blend from. */
  private jumped(): void {
    copyVehicleState(this.previous, this.vehicle.state);
    copyVehicleState(this.state, this.vehicle.state);
    this.pilot.reset();
    this.stepsToPilot = 0;
  }
}
