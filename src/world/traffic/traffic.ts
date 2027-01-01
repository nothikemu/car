import { headingOf, quatFromHeading, type Quat, type Vec3 } from '../../core/math';
import type { RoadCar } from '../../core/road-car';
import type { CarSpec } from '../../sim/car-spec';
import { Chassis } from '../../sim/chassis';
import { collide } from '../../sim/contact';
import { EVERYDAY, everyday, type EverydayModel } from '../../../cars/everyday';
import type { Land } from '../island/land';
import type { Road } from '../island/road';
import { Commuter, type Mover } from './commuter';
import { Network, USE } from './network';
import { parkedCars, type Parked, type Standing } from './parked';

/** Drivers think and move this often, in physics steps. */
const EVERY = 10;
/** How much slower everyone drives on a soaked road. */
const CAREFUL = 0.17;
/** Whoever is new appears between these distances from the player, and leaves beyond the last one, in meters. */
const APPEAR = { ahead: 370, behind: 170, far: 480 };
const LEAVE = 560;
/** After a jump of the player the roads fill up at once, but not right in front of them. */
const CLOSEST = 70;
const MOST = 36;
/** Places where cars can appear lie this far apart along the roads, and are kept in squares of this size. */
const SLOT = 24;
const SQUARE = 256;
/** Closer than this to a car with real physics, contact is checked every step. */
const TOUCHING = 11;
/** An accident is cleared when the player is this far away, or out of sight behind for so many seconds. */
const CLEARED = 240;
/** Parked cars this near are in the picture, and come back to their place once the player is this far from it. */
const STANDING = 210;
const BACK = 170;
/** Shares of the vehicles on the road. */
const MIX: Record<EverydayModel, number> = { hatch: 0.28, sedan: 0.24, suv: 0.22, van: 0.09, pickup: 0.11, truck: 0.06 };

interface Slot {
  road: Road;
  s: number;
  way: 1 | -1;
  x: number;
  z: number;
  /** How many cars belong here on average. */
  share: number;
}

/** A vehicle that something ran into. From then on it follows physics instead of lanes. */
export interface Wreck extends Mover {
  chassis: Chassis;
  model: EverydayModel;
  look: number;
  /** Seconds since it was hit. */
  age: number;
  /** Whether it stood there without a driver. */
  empty: boolean;
  readonly position: Vec3;
  readonly orientation: Quat;
  readonly slope: Vec3;
  readonly wheels: { steer: number; spin: number; travel: number }[];
  readonly pose: Commuter['pose'];
}

/** Everyday traffic around the player. */
export class Traffic {
  readonly cars: Commuter[] = [];
  readonly wrecks: Wreck[] = [];
  /** Which paint each car has: any number, for whoever draws them. */
  readonly looks = new Map<Commuter, number>();
  /** Every car that stands in town, and those of them that are near and still where their owners left them. */
  private lot: Parked[] = [];
  parked: Parked[] = [];
  /** Those that were run into, until the player is far away. */
  private moved = new Map<Parked, Wreck>();
  /** Told when a car with real physics hits traffic: how hard, in m/s. */
  onHit: ((car: RoadCar, speed: number) => void) | null = null;

  private readonly network: Network;
  private readonly slots = new Map<number, Slot[]>();
  private readonly specs: Record<EverydayModel, CarSpec>;
  private readonly movers: Mover[] = [];
  private readonly strangers = new Map<RoadCar, Mover>();
  private close: { car: RoadCar; commuter: Commuter | Parked }[] = [];
  private count = 0;
  private on = false;
  private fresh = true;
  private state = 1234567;

  constructor(private readonly land: Land) {
    this.network = new Network(land);
    this.specs = Object.fromEntries(EVERYDAY.map((model) => [model, everyday(model)])) as Record<EverydayModel, CarSpec>;
    for (const road of land.roads) {
      const use = USE[road.kind];
      if (!use || road.length < 100) continue;
      for (let s = SLOT; s < road.length - SLOT; s += SLOT) {
        for (const way of [1, -1] as const) {
          // Nobody drives into a dead end.
          if (!this.network.leadsOn(road, way)) continue;
          const p = road.pointAt(s);
          const key = this.key(p.x, p.z);
          const slot = { road, s, way, x: p.x, z: p.z, share: SLOT / use.spacing };
          const list = this.slots.get(key);
          if (list) list.push(slot);
          else this.slots.set(key, [slot]);
        }
      }
    }
  }

