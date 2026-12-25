import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { SURFACES } from '../../src/sim/ground';
import { Tire } from '../../src/sim/tire';

const LOAD = 4000;
const spec = coupe.tires.front;

/** Force once the tire has settled at a slip, going 30 m/s: `along` as a share of its speed, `angle` in degrees. */
function settled(along: number, angle: number, load = LOAD, surface = SURFACES.asphalt as (typeof SURFACES)[keyof typeof SURFACES]) {
  const tire = new Tire(spec);
  const rolling = 30;
  const ahead = along >= 0 ? rolling * (1 - along) : rolling / (1 + along);
  for (let i = 0; i < 2000; i++) tire.step(0.001, load, along >= 0 ? rolling : rolling, ahead, -Math.tan((angle * Math.PI) / 180) * Math.max(ahead, rolling), surface);
  return tire;
}

describe('a tire', () => {
  test('pulls hardest at a few degrees of slip, and keeps most of it when it slides', () => {
    const force = Array.from({ length: 40 }, (_, angle) => settled(0, angle).right);
    const best = force.indexOf(Math.max(...force));
    expect(best).toBeGreaterThanOrEqual(6);
    expect(best).toBeLessThanOrEqual(11);
    expect(force[best]! / LOAD).toBeCloseTo(spec.grip, 1);
    expect(force[35]! / force[best]!).toBeGreaterThan(0.75);
    expect(force[35]! / force[best]!).toBeLessThan(0.95);
  });

  test('pushes against the way it slides, whichever way that is', () => {
    expect(settled(0.05, 0).forward).toBeGreaterThan(0);
    expect(settled(-0.05, 0).forward).toBeLessThan(0);
    expect(settled(0, 4).right).toBeGreaterThan(0);
    expect(settled(0, -4).right).toBeLessThan(0);
  });

  test('has one budget for both directions', () => {
    const alone = settled(0, 8).right;
    const busy = settled(0.12, 8);
    expect(busy.right).toBeLessThan(alone * 0.85);
    expect(Math.hypot(busy.forward, busy.right)).toBeLessThanOrEqual(busy.most * 1.0001);
  });

  test('gives less per newton the harder it is pressed', () => {
    expect(settled(0, 8, 8000).right / 8000).toBeLessThan(settled(0, 8, 4000).right / 4000 - 0.03);
  });

  test('grips less and later on loose ground', () => {
    const [road, dirt] = [settled(0, 8), settled(0, 8, LOAD, SURFACES.dirt)];
    expect(dirt.right).toBeLessThan(road.right * 0.75);
    expect(settled(0, 14, LOAD, SURFACES.dirt).right).toBeGreaterThan(dirt.right);
  });

  test('holds still like a spring when nothing rolls, up to what friction allows', () => {
    const tire = new Tire(spec);
    let moved = 0;
    let speed = 0;
    for (let i = 0; i < 3000; i++) {
      tire.step(0.001, LOAD, 0, 0, speed, SURFACES.asphalt);
      speed += ((1500 + tire.right) / 400) * 0.001;
      moved += speed * 0.001;
    }
    expect(tire.right).toBeCloseTo(-1500, -1);
    expect(Math.abs(moved)).toBeLessThan(0.02);
  });

  test('does nothing in the air', () => {
    const tire = new Tire(spec);
    tire.step(0.001, 0, 40, 10, 5, SURFACES.asphalt);
    expect([tire.forward, tire.right]).toEqual([0, 0]);
  });
});
