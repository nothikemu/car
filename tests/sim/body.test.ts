import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Body, roadHeight } from '../../src/sim/body';
import { Vehicle } from '../../src/sim/vehicle';

const DEGREE = Math.PI / 180;
const G = 9.80665;

const hold = (forward: number, right: number, speed = 0, seconds = 3) => {
  const body = new Body(coupe);
  for (let t = 0; t < seconds; t += 0.001) body.step(0.001, speed * t, forward, right);
  return body;
};

describe('the body on its springs', () => {
  test('stands level when nothing pushes it', () => {
    const { heave, pitch, roll } = hold(0, 0);
    // Even a good road is a few millimeters off flat.
    expect(Math.abs(heave)).toBeLessThan(0.008);
    expect(Math.abs(pitch)).toBeLessThan(0.15 * DEGREE);
    expect(Math.abs(roll)).toBeLessThan(0.2 * DEGREE);
  });

  test('dives under braking, squats under power, and leans out of a corner', () => {
    const level = hold(0, 0);
    expect((hold(-G, 0).pitch - level.pitch) / DEGREE).toBeCloseTo(-1.05, 1);
    expect((hold(G, 0).pitch - level.pitch) / DEGREE).toBeGreaterThan(0.6);
    // Turning left pushes the car left, so it leans to the right.
    expect((hold(0, -G).roll - level.roll) / DEGREE).toBeCloseTo(-1.9, 1);
  });

  test('swings past once and calms down, like a car on good dampers', () => {
    const body = new Body(coupe);
    const seen: number[] = [];
    for (let t = 0; t < 2; t += 0.001) {
      body.step(0.001, 0, -G, 0);
      seen.push(body.pitch / DEGREE);
    }
    expect(Math.min(...seen)).toBeLessThan(-1.12);
    expect(Math.min(...seen)).toBeGreaterThan(-1.6);
    expect(Math.abs(seen.at(-1)! - seen.at(-300)!)).toBeLessThan(0.02);
  });

  test('works harder the faster it goes, but stays calm on a highway', () => {
    const shake = (speed: number) => {
      const body = new Body(coupe);
      let [sum, worst, count] = [0, 0, 0];
      for (let t = 0; t < 20; t += 0.001) {
        body.step(0.001, speed * t, 0, 0);
        if (t < 2) continue;
        sum += body.heave ** 2;
        worst = Math.max(worst, Math.abs(body.heave));
        count++;
      }
      return { typical: Math.sqrt(sum / count), worst };
    };
    const fast = shake(60);
    expect(fast.typical).toBeGreaterThan(0.0012);
    expect(fast.typical).toBeLessThan(0.009);
    expect(fast.worst).toBeLessThan(0.03);
  });
});

describe('the car on the road', () => {
  test('keeps its wheels on the ground while the body moves over them', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 40);
    for (let i = 0; i < 2500; i++) car.step(0.001, { throttle: 0, brake: 0.8, steer: 0.2, clutch: 0 });
    const { position, pitch, roll, wheels, trip } = car.state;
    const [front, rear] = [-coupe.wheelbase / 2, coupe.wheelbase / 2];
    [[-coupe.trackFront / 2, front], [coupe.trackFront / 2, front], [-coupe.trackRear / 2, rear], [coupe.trackRear / 2, rear]].forEach(([x, z], i) => {
      const chassis = position.y + x! * Math.sin(roll) - z! * Math.sin(pitch);
      expect(chassis + wheels[i]!.travel).toBeCloseTo(roadHeight(trip - z!, x!), 3);
    });
    expect(pitch).toBeLessThan(-0.5 * DEGREE);
  });
});
