import { describe, expect, test } from 'vitest';
import { EXPOSURES, instant } from '../../src/render/darkroom';
import { PhotoCamera } from '../../src/render/photo-camera';
import { createVehicleState } from '../../src/sim/vehicle-state';

const size = { halfLength: 2.27, height: 1.24 };
const camera = (ground = 0) => {
  const one = new PhotoCamera(() => ground);
  const state = createVehicleState();
  one.reset(size);
  one.update(state, size);
  return { one, state };
};

describe('the exposures of a photo', () => {
  const all = Array.from({ length: EXPOSURES }, (_, i) => instant(i));

  test('start in the middle, so that the first look is sharp', () => {
    expect(all[0]).toEqual({ lensX: 0, lensY: 0, pixelX: 0, pixelY: 0, time: 0 });
  });

  test('cover the lens, the pixel and the time evenly', () => {
    for (const { lensX, lensY, pixelX, time } of all) {
      expect(Math.hypot(lensX, lensY)).toBeLessThanOrEqual(1);
      expect(Math.abs(pixelX)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(time)).toBeLessThanOrEqual(0.5);
    }
    const mean = (key: 'lensX' | 'lensY' | 'pixelX' | 'pixelY' | 'time') => all.reduce((sum, one) => sum + one[key], 0) / all.length;
    for (const key of ['lensX', 'lensY', 'pixelX', 'pixelY', 'time'] as const) expect(Math.abs(mean(key)), key).toBeLessThan(0.05);
    // As many in the outer half of the lens' area as in the inner one.
    const outer = all.filter(({ lensX, lensY }) => Math.hypot(lensX, lensY) > Math.SQRT1_2).length;
    expect(Math.abs(outer / all.length - 0.5)).toBeLessThan(0.06);
  });
});

describe('the photo camera', () => {
  test('starts before the car, looks at it, and is focused on it', () => {
    const { one } = camera();
    expect(one.position.z).toBeLessThan(-3);
    expect(Math.hypot(one.target.x, one.target.z)).toBeLessThan(0.01);
    expect(one.focus).toBeGreaterThan(3);
    expect(one.focus).toBeLessThan(9);
  });

  test('keeps above the ground, and on a leash', () => {
    const { one, state } = camera(0.4);
    for (let i = 0; i < 200; i++) one.turn(0, -40);
    one.update(state, size);
    expect(one.position.y).toBeGreaterThanOrEqual(0.5);
    for (let i = 0; i < 500; i++) one.walk(1, 0, 1);
    one.update(state, size);
    expect(Math.hypot(one.target.x, one.target.z)).toBeLessThan(46);
  });

  test('walks the way it looks', () => {
    const { one, state } = camera();
    const way = { x: one.target.x - one.position.x, z: one.target.z - one.position.z };
    const before = { ...one.target };
    one.walk(0, 0, 2);
    one.update(state, size);
    const went = { x: one.target.x - before.x, z: one.target.z - before.z };
    expect(went.x * way.x + went.z * way.z).toBeGreaterThan(1.99 * Math.hypot(way.x, way.z) * 0.999);
  });

  test('has an angle that fits its lens, and an opening that fits its aperture', () => {
    const { one } = camera();
    one.set({ lens: 50, aperture: 2 });
    expect(one.fov).toBeCloseTo(26.99, 1);
    expect(one.opening).toBeCloseTo(0.0125, 4);
    one.set({ lens: 24 });
    expect(one.fov).toBeCloseTo(53.13, 1);
  });

  test('says when the picture has to be taken anew', () => {
    const { one, state } = camera();
    const version = one.version;
    one.update(state, size);
    one.walk(0, 0, 0);
    expect(one.version).toBe(version);
    one.set({ light: 1 });
    one.focusOn(12);
    expect(one.version).toBe(version + 2);
    expect(one.focus).toBe(12);
  });
});
