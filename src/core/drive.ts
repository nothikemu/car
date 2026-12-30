import type { CarSpec } from '../sim/car-spec';
import { createDriverInputs, type DriverInputs } from '../sim/driver-inputs';
import { Vehicle } from '../sim/vehicle';
import { blendVehicleState, copyVehicleState, createVehicleState } from '../sim/vehicle-state';
import { Autopilot } from '../world/autopilot';
import type { Land } from '../world/island/land';
import type { Road } from '../world/island/road';
import { findSpot, laneOf, SPOTS, type Spot } from '../world/island/spots';
import { FixedStepClock } from './fixed-step';
import { headingOf } from './math';

/** Physics steps per second. Tires and clutches are stiff enough to need this many. */
export const PHYSICS_RATE = 1000;

/** The autopilot looks at the road this often, in physics steps. A hundred times a second is far better than a person. */
const PILOT_INTERVAL = 10;

/** Deeper than this in the sea, or this long on its roof, and the car needs help. In meters and seconds. */
const DROWNED = -0.9;
const HELPLESS = 2.5;

/** One car on the island: steps the physics and works out what to show each frame. Knows nothing about graphics. */
export class Drive {
  readonly vehicle: Vehicle;
  readonly clock = new FixedStepClock(1 / PHYSICS_RATE);
  /** The car as it should appear now, between the last two physics steps. */
  readonly state = createVehicleState();
  /** Road, distance right of its middle, and speed for the autopilot, or null while the player drives. */
  autopilot: { road: Road; lateral: number; speed: number } | null = null;

  private readonly previous = createVehicleState();
  private readonly pilot: Autopilot;
  private readonly pilotInputs = createDriverInputs();
  private stepsToPilot = 0;
  private helpless = 0;

  constructor(
    readonly land: Land,
    car: CarSpec,
  ) {
    this.vehicle = new Vehicle(car, land);
    this.pilot = new Autopilot(car);
    this.placeAt(SPOTS[0]!);
  }

  placeAt(spot: Pick<Spot, 'road' | 'at' | 'way'>): void {
    const { road, s, lateral, way } = findSpot(this.land, spot);
    this.place(road, s, lateral, 0, way);
  }

  /** Puts the car on a road, `lateral` meters right of its middle, already moving at `speed`. */
  place(road: Road, s: number, lateral: number, speed = 0, way: 1 | -1 = 1): void {
    const at = road.offsetAt(s, lateral);
    this.vehicle.reset(at.x, at.z, at.heading + (way < 0 ? Math.PI : 0), speed);
    this.jumped();
  }

  /** Puts the car back on the nearest road, stopped, facing the way it was going, and in good repair. */
  backToRoad(): void {
    this.vehicle.repair();
    const { position, orientation } = this.vehicle.state;
    let best: { road: Road; s: number; away: number } | null = null;
    for (const road of this.land.roads) {
      const { s } = road.project(position.x, position.z);
      const p = road.pointAt(s);
      const away = Math.hypot(p.x - position.x, p.z - position.z, (p.y - position.y) * 1.5);
      if (!best || away < best.away) best = { road, s, away };
    }
    const { road, s } = best!;
    const way = Math.cos(road.pointAt(s).heading - headingOf(orientation)) < 0 ? -1 : 1;
    this.place(road, road.record.closed ? s : Math.min(Math.max(s, 8), road.length - 8), laneOf(road, way), 0, way);
  }

  /** Whether the car can no longer get anywhere by itself: under water, or on its roof. */
  get stuck(): boolean {
    return this.helpless > HELPLESS || this.state.position.y < DROWNED;
  }

  advance(frameSeconds: number, player: DriverInputs): void {
    const blend = this.clock.advance(frameSeconds, (dt) => {
      copyVehicleState(this.previous, this.vehicle.state);
      if (this.autopilot && --this.stepsToPilot < 0) {
        const { road, lateral, speed } = this.autopilot;
        this.pilot.drive(this.vehicle.state, road, lateral, speed, this.pilotInputs);
        this.stepsToPilot = PILOT_INTERVAL - 1;
      }
      this.vehicle.step(dt, this.autopilot ? this.pilotInputs : player);
    });
    blendVehicleState(this.state, this.previous, this.vehicle.state, blend);
    const upright = this.vehicle.chassis.body.up.y > 0.25;
    this.helpless = upright || Math.abs(this.state.speed) > 3 ? 0 : this.helpless + frameSeconds;
  }

  /** After a jump there is nothing to blend from. */
  private jumped(): void {
    copyVehicleState(this.previous, this.vehicle.state);
    copyVehicleState(this.state, this.vehicle.state);
    this.pilot.reset();
    this.stepsToPilot = this.helpless = 0;
  }
}