  /** Fills the town with parked cars. `posts` are poles that nobody parks on. */
  park(posts: readonly { x: number; z: number }[]): void {
    this.lot = parkedCars(this.land, this.specs, posts);
    this.fresh = true;
  }

  /** With traffic or without. Without, the roads are empty at once. With it, cars come from afar. */
  set active(yes: boolean) {
    if (yes === this.on) return;
    this.on = yes;
    this.clear();
    this.fresh = false;
  }

  get active(): boolean {
    return this.on;
  }

  /** Empties the roads. They fill up again at once around the player, wherever that is now. */
  clear(): void {
    this.cars.length = this.wrecks.length = this.close.length = this.parked.length = 0;
    this.looks.clear();
    this.moved.clear();
    this.fresh = true;
  }

  /** Who is on the road and what they do, for the tape. Accidents since then never happened. */
  save(): { cars: { car: Commuter; look: number; saved: object }[]; wrecks: Wreck[]; moved: Map<Parked, Wreck> } {
    return { cars: this.cars.map((car) => ({ car, look: this.looks.get(car) ?? 0, saved: car.save() })), wrecks: [...this.wrecks], moved: new Map(this.moved) };
  }

  load(moment: unknown): void {
    const { cars, wrecks, moved } = moment as ReturnType<Traffic['save']>;
    this.cars.length = this.wrecks.length = this.close.length = 0;
    this.looks.clear();
    for (const { car, look, saved } of cars) {
      car.load(saved);
      this.cars.push(car);
      this.looks.set(car, look);
    }
    this.wrecks.push(...wrecks);
    this.moved = new Map(moved);
  }

  private key(x: number, z: number): number {
    return (Math.floor(x / SQUARE) + 500) * 1000 + Math.floor(z / SQUARE) + 500;
  }

  private random = (): number => {
    this.state = (this.state * 48271) % 2147483647;
    return this.state / 2147483647;
  };

  /** Runs with every physics step. `cars` are those with real physics, the player's first. */
  step(dt: number, cars: readonly RoadCar[]): void {
    if (!this.on) return;
    if (this.count % EVERY === 0) this.tick(dt * EVERY, cars);
    this.count++;
    for (const wreck of this.wrecks) wreck.chassis.step(dt);
    for (const wreck of this.wrecks) {
      for (const car of cars) {
        const hit = collide(car.vehicle.chassis, wreck.chassis);
        if (hit > 1) this.onHit?.(car, hit);
      }
      for (const other of this.wrecks) if (other !== wreck) collide(wreck.chassis, other.chassis);
    }
    for (const { car, commuter } of this.close) {
      if (!(this.isParked(commuter) ? this.parked.includes(commuter) : this.cars.includes(commuter)) || !this.touches(car, commuter, (this.count % EVERY) * dt)) continue;
      const wreck = this.crash(commuter, (this.count % EVERY) * dt);
      this.onHit?.(car, Math.max(collide(car.vehicle.chassis, wreck.chassis), 0));
    }
  }

  private tick(dt: number, cars: readonly RoadCar[]): void {
    this.network.care = 1 - CAREFUL * this.land.moisture.wet;
    const { state } = cars[0]!.vehicle;
    if (this.count % (EVERY * 10) === 0) this.populate(state.position, headingOf(state.orientation));
    this.gather(cars);
    const others = { movers: this.movers };
    for (const car of this.cars) car.drive(dt, others);
    for (const wreck of this.wrecks) this.follow(wreck, dt);

    this.close = [];
    for (const car of cars) {
      const { position: p } = car.vehicle.state;
      for (const commuter of [...this.cars, ...this.parked]) {
        const reach = TOUCHING + commuter.halfLength;
        if (Math.abs(commuter.position.x - p.x) < reach && Math.abs(commuter.position.z - p.z) < reach) this.close.push({ car, commuter });
      }
    }
  }

