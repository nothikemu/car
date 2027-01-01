import { beforeAll, describe, expect, test } from 'vitest';
import { EVERYDAY, everyday, type EverydayModel } from '../../cars/everyday';
import type { RoadCar } from '../../src/core/road-car';
import type { CarSpec } from '../../src/sim/car-spec';
import { createGroundPoint } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';
import type { Land } from '../../src/world/island/land';
import { createPiles, Mason } from '../../src/world/island/mason';
import { Traffic } from '../../src/world/traffic/traffic';
import { parkedCars, type Parked } from '../../src/world/traffic/parked';
import { quay } from '../../src/world/town/quay';
import { walks, type Walk } from '../../src/world/town/sidewalks';
import { chats, strollers } from '../../src/world/town/walkers';
import { loadLand } from '../race/island';

let land: Land;
let all: Walk[];
/** The walls of every house in town. */
let walls: { ax: number; az: number; bx: number; bz: number }[];
const specs = Object.fromEntries(EVERYDAY.map((model) => [model, everyday(model)])) as Record<EverydayModel, CarSpec>;
const dice = (state = 5) => () => ((state = (state * 48271) % 2147483647), state / 2147483647);

beforeAll(async () => {
  land = await loadLand();
  all = walks(land);
  const mason = new Mason();
  for (const place of land.data.places) mason.build(place, createPiles(), 0, 0);
  walls = mason.solid.filter((one) => one.kind === 'wall');
});

/** Meters from a spot to the nearest wall. */
function toWall(x: number, z: number): number {
  let nearest = Infinity;
  for (const { ax, az, bx, bz } of walls) {
    if (Math.abs(ax - x) > 60 || Math.abs(az - z) > 60) continue;
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0), 1);
    nearest = Math.min(nearest, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return nearest;
}

describe('the sidewalks', () => {
  test('there are many of them, on both sides of the streets and on the square', () => {
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter(({ road }) => road.record.name === 'Ring Road').length).toBeGreaterThan(3);
  });

  test('people on them never step on a road, and never into a house, for four minutes', () => {
    const people = strollers(all, dice());
    expect(people.length).toBeGreaterThan(120);
    const spot = createGroundPoint();
    for (let t = 0; t < 240; t += 0.25) {
      for (const [i, one] of people.entries()) {
        one.step(0.25);
        // Each of them every eight seconds is enough.
        if ((Math.round(t * 4) + i) % 32) continue;
        const ground = land.at(one.x, one.z, one.y + 1, spot);
        expect(ground.surface.name, `${one.x}, ${one.z}`).toBe('concrete');
        expect(Math.abs(ground.height - one.y)).toBeLessThan(0.06);
        expect(toWall(one.x, one.z), `${one.x}, ${one.z}`).toBeGreaterThan(0.2);
      }
    }
  });

  test('those who talk look at each other', () => {
    const people = chats(all, dice());
    expect(people.length).toBeGreaterThan(20);
    for (const one of people) {
      const other = people.filter((p) => p !== one).sort((a, b) => Math.hypot(a.x - one.x, a.z - one.z) - Math.hypot(b.x - one.x, b.z - one.z))[0]!;
      const away = Math.hypot(other.x - one.x, other.z - one.z);
      expect(away).toBeGreaterThan(0.5);
      expect(away).toBeLessThan(1.6);
      // Forward is (-sin, -cos).
      const facing = ((other.x - one.x) * -Math.sin(one.heading) + (other.z - one.z) * -Math.cos(one.heading)) / away;
      expect(facing).toBeGreaterThan(0.4);
    }
  });
});

