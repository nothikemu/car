import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import type { CarSpec } from '../../src/sim/car-spec';
import { collide } from '../../src/sim/contact';
import { createDriverInputs, type DriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';

const [halfLength, halfWidth] = [coupe.size.halfLength, coupe.size.halfWidth];
const at = (x: number, z: number, heading: number, speed: number, spec: CarSpec = coupe) => {
  const car = new Vehicle(spec);
  car.reset(x, z, heading, speed);
  return car;
};
/** Lets two cars run for a while and returns the hardest they hit. */
function run(a: Vehicle, b: Vehicle, seconds: number, inputs: Partial<DriverInputs> = {}): number {
  const held = { ...createDriverInputs(), ...inputs };
  let hardest = -1;
  for (let i = 0; i < seconds * 1000; i++) {
    a.step(0.001, held);
    b.step(0.001, held);
    hardest = Math.max(hardest, collide(a.chassis, b.chassis));
  }
  return hardest;
}
const momentum = (...cars: Vehicle[]) => cars.reduce((sum, { chassis: { body } }) => [sum[0]! + body.velocity.x * body.mass, sum[1]! + body.velocity.z * body.mass], [0, 0]);

describe('collide', () => {
  test('cars that pass with room to spare leave each other alone', () => {
    expect(collide(at(0, 0, 0, 20).chassis, at(2 * halfWidth + 0.05, 0, 0, 25).chassis)).toBe(-1);
    expect(collide(at(0, 0, 0, 20).chassis, at(0, 2 * halfLength + 0.05, 0, 25).chassis)).toBe(-1);
  });

  test('a car that runs into the back of another pushes it on and slows down itself', () => {
    const [front, behind] = [at(0, 0, 0, 10), at(0, 2 * halfLength + 0.5, 0, 18)];
    const before = momentum(front, behind);
    const hardest = run(front, behind, 0.3);
    expect(hardest).toBeGreaterThan(6.5);
    expect(hardest).toBeLessThan(8.2);
    expect(front.state.speed).toBeGreaterThan(13);
    expect(behind.state.speed).toBeLessThan(14.4);
    expect(front.state.speed).toBeGreaterThan(behind.state.speed);
    // Neither made nor lost: only rolling and drag took a little.
    expect(momentum(front, behind)[1]! / before[1]!).toBeGreaterThan(0.97);
    expect(momentum(front, behind)[1]! / before[1]!).toBeLessThan(1.01);
    expect(front.state.hit).toBeGreaterThan(0.05);
  });

  test('a heavy one hardly notices a light one', () => {
    const van = { ...coupe, massKg: 6400 };
    const [heavy, light] = [at(0, 0, 0, 0, van), at(0, 2 * halfLength + 0.3, 0, 12)];
    run(heavy, light, 0.25);
    expect(heavy.state.speed).toBeLessThan(3.6);
    expect(light.state.speed).toBeLessThan(3.2);
  });

  test('a push against the rear corner from the side turns a car around', () => {
    const [front, beside] = [at(0, 0, 0, 24), at(2 * halfWidth + 0.4, 2.8, 0.2, 25)];
    front.aids.stability = beside.aids.stability = false;
    run(front, beside, 0.5);
    // Its tail was pushed to the left, so its nose went right.
    expect(front.state.yawRate).toBeLessThan(-0.15);
  });

  test('side by side they lean on each other without passing through, and nobody takes off', () => {
    const [left, right] = [at(0, 0, -0.06, 30), at(2 * halfWidth + 0.15, 0, 0.06, 30)];
    let least = Infinity;
    const held = { ...createDriverInputs(), throttle: 0.3 };
    for (let i = 0; i < 1500; i++) {
      left.step(0.001, held);
      right.step(0.001, held);
      collide(left.chassis, right.chassis);
      least = Math.min(least, Math.hypot(right.state.position.x - left.state.position.x, right.state.position.z - left.state.position.z));
      expect(Math.abs(left.state.position.y)).toBeLessThan(0.1);
    }
    expect(least).toBeGreaterThan(2 * halfWidth - 0.12);
    expect(Math.abs(left.state.speed - 30)).toBeLessThan(4);
  });

  test('one that flies over another does not touch it', () => {
    const [low, high] = [at(0, 0, 0, 10), at(0.4, 0.5, 0, 10)];
    high.chassis.body.position.y += 1.6;
    expect(collide(low.chassis, high.chassis)).toBe(-1);
  });
});