  /** Lists everyone on the roads, the cars with real physics included. */
  private gather(cars: readonly RoadCar[]): void {
    const { movers } = this;
    movers.length = 0;
    movers.push(...this.cars, ...this.wrecks);
    for (const car of cars) {
      let mover = this.strangers.get(car);
      if (!mover) {
        const { halfLength, halfWidth } = car.vehicle.car.size;
        this.strangers.set(car, (mover = { road: null, s: 0, lateral: 0, along: 0, halfLength, halfWidth }));
      }
      const { position, orientation, speed } = car.vehicle.state;
      this.locate(mover, position.x, position.z, headingOf(orientation), speed);
      movers.push(mover);
    }
    if (this.strangers.size > cars.length + 8) this.strangers.clear();
  }

  private locate(mover: Mover, x: number, z: number, heading: number, speed: number): void {
    const hit = this.land.nearestRoad(x, z, 1);
    mover.road = hit?.road ?? null;
    if (!hit) return;
    mover.s = hit.s;
    mover.lateral = hit.lateral;
    mover.along = speed * Math.cos(heading - hit.point.heading);
  }

  /** Brings new cars onto the roads around the player, and takes those away that are far off. */
  private populate(at: Vec3, heading: number): void {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const away = (x: number, z: number) => Math.hypot(x - at.x, z - at.z);
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!;
      if (away(car.position.x, car.position.z) < LEAVE) continue;
      this.looks.delete(car);
      this.cars.splice(i, 1);
    }
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const { position: p, age } = this.wrecks[i]!;
      if (age > 6 && away(p.x, p.z) > CLEARED) this.wrecks.splice(i, 1);
    }

    for (const [one, wreck] of this.moved) if (!this.wrecks.includes(wreck) && away(one.position.x, one.position.z) > BACK) this.moved.delete(one);
    this.parked = this.lot.filter((one) => !this.moved.has(one) && away(one.position.x, one.position.z) < STANDING);

    const free: Slot[] = [];
    let belongs = 0;
    const [i0, j0] = [Math.floor(at.x / SQUARE), Math.floor(at.z / SQUARE)];
    for (let i = i0 - 2; i <= i0 + 2; i++) {
      for (let j = j0 - 2; j <= j0 + 2; j++) {
        for (const slot of this.slots.get((i + 500) * 1000 + j + 500) ?? []) {
          const far = away(slot.x, slot.z);
          if (far > APPEAR.far) continue;
          belongs += slot.share;
          const ahead = -(slot.x - at.x) * sin - (slot.z - at.z) * cos;
          if (far > (this.fresh ? CLOSEST : ahead > -0.35 * far ? APPEAR.ahead : APPEAR.behind)) free.push(slot);
        }
      }
    }
    const wanted = Math.min(Math.round(belongs), MOST);
    let tries = this.fresh ? 400 : 6;
    this.fresh = false;
    while (this.cars.length < wanted && tries-- > 0 && free.length > 0) {
      const slot = free[Math.floor(this.random() * free.length)]!;
      // Busier roads get theirs first.
      if (this.random() > slot.share * 2.2) continue;
      const crowded = this.cars.some((car) => Math.hypot(car.position.x - slot.x, car.position.z - slot.z) < (car.way === slot.way ? 26 : 9));
      if (crowded) continue;
      const car = new Commuter(this.network, this.pick(), this.specs[this.pickLast], this.random, slot);
      this.looks.set(car, Math.floor(this.random() * 1000));
      this.cars.push(car);
    }
  }

  private pickLast: EverydayModel = 'hatch';
  private pick(): EverydayModel {
    let left = this.random();
    for (const model of EVERYDAY) {
      left -= MIX[model];
      if (left <= 0) return (this.pickLast = model);
    }
    return (this.pickLast = 'sedan');
  }

  /** Whether a car with real physics overlaps one of the traffic, `later` seconds after the last tick. */
  private touches(car: RoadCar, commuter: Standing, later: number): boolean {
    const a = car.vehicle.chassis;
    const { size } = car.vehicle.car;
    const { position: p, velocity: v, heading } = commuter;
    const [x, z] = [p.x + v.x * later, p.z + v.z * later];
    const o = a.body.position;
    const [dx, dz] = [x - o.x, z - o.z];
    const reach = size.halfLength + commuter.halfLength + 1;
    if (dx * dx + dz * dz > reach * reach || Math.abs(p.y - o.y) > 1.6) return false;
    const { back } = a.body;
    const k = 1 / Math.max(Math.hypot(back.x, back.z), 1e-6);
    const [bx, bz] = [back.x * k, back.z * k];
    const [cx, cz] = [Math.sin(heading), Math.cos(heading)];
    // Apart along any side of either box means they do not touch.
    for (const [ax, az] of [[bz, -bx], [bx, bz], [cz, -cx], [cx, cz]] as const) {
      const mine = Math.abs(bz * ax - bx * az) * size.halfWidth + Math.abs(bx * ax + bz * az) * size.halfLength;
      const theirs = Math.abs(cz * ax - cx * az) * commuter.halfWidth + Math.abs(cx * ax + cz * az) * commuter.halfLength;
      if (Math.abs(dx * ax + dz * az) > mine + theirs) return false;
    }
    return true;
  }

  private isParked(one: Commuter | Parked): one is Parked {
    return 'look' in one;
  }

  /** Hands a vehicle over to the physics, moving as it did. Its driver brakes. */
  private crash(commuter: Commuter | Parked, later: number): Wreck {
    const { position: p, velocity: v, heading, speed, model } = commuter;
    const chassis = new Chassis(this.specs[model], this.land);
    chassis.place(p.x + v.x * later, p.z + v.z * later, heading, speed);
    for (const wheel of chassis.wheels) wheel.brake = 900 + this.specs[model].massKg * 0.55;
    const position = { ...p };
    const orientation = quatFromHeading({ x: 0, y: 0, z: 0, w: 1 }, heading);
    const slope = { ...commuter.slope };
    const wheels = commuter.wheels.map((wheel) => ({ ...wheel }));
    const wreck: Wreck = {
      chassis, model, look: this.isParked(commuter) ? commuter.look : (this.looks.get(commuter) ?? 0), age: 0, empty: this.isParked(commuter),
      road: commuter.road, s: commuter.s, lateral: commuter.lateral, along: speed * commuter.way,
      halfLength: commuter.halfLength, halfWidth: commuter.halfWidth,
      position, orientation, slope, wheels, pose: { position, orientation, slope, wheels, brake: 1 },
    };
    this.wrecks.push(wreck);
    if (this.isParked(commuter)) {
      this.moved.set(commuter, wreck);
      this.parked.splice(this.parked.indexOf(commuter), 1);
    } else {
      this.looks.delete(commuter);
      this.cars.splice(this.cars.indexOf(commuter), 1);
    }
    // Old accidents make room for new ones.
    if (this.wrecks.length > 8) this.wrecks.shift();
    return wreck;
  }

  /** Brings what is drawn up to the moment `blend` of the way from the last step to the next. */
  show(blend: number): void {
    const later = ((((this.count - 1) % EVERY) + EVERY) % EVERY) * 0.001 + blend * 0.001;
    for (const car of this.cars) car.show(later);
    for (const wreck of this.wrecks) this.copy(wreck);
  }

  /** Copies what the physics did into what everyone reads. */
  private copy({ chassis, position, orientation, slope, wheels }: Wreck): void {
    chassis.middleInto(position);
    Object.assign(orientation, chassis.body.orientation);
    Object.assign(slope, chassis.slope);
    chassis.wheels.forEach((wheel, i) => Object.assign(wheels[i]!, { steer: wheel.steer, spin: wheel.spin, travel: wheel.travel }));
  }

  private follow(wreck: Wreck, dt: number): void {
    const { chassis, position, orientation } = wreck;
    wreck.age += dt;
    this.copy(wreck);
    const { velocity } = chassis.body;
    this.locate(wreck, position.x, position.z, headingOf(orientation), Math.hypot(velocity.x, velocity.z));
  }
}
