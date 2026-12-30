import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { RoadCar } from '../../src/core/road-car';
import type { Land } from '../../src/world/island/land';
import { Traffic } from '../../src/world/traffic/traffic';
import { USE } from '../../src/world/traffic/network';
import { loadLand } from '../race/island';

let land: Land;
beforeAll(async () => {
  land = await loadLand();
});

/** Traffic around a player who stands `aside` meters right of the middle of a road. */
function at(name: string, s: number, aside: number, speed = 0) {
  const road = land.road(name);
  const p = road.offsetAt(s < 1 ? s * road.length : s, aside);
  const me = new RoadCar(coupe, land);
  me.place(p.x, p.z, p.heading, speed);
  const traffic = new Traffic(land);
  traffic.active = true;
  return { traffic, me, road };
}
function run(traffic: Traffic, me: RoadCar, seconds: number, each?: (t: number) => void, drive = false) {
  for (let i = 0; i < seconds * 1000; i++) {
    if (drive) me.step(0.001);
    traffic.step(0.001, [me]);
    if (i % 100 === 0) each?.(i / 1000);
  }
}

describe('Traffic', () => {
  test('fills the town and keeps to its lanes, without anyone driving through anyone', () => {
    const { traffic, me } = at('Ring Road', 420, -20);
    let [seen, turned, touching, off, samples] = [0, 0, 0, 0, 0];
    const roads = new Map<object, unknown>();
    run(traffic, me, 150, (t) => {
      seen = Math.max(seen, traffic.cars.length);
      for (const car of traffic.cars) {
        if (roads.has(car) && roads.get(car) !== car.road) turned++;
        roads.set(car, car.road);
        expect(Number.isFinite(car.position.x + car.position.y + car.position.z + car.speed)).toBe(true);
        expect(car.speed).toBeLessThan(USE[car.road.kind]!.speed * 1.25);
        const hit = land.nearestRoad(car.position.x, car.position.z, 0);
        samples++;
        if (!hit || !land.isPaved(hit)) off++;
        if (t < 5) continue;
        for (const other of traffic.cars) {
          if (other === car) continue;
          const [dx, dz] = [other.position.x - car.position.x, other.position.z - car.position.z];
          const [ahead, aside] = [-dx * Math.sin(car.heading) - dz * Math.cos(car.heading), Math.abs(dx * Math.cos(car.heading) - dz * Math.sin(car.heading))];
          if (Math.abs(ahead) < 3 && aside < 1.2) touching++;
        }
      }
    });
    expect(seen).toBeGreaterThan(8);
    expect(turned).toBeGreaterThan(5);
    expect(off / samples).toBeLessThan(0.01);
    expect(touching / samples).toBeLessThan(0.004);
  }, 60000);

  test('flows on the highway', () => {
    const { traffic, me } = at('Valley Highway', 0.5, 14);
    let [sum, count] = [0, 0];
    run(traffic, me, 40, (t) => {
      if (t > 10) for (const car of traffic.cars) if (car.road.kind === 'highway') [sum, count] = [sum + car.speed, count + 1];
    });
    expect(traffic.cars.length).toBeGreaterThan(5);
    expect(sum / count).toBeGreaterThan(21);
  }, 60000);

  test('stops behind a car that stands in the way, and not on top of it', () => {
    const { traffic, me, road } = at('Ring Road', 2600, 1.85);
    let nearest = Infinity;
    run(traffic, me, 80, () => {
      for (const car of traffic.cars) {
        const behind = 2600 - car.s;
        if (car.road === road && car.way === 1 && behind > 0) nearest = Math.min(nearest, behind);
      }
    });
    expect(traffic.wrecks).toHaveLength(0);
    // Bumper to bumper that leaves a meter or a few.
    expect(nearest).toBeGreaterThan(5);
    expect(nearest).toBeLessThan(12);
  }, 60000);

  test('turns into an accident when it is hit, which takes up the blow and comes to rest', () => {
    const { traffic, me } = at('Valley Highway', 0.5, 14);
    run(traffic, me, 2);
    const target = traffic.cars.filter((car) => car.road.kind === 'highway' && car.speed > 12)[0]!;
    // Right behind it and 14 m/s faster.
    const [sin, cos] = [Math.sin(target.heading), Math.cos(target.heading)];
    const back = target.halfLength + coupe.size.halfLength + 1;
    const speed = target.speed + 14;
    me.place(target.position.x + sin * back, target.position.z + cos * back, target.heading, speed);
    let hardest = 0;
    traffic.onHit = (_, hit) => (hardest = Math.max(hardest, hit));
    run(traffic, me, 0.5, undefined, true);
    expect(traffic.wrecks).toHaveLength(1);
    const [wreck] = traffic.wrecks;
    expect(hardest).toBeGreaterThan(9);
    expect(me.vehicle.state.speed).toBeLessThan(speed - 3);
    expect(Math.hypot(wreck!.chassis.body.velocity.x, wreck!.chassis.body.velocity.z)).toBeGreaterThan(target.speed + 1);
    me.inputs.brake = 1;
    run(traffic, me, 14, undefined, true);
    expect(Math.hypot(wreck!.chassis.body.velocity.x, wreck!.chassis.body.velocity.z)).toBeLessThan(0.3);
    expect(Number.isFinite(wreck!.position.y)).toBe(true);
  }, 60000);

  test('leaves at once when it is turned off', () => {
    const { traffic, me } = at('Ring Road', 420, 1.85);
    run(traffic, me, 1);
    expect(traffic.cars.length).toBeGreaterThan(3);
    traffic.active = false;
    expect(traffic.cars).toHaveLength(0);
    run(traffic, me, 1);
    expect(traffic.cars).toHaveLength(0);
  });
});

describe('rewinding traffic', () => {
  test('puts everyone back, and undoes accidents', () => {
    const { traffic, me } = at('Ring Road', 420, -20);
    run(traffic, me, 5);
    const moment = traffic.save();
    const before = traffic.cars.map((car) => ({ car, x: car.position.x, z: car.position.z, speed: car.speed }));
    run(traffic, me, 6);
    const [victim] = traffic.cars;
    me.place(victim!.position.x + 0.5, victim!.position.z, victim!.heading, 20);
    run(traffic, me, 0.2, undefined, true);
    expect(traffic.wrecks.length).toBeGreaterThan(0);
    traffic.load(moment);
    expect(traffic.wrecks).toHaveLength(0);
    expect(traffic.cars).toHaveLength(before.length);
    for (const { car, x, z, speed } of before) {
      expect(Math.hypot(car.position.x - x, car.position.z - z)).toBeLessThan(0.01);
      expect(car.speed).toBe(speed);
    }
    me.place(0, 0, 0);
    run(traffic, me, 3);
  }, 60000);
});