describe('the square', () => {
  test('has nothing standing on the road or in the water, and no stall in another', () => {
    const { things, people } = quay(land);
    expect(things.length).toBeGreaterThan(100);
    expect(people.length).toBeGreaterThan(50);
    for (const one of [...things, ...people]) {
      const hit = land.nearestRoad(one.x, one.z, 0)!;
      expect(hit.road.record.name).toBe('Ring Road');
      expect(-hit.lateral).toBeGreaterThan(hit.point.half + 1);
      expect(-hit.lateral).toBeLessThan(40.5);
    }
    const large = things.filter(({ size }) => size[0] > 2);
    for (const one of large) for (const other of large) if (one !== other) expect(Math.hypot(one.x - other.x, one.z - other.z)).toBeGreaterThan(5);
  });
});

describe('parked cars', () => {
  let cars: Parked[];
  beforeAll(() => {
    cars = parkedCars(land, specs);
  });
  const corners = ({ position: p, heading, halfWidth: w, halfLength: l }: Parked) => {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return [[-w, -l], [w, -l], [w, l], [-w, l], [0, 0]].map(([x, z]) => ({ x: p.x + cos * x! + sin * z!, z: p.z - sin * x! + cos * z! }));
  };

  test('leave the lane free, and do not stand in houses, in side roads or in each other', () => {
    expect(cars.length).toBeGreaterThan(100);
    for (const car of cars) {
      for (const { x, z } of corners(car)) {
        const hit = land.nearestRoad(x, z, 0)!;
        expect(hit.road).toBe(car.road);
        expect(Math.abs(hit.lateral)).toBeGreaterThan(3.7);
        expect(toWall(x, z)).toBeGreaterThan(0.3);
      }
    }
    for (const [i, car] of cars.entries()) {
      for (const other of cars.slice(i + 1)) {
        const away = Math.hypot(car.position.x - other.position.x, car.position.z - other.position.z);
        expect(away).toBeGreaterThan(car.road.kind === 'street' ? 4.9 : 2.2);
      }
    }
  });

  test('lean with two wheels on the curb, but not much', () => {
    for (const { slope, road } of cars) {
      expect(slope.y).toBeGreaterThan(0.985);
      if (road.kind === 'street') expect(slope.y).toBeLessThan(0.9995);
    }
  });

  test('nobody parks where a pole stands', () => {
    const { x, z } = cars[0]!.position;
    const others = parkedCars(land, specs, [{ x, z }]);
    expect(others.some(({ position: p }) => Math.hypot(p.x - x, p.z - z) < 1)).toBe(false);
  });

  test('become a wreck when something runs into them, and are back once it is far away', () => {
    const traffic = new Traffic(land);
    traffic.park([]);
    traffic.active = true;
    const vehicle = new Vehicle(everyday('sedan'), land);
    const me = { vehicle } as unknown as RoadCar;
    const target = cars.find(({ road }) => road.kind === 'street')!;
    const [sin, cos] = [Math.sin(target.heading), Math.cos(target.heading)];
    const at = (back: number) => [target.position.x + sin * back, target.position.z + cos * back] as const;
    vehicle.chassis.place(...at(12), target.heading, 0);
    Object.assign(vehicle.state.position, { x: at(12)[0], y: target.position.y, z: at(12)[1] });
    for (let i = 0; i < 300; i++) traffic.step(0.001, [me]);
    const same = () => traffic.parked.find(({ position: p }) => Math.hypot(p.x - target.position.x, p.z - target.position.z) < 0.5);
    expect(same()).toBeDefined();

    const moment = traffic.save();
    vehicle.chassis.place(...at(4.1), target.heading, 8);
    Object.assign(vehicle.state.position, { x: at(4.1)[0], z: at(4.1)[1] });
    for (let i = 0; i < 200; i++) traffic.step(0.001, [me]);
    expect(same()).toBeUndefined();
    expect(traffic.wrecks.some((wreck) => wreck.empty)).toBe(true);

    // Time runs back: it was never touched.
    traffic.load(moment);
    vehicle.chassis.place(...at(12), target.heading, 0);
    for (let i = 0; i < 110; i++) traffic.step(0.001, [me]);
    expect(traffic.wrecks).toHaveLength(0);
    expect(same()).toBeDefined();
  });
});
