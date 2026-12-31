import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { headingOf, MPH } from '../../src/core/math';
import { createWishes, DriverControls, type Wishes } from '../../src/input/driver-controls';
import { stick } from '../../src/input/gamepad';
import { LevelGround, SURFACES } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';

const DEGREE = Math.PI / 180;

/** Drives as a player with four keys and a space bar would. `keys` says what is held at each moment. */
function play(car: Vehicle, seconds: number, keys: (t: number) => Partial<Wishes>, watch?: (t: number) => void) {
  const controls = new DriverControls(coupe);
  for (let f = 0; f < seconds * 60; f++) {
    const inputs = controls.update(1 / 60, { ...createWishes(), ...keys(f / 60) }, car.state);
    for (let i = 0; i < 1000 / 60; i++) car.step(0.001, inputs);
    watch?.(f / 60);
  }
}

const slide = ({ state }: Vehicle) => Math.atan2(state.sideways, Math.abs(state.speed)) / DEGREE;

describe('with keys', () => {
  test.each([60, 100, 150])('a panic swerve at %i mph does not end in a spin', (mph) => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, mph * MPH);
    let worst = 0;
    play(car, 6, (t) => ({ steer: t < 0.9 ? 1 : t < 1.8 ? -1 : 0, throttle: 0.4 }), () => (worst = Math.max(worst, Math.abs(slide(car)))));
    expect(worst).toBeLessThan(25);
    expect(Math.abs(slide(car))).toBeLessThan(1);
    expect(car.state.speed).toBeGreaterThan(mph * MPH * 0.85);
  });

  test('nobody slides by accident: quick taps left and right with the gas down leave the car planted', () => {
    for (const mph of [35, 60, 90]) {
      const car = new Vehicle(coupe);
      car.reset(0, 0, 0, mph * MPH);
      let worst = 0;
      play(car, 7, (t) => ({ steer: t < 5 ? (Math.floor(t / 0.42) % 2 ? 1 : -1) : 0, throttle: 1 }), () => (worst = Math.max(worst, Math.abs(slide(car)))));
      expect(worst, `${mph} mph`).toBeLessThan(11);
      expect(Math.abs(slide(car)), `${mph} mph`).toBeLessThan(1);
    }
  });

  test('a corner taken with the gas down turns wide instead of around', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 40 * MPH);
    let worst = 0;
    play(car, 5, () => ({ steer: 1, throttle: 1 }), () => (worst = Math.max(worst, Math.abs(slide(car)))));
    expect(worst).toBeLessThan(12);
  });

  test('without traction and stability control the gas pedal alone brings the tail around', () => {
    const car = new Vehicle(coupe);
    Object.assign(car.aids, { traction: false, stability: false });
    car.reset(0, 0, 0, 40 * MPH);
    let worst = 0;
    play(car, 4, () => ({ steer: 1, throttle: 1 }), () => (worst = Math.max(worst, Math.abs(slide(car)))));
    expect(worst).toBeGreaterThan(18);
  });

  test('a tap of the handbrake starts a drift, and gas with the same key held keeps it going', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 55 * MPH);
    const seen: number[] = [];
    play(car, 7, (t) => ({ steer: 1, throttle: t > 0.7 ? 1 : 0, handbrake: t > 0.3 && t < 0.7 ? 1 : 0 }), (t) => {
      if (t > 1.5) seen.push(-slide(car));
    });
    seen.sort((a, b) => a - b);
    // Mostly between 12 and 45 degrees, never around.
    expect(seen[Math.floor(seen.length * 0.2)]).toBeGreaterThan(12);
    expect(seen.at(-1)).toBeLessThan(60);
    expect(car.state.speed / MPH).toBeGreaterThan(45);
  });

  test('letting go of everything ends a drift facing the way it goes', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 55 * MPH);
    play(car, 7, (t) => (t < 3 ? { steer: 1, throttle: t > 0.7 ? 1 : 0, handbrake: t > 0.3 && t < 0.7 ? 1 : 0 } : {}));
    expect(Math.abs(slide(car))).toBeLessThan(1.5);
    expect(car.state.speed).toBeGreaterThan(8);
  });

  test('a long pull on the handbrake turns the car around', () => {
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, 45 * MPH);
    let [turned, last] = [0, 0];
    play(car, 3, (t) => ({ steer: t < 1.4 ? 1 : 0, handbrake: t > 0.25 && t < 1.6 ? 1 : 0 }), () => {
      const heading = headingOf(car.state.orientation);
      turned += Math.atan2(Math.sin(heading - last), Math.cos(heading - last));
      last = heading;
    });
    expect(-turned / DEGREE).toBeGreaterThan(120);
  });

  test('goes straight on a dirt road without any steering', () => {
    const car = new Vehicle(coupe, new LevelGround(SURFACES.dirt));
    play(car, 6, () => ({ throttle: 1 }));
    expect(Math.abs(headingOf(car.state.orientation)) / DEGREE).toBeLessThan(6);
    expect(car.state.speed / MPH).toBeGreaterThan(45);
  });
});

describe('a stick', () => {
  test('rests in the middle, is fine near it and reaches the end', () => {
    expect(stick(0.05)).toBe(0);
    expect(stick(0.3)).toBeLessThan(0.2);
    expect(stick(-1)).toBe(-1);
    expect(stick(0.98)).toBe(1);
  });
});
