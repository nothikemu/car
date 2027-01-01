import type { CarSpec } from '../sim/car-spec';
import { headingOf } from './math';
import { createDriverInputs, type DriverInputs } from '../sim/driver-inputs';
import type { Ground } from '../sim/ground';
import { Vehicle } from '../sim/vehicle';
import { blendVehicleState, copyVehicleState, createVehicleState } from '../sim/vehicle-state';

/** Someone who drives: looks at the car and the road, and works the pedals and the wheel. */
export interface Pilot {
  /** `dt` is the time since the last look, in seconds. */
  drive(car: RoadCar, dt: number, out: DriverInputs): void;
}

/** A car on the road, with whoever drives it. */
export class RoadCar {
  vehicle: Vehicle;
  /** The car as it should appear now, between the last two physics steps. */
  readonly state = createVehicleState();
  readonly inputs = createDriverInputs();
  pilot: Pilot | null = null;
  /** How often the physics lost track of this car and it had to be put back. Should stay at zero. */
  mishaps = 0;
  private readonly previous = createVehicleState();

  constructor(
    spec: CarSpec,
    private readonly ground: Ground,
  ) {
    this.vehicle = new Vehicle(spec, ground);
  }

  /** Swaps the machine for another one, standing in the same spot. Whoever watches `state` carries on as before. */
  change(spec: CarSpec): void {
    const { state, aids, gearbox } = this.vehicle;
    const { x, z } = state.position;
    const heading = headingOf(state.orientation);
    this.vehicle = new Vehicle(spec, this.ground);
    Object.assign(this.vehicle.aids, aids);
    this.vehicle.setMode(gearbox.mode);
    this.place(x, z, heading);
  }

  /** Puts the car somewhere, pointing along `heading` and already moving that way at `speed`. */
  place(x: number, z: number, heading: number, speed = 0): void {
    this.vehicle.reset(x, z, heading, speed);
    this.jumped();
  }

  /** After a jump there is nothing to blend from. */
  jumped(): void {
    copyVehicleState(this.previous, this.vehicle.state);
    copyVehicleState(this.state, this.vehicle.state);
  }

  step(dt: number): void {
    const { previous, vehicle } = this;
    copyVehicleState(previous, vehicle.state);
    vehicle.step(dt, this.inputs);
    const { position: p, orientation: q } = vehicle.state;
    if (Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w + vehicle.state.speed)) return;
    // Nobody should have to reload the game because of one bad number.
    this.mishaps++;
    this.place(previous.position.x, previous.position.z, headingOf(previous.orientation));
  }

  /** Works out how the car appears `blend` of the way from the last step but one to the last. */
  show(blend: number): void {
    blendVehicleState(this.state, this.previous, this.vehicle.state, blend);
  }
}
