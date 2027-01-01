import type { CarSpec } from '../sim/car-spec';
import { collide } from '../sim/contact';
import type { DriverInputs } from '../sim/driver-inputs';
import type { Vehicle } from '../sim/vehicle';
import type { VehicleState } from '../sim/vehicle-state';
import { Autopilot } from '../world/autopilot';
import type { Land } from '../world/island/land';
import { Traffic } from '../world/traffic/traffic';
import type { Road } from '../world/island/road';
import { findSpot, laneOf, SPOTS, type Spot } from '../world/island/spots';
import { FixedStepClock } from './fixed-step';
import { headingOf } from './math';
import { RoadCar, type Pilot } from './road-car';
import { Tape } from './tape';

/** Physics steps per second. Tires and clutches are stiff enough to need this many. */
export const PHYSICS_RATE = 1000;

/** Whoever is not the player looks at the road this often, in physics steps. A hundred times a second is far better than a person. */
const PILOT_INTERVAL = 10;

/** A car this close behind another is out of the wind, and this much less of it hits: meters, and a share. */
const WAKE = 32;
const CALM_AIR = 0.38;

/** Moments are remembered this often, and for so long, in seconds. */
const TAPE = { every: 0.05, reach: 25 };

/** Deeper than this in the sea, or this long on its roof, and the car needs help. In meters and seconds. */
const DROWNED = -0.9;
const HELPLESS = 2.5;

/** Everything that drives on the island: the player's car and the others. Steps the physics and knows nothing about graphics. */
export class Drive {
  /** The player's car. */
  readonly me: RoadCar;
  /** All cars, the player's first. */
  readonly cars: RoadCar[] = [];
  readonly clock = new FixedStepClock(1 / PHYSICS_RATE);
  /** Road, distance right of its middle, and speed for the autopilot, or null while the player drives. */
  autopilot: { road: Road; lateral: number; speed: number } | null = null;
  /** Everyday cars around the player. Off until someone turns it on. */
  readonly traffic: Traffic;
  /** Called before every physics step, for what else has to keep time with the cars. */
  onStep: ((dt: number) => void) | null = null;

  /** Remembers the last seconds of everything that moves. */
  private tape: Tape;
  private pilot: Autopilot;
  private readonly followRoad: Pilot;
  private count = 0;
  private helpless = 0;

  constructor(
    readonly land: Land,
    car: CarSpec,
  ) {
    this.me = this.add(car);
    this.traffic = new Traffic(land);
    this.tape = new Tape([this.me, this.traffic], TAPE.every, TAPE.reach);
    this.pilot = new Autopilot(car);
    this.followRoad = { drive: ({ vehicle }, _dt, out) => void (this.autopilot && this.pilot.drive(vehicle.state, this.autopilot.road, this.autopilot.lateral, this.autopilot.speed, out)) };
    this.placeAt(SPOTS[0]!);
  }

  get vehicle(): Vehicle {
    return this.me.vehicle;
  }

  /** The player's car as it should appear now. */
  get state(): VehicleState {
    return this.me.state;
  }

  /** Gives the player another car, or the same one with other parts, right where the last one stood. */
  change(spec: CarSpec): void {
    this.me.change(spec);
    this.pilot = new Autopilot(spec);
    this.count = this.helpless = 0;
    this.watch();
  }

  add(spec: CarSpec): RoadCar {
    const car = new RoadCar(spec, this.land);
    this.cars.push(car);
    return car;
  }

  /** Takes every car but the player's off the island. */
  clear(): void {
    this.cars.length = 1;
  }

  placeAt(spot: Pick<Spot, 'road' | 'at' | 'way'>): void {
    const { road, s, lateral, way } = findSpot(this.land, spot);
    this.place(road, s, lateral, 0, way);
  }

  /** Puts the player's car on a road, `lateral` meters right of its middle, already moving at `speed`. */
  place(road: Road, s: number, lateral: number, speed = 0, way: 1 | -1 = 1): void {
    const at = road.offsetAt(s, lateral);
    this.me.place(at.x, at.z, at.heading + (way < 0 ? Math.PI : 0), speed);
    this.pilot.reset();
    this.count = this.helpless = 0;
    this.tape.clear();
  }

  /** Remembers all cars there are now, and what else belongs to a race. Forgets what came before. */
  watch(...more: object[]): void {
    this.tape = new Tape([...this.cars, this.traffic, ...more], TAPE.every, TAPE.reach);
  }

  /** Seconds one can go back. */
  get memory(): number {
    return this.tape.length;
  }

  /** Takes back the last seconds. */
  rewind(seconds: number): void {
    this.tape.rewind(seconds);
    for (const car of this.cars) car.jumped();
    this.traffic.show(0);
    this.helpless = 0;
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
    const { me, cars } = this;
    if (this.autopilot) me.pilot = this.followRoad;
    else if (me.pilot === this.followRoad) me.pilot = null;
    if (!me.pilot) Object.assign(me.inputs, player);
    const blend = this.clock.advance(frameSeconds, (dt) => this.step(dt));
    for (const car of cars) car.show(blend);
    this.traffic.show(blend);
    this.tape.record(frameSeconds);
    const upright = this.vehicle.chassis.body.up.y > 0.25;
    this.helpless = upright || Math.abs(this.state.speed) > 3 ? 0 : this.helpless + frameSeconds;
  }

  private step(dt: number): void {
    const { cars } = this;
    this.onStep?.(dt);
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      // Not all in the same step, so that no step takes much longer than the others.
      if (car.pilot && (this.count + i) % PILOT_INTERVAL === 0) car.pilot.drive(car, dt * PILOT_INTERVAL, car.inputs);
      car.step(dt);
    }
    if (this.count % PILOT_INTERVAL === 0) this.shelter();
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) collide(cars[i]!.vehicle.chassis, cars[j]!.vehicle.chassis);
    }
    this.traffic.step(dt, cars);
    this.count++;
  }

  /** Finds out who drives in whose slipstream. */
  private shelter(): void {
    for (const { vehicle } of this.cars) {
      const { position: p, orientation, speed } = vehicle.state;
      const heading = headingOf(orientation);
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      let most = 0;
      for (const { vehicle: other } of speed > 15 ? this.cars : []) {
        if (other === vehicle || other.state.speed < 10) continue;
        const [dx, dz] = [other.state.position.x - p.x, other.state.position.z - p.z];
        const [ahead, aside] = [-dx * sin - dz * cos, Math.abs(dx * cos - dz * sin)];
        if (ahead > 2 && ahead < WAKE && aside < 2) most = Math.max(most, (1 - ahead / WAKE) * Math.min(2 - aside, 1));
      }
      vehicle.chassis.shelter = most * CALM_AIR;
    }
  }
}
