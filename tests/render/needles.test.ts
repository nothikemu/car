import { describe, expect, test } from 'vitest';
import { createVehicleState } from '../../src/sim/vehicle-state';
import { SCALES, angleOf } from '../../src/render/cockpit/gauges';
import { Needle, Needles } from '../../src/render/cockpit/needles';

describe('a needle', () => {
  const settle = (needle: Needle, target: number, seconds: number, fps = 60) => {
    let peak = -Infinity;
    for (let i = 0; i < seconds * fps; i++) peak = Math.max(peak, needle.step(1 / fps, target));
    return peak;
  };

  test('swings past a sudden change a little, then settles on it', () => {
    const needle = new Needle(5, 0.6);
    const peak = settle(needle, 100, 0.4);
    expect(peak).toBeGreaterThan(103);
    expect(peak).toBeLessThan(118);
    settle(needle, 100, 1);
    expect(needle.angle).toBeCloseTo(100, 1);
  });

  test('moves the same at any frame rate', () => {
    const [slow, fast] = [new Needle(5, 0.6), new Needle(5, 0.6)];
    settle(slow, 80, 0.2, 30);
    settle(fast, 80, 0.2, 240);
    expect(slow.angle).toBeCloseTo(fast.angle, 0);
  });

  test('cannot leave its pins', () => {
    const needle = new Needle(5, 0.2, -10, 90);
    expect(settle(needle, 500, 1)).toBeLessThanOrEqual(90);
  });
});

describe('the gauges', () => {
  const running = () => Object.assign(createVehicleState(), { running: true, rpm: 6000, speed: 44.704, fuel: 0.5, boost: 1, coolant: 90, oil: 100, oilPressure: 5 });

  test('read what the car is doing, in the units on their faces', () => {
    const needles = new Needles();
    for (let i = 0; i < 1200; i++) needles.update(1 / 60, running());
    const near = (name: keyof typeof SCALES, reading: number) => expect(Math.abs(needles.angles[name] - angleOf(SCALES[name], reading))).toBeLessThan(1.5);
    near('tach', 6000);
    near('speed', 100);
    near('boost', 14.5);
    near('fuel', 0.5);
    near('water', 194);
    near('oil', 212);
    near('pressure', 72.5);
  });

  test('fall to rest with the ignition off', () => {
    const needles = new Needles();
    const state = running();
    for (let i = 0; i < 300; i++) needles.update(1 / 60, state);
    Object.assign(state, { running: false, rpm: 0, speed: 0 });
    for (let i = 0; i < 900; i++) needles.update(1 / 60, state);
    expect(needles.angles.tach).toBeLessThan(SCALES.tach.start + 1);
    expect(needles.angles.fuel).toBeLessThan(SCALES.fuel.start + 1);
  });

  test('sweep to the top and back when the engine is started', () => {
    const needles = new Needles();
    const state = createVehicleState();
    for (let i = 0; i < 60; i++) needles.update(1 / 60, state);
    Object.assign(state, { cranking: true });
    let peak = -Infinity;
    for (let i = 0; i < 90; i++) {
      needles.update(1 / 60, state);
      peak = Math.max(peak, needles.angles.speed);
    }
    expect(peak).toBeGreaterThan(SCALES.speed.end - 15);
  });
});
