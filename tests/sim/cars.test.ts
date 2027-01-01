import { describe, expect, test } from 'vitest';
import { CATALOG } from '../../src/garage/catalog';
import { condor } from '../../cars/condor';
import { finch } from '../../cars/finch';
import { kite } from '../../cars/kite';
import { osprey } from '../../cars/osprey';
import { gheppio } from '../../cars/gheppio';
import { coupe } from '../../cars/coupe';
import { MPH } from '../../src/core/math';
import type { CarSpec } from '../../src/sim/car-spec';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { LevelGround, SURFACES } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';

const CARS = CATALOG.map(({ spec }) => spec);
const DT = 0.001;
const idle = createDriverInputs();

/** Seconds from a standing start to 60 mph, with launch control. */
function launch(spec: CarSpec, ground = new LevelGround()): number {
  const car = new Vehicle(spec, ground);
  for (let t = 0; t < 1.5; t += DT) car.step(DT, { ...idle, throttle: 1, brake: 1 });
  let t = 0;
  for (; t < 20 && car.state.speed < 60 * MPH; t += DT) car.step(DT, { ...idle, throttle: 1 });
  return t;
}

/** Most cornering a car keeps up at 45 mph, in multiples of its weight, turning in ever more. The first swing does not count. */
function cornering(spec: CarSpec): number {
  const car = new Vehicle(spec);
  car.reset(0, 0, 0, 20);
  let [best, steady] = [0, 0];
  for (let t = 0; t < 7; t += DT) {
    car.step(DT, { ...idle, steer: Math.min(t / 14, 1), throttle: car.state.speed < 20 ? 0.5 : 0.1 });
    steady += ((Math.abs(car.state.yawRate) * car.state.speed) / 9.81 - steady) * (DT / 0.8);
    best = Math.max(best, steady);
  }
  return best;
}

describe('the cars', () => {
  // 0 to 60 mph on a road and on gravel, in seconds, and cornering in g.
  test.each([
    { spec: finch, road: [4.6, 5.3], gravel: [6, 8], corner: [1.05, 1.25] },
    { spec: condor, road: [4.4, 5.2], gravel: [7, 9.5], corner: [0.88, 1.06] },
    { spec: kite, road: [3.1, 3.7], gravel: [3.4, 4.1], corner: [1.08, 1.28] },
    { spec: osprey, road: [4.3, 5.2], gravel: [4.4, 5.6], corner: [0.8, 1] },
    { spec: coupe, road: [3, 3.6], gravel: [5, 7], corner: [1.1, 1.3] },
    { spec: gheppio, road: [2.9, 3.4], gravel: [4.2, 6], corner: [1.25, 1.55] },
  ])('$spec.id drives like the car it is meant to be', ({ spec, road, gravel, corner }) => {
    const times = { road: launch(spec), gravel: launch(spec, new LevelGround(SURFACES.gravel)), corner: cornering(spec) };
    expect(times.road).toBeGreaterThan(road[0]!);
    expect(times.road).toBeLessThan(road[1]!);
    expect(times.gravel).toBeGreaterThan(gravel[0]!);
    expect(times.gravel).toBeLessThan(gravel[1]!);
    expect(times.corner).toBeGreaterThan(corner[0]!);
    expect(times.corner).toBeLessThan(corner[1]!);
  });

  test.each(CARS)('$id shifts up through all its gears and never past the red line', (spec) => {
    const car = new Vehicle(spec);
    let [most, highest] = [0, 0];
    for (let t = 0; t < 45; t += DT) {
      car.step(DT, { ...idle, throttle: 1 });
      most = Math.max(most, car.state.rpm);
      highest = Math.max(highest, car.state.gear);
    }
    expect(highest).toBe(spec.gearbox.ratios.length);
    expect(most).toBeLessThan(spec.engine.redlineRpm + 250);
    expect(car.engine.health).toBe(1);
  });

  test.each(CARS)('$id stands still on its wheels and leaves no one behind', (spec) => {
    const car = new Vehicle(spec);
    for (let t = 0; t < 3; t += DT) car.step(DT, idle);
    expect(Math.abs(car.state.speed)).toBeLessThan(0.02);
    expect(Math.abs(car.state.position.y)).toBeLessThan(0.03);
    for (const wheel of car.state.wheels) expect(wheel.load).toBeGreaterThan(spec.massKg * 1.5);
  });
});

describe('driven wheels', () => {
  /** How much of each axle's rubber slips under full power in second gear, without traction control. */
  function spin(spec: CarSpec): { front: number; rear: number } {
    const car = new Vehicle(spec, new LevelGround(SURFACES.grass));
    car.aids.traction = false;
    car.reset(0, 0, 0, 8);
    let [front, rear] = [0, 0];
    for (let t = 0; t < 1.2; t += DT) {
      car.step(DT, { ...idle, throttle: 1 });
      const { wheels } = car.state;
      front = Math.max(front, wheels[0].slip, wheels[1].slip);
      rear = Math.max(rear, wheels[2].slip, wheels[3].slip);
    }
    return { front, rear };
  }

  test('spin at the front of a front-drive car, at the back of a rear-drive one, and everywhere with four driven', () => {
    const [front, rear, all] = [spin(finch), spin(condor), spin(kite)];
    expect(front.front).toBeGreaterThan(front.rear * 4);
    expect(rear.rear).toBeGreaterThan(rear.front * 4);
    expect(all.front).toBeGreaterThan(0.5);
    expect(all.rear).toBeGreaterThan(0.5);
  });

  test('pull a front-drive car straight when it slides, and push a rear-drive one around', () => {
    const turned = (spec: CarSpec) => {
      const car = new Vehicle(spec);
      Object.assign(car.aids, { traction: false, stability: false });
      car.reset(0, 0, 0, 18);
      for (let t = 0; t < 1.5; t += DT) car.step(DT, { ...idle, steer: 0.22, throttle: 1 });
      return Math.abs(Math.atan2(car.state.sideways, car.state.speed));
    };
    expect(turned(condor)).toBeGreaterThan(turned(finch) * 3);
  });
});
