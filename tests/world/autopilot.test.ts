import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';
import { Autopilot } from '../../src/world/autopilot';
import { unpackIsland } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';

let land: Land;
beforeAll(async () => {
  land = new Land(await unpackIsland(readFileSync('models/island.bin')));
});

function drive(name: string, lateral: number, speed: number, from: number, seconds: number, startAt = lateral) {
  const road = land.road(name);
  const [car, pilot, inputs] = [new Vehicle(coupe, land), new Autopilot(coupe), createDriverInputs()];
  const start = road.offsetAt(from, startAt);
  car.reset(start.x, start.z, start.heading, Math.min(speed, 12));
  let [s, worst] = [from, 0];
  for (let i = 0; i < seconds * 100; i++) {
    pilot.drive(car.state, road, lateral, speed, inputs);
    for (let k = 0; k < 10; k++) car.step(0.001, inputs);
    const at = road.project(car.state.position.x, car.state.position.z, s);
    s = at.s;
    if (i > 200) worst = Math.max(worst, Math.abs(at.lateral - lateral));
  }
  return { s, worst, speed: car.state.speed, length: road.length, car };
}

describe('Autopilot', () => {
  test('climbs the pass, hairpins and all, in its lane', () => {
    const { s, worst } = drive('Vesper Pass', 1.6, 24, 20, 75);
    expect(s).toBeGreaterThan(1000);
    expect(worst).toBeLessThan(1.3);
  });

  test('goes as fast as asked where the road allows it', () => {
    const { speed, worst } = drive('Valley Highway', 5.4, 60, 1500, 14);
    expect(speed).toBeGreaterThan(56);
    expect(worst).toBeLessThan(0.8);
  });

  test('settles into its lane from another one', () => {
    const { car, worst } = drive('Valley Highway', 5.4, 30, 1500, 12, -1.8);
    expect(worst).toBeGreaterThan(1);
    const { lateral } = land.road('Valley Highway').project(car.state.position.x, car.state.position.z);
    expect(Math.abs(lateral - 5.4)).toBeLessThan(0.2);
  });

  test('stops where the road ends', () => {
    const road = land.road('Crater Road');
    const { s, speed } = drive('Crater Road', 1.6, 20, road.length - 180, 40);
    expect(Math.abs(speed)).toBeLessThan(1);
    expect(s).toBeLessThan(road.length - 4);
  });
});
