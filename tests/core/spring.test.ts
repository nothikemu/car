import { describe, expect, test } from 'vitest';
import { Spring } from '../../src/core/spring';

const follow = (spring: Spring, seconds: number, fps: number, goal = 1) => {
  let highest = 0;
  for (let i = 0; i < seconds * fps; i++) highest = Math.max(highest, spring.step(1 / fps, goal));
  return highest;
};

describe('a spring', () => {
  test('gets where it is told to go, whatever the frame rate, even in one long stall', () => {
    for (const fps of [10, 30, 60, 240]) {
      const spring = new Spring(12);
      follow(spring, 2, fps);
      expect(spring.value).toBeCloseTo(1, 4);
    }
    const halfway = (fps: number) => {
      const spring = new Spring(12);
      follow(spring, 0.2, fps);
      return spring.value;
    };
    expect(Math.abs(halfway(30) - halfway(240))).toBeLessThan(0.02);
  });

  test('swings past only when it is lightly damped', () => {
    expect(follow(new Spring(20, 1), 2, 120)).toBeLessThan(1.0001);
    const highest = follow(new Spring(20, 0.5), 2, 120);
    expect(highest).toBeGreaterThan(1.1);
    expect(highest).toBeLessThan(1.25);
  });

  test('can be put somewhere at rest', () => {
    const spring = new Spring(20, 0.5);
    follow(spring, 0.1, 60);
    spring.set(3);
    expect(spring.step(0.1, 3)).toBe(3);
  });
});
