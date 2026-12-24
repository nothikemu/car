import { describe, expect, test } from 'vitest';
import { WorldOrigin } from '../../src/render/world-origin';

describe('WorldOrigin', () => {
  test('stays put while the car is near', () => {
    const origin = new WorldOrigin();
    expect(origin.update(100, -470)).toBe(false);
    expect([origin.x, origin.z]).toEqual([0, 0]);
  });

  test('keeps the car within 480 m of the origin, wherever it goes', () => {
    const origin = new WorldOrigin();
    for (let i = 0; i < 4000; i++) {
      const [x, z] = [Math.sin(i / 90) * 6000, -i * 7.3];
      origin.update(x, z);
      expect(Math.abs(x - origin.x)).toBeLessThanOrEqual(480);
      expect(Math.abs(z - origin.z)).toBeLessThanOrEqual(480);
      expect(origin.x % 480).toBeCloseTo(0, 12);
      expect(origin.z % 480).toBeCloseTo(0, 12);
    }
  });

  test('does not flip back and forth when the car lingers at the edge', () => {
    const origin = new WorldOrigin();
    let moves = 0;
    for (let i = 0; i < 1000; i++) if (origin.update(481 + Math.sin(i) * 5, 0)) moves++;
    expect(moves).toBe(1);
  });
});
