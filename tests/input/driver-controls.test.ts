import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createWishes, DriverControls, type Wishes } from '../../src/input/driver-controls';
import { Vehicle } from '../../src/sim/vehicle';
import { createVehicleState } from '../../src/sim/vehicle-state';

const G = 9.80665;
interface Keys {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  clutch: boolean;
}

const keys = ({ forward, back, left, right, clutch }: Partial<Keys> = {}): Wishes => ({
  ...createWishes(),
  throttle: Number(forward ?? false),
  brake: Number(back ?? false),
  steer: Number(right ?? false) - Number(left ?? false),
  clutch: Number(clutch ?? false),
});

/** A car going straight ahead. */
const at = (speed: number) => Object.assign(createVehicleState(), { speed });

/** Holds keys for a while at a given frame rate and returns the last inputs. */
function hold(controls: DriverControls, seconds: number, fps: number, held: Wishes, speed = 20) {
  const frames = Math.round(seconds * fps);
  let last = controls.update(0, held, at(speed));
  for (let i = 0; i < frames; i++) last = controls.update(seconds / frames, held, at(speed));
  return { ...last };
}

describe('pedals', () => {
  test('ramp up while held and drop off when released', () => {
    const controls = new DriverControls(coupe);
    const early = hold(controls, 0.1, 60, keys({ forward: true }));
    expect(early.throttle).toBeGreaterThan(0.1);
    expect(early.throttle).toBeLessThan(0.6);
    expect(hold(controls, 1, 60, keys({ forward: true })).throttle).toBe(1);
    expect(hold(controls, 0.5, 60, keys()).throttle).toBe(0);
  });

  test('back is the brake', () => {
    const last = hold(new DriverControls(coupe), 1, 60, keys({ back: true }));
    expect(last.brake).toBe(1);
    expect(last.throttle).toBe(0);
  });
});

describe('clutch', () => {
  test('goes down fast and comes up slowly enough to pull away', () => {
    const controls = new DriverControls(coupe);
    expect(hold(controls, 0.15, 60, keys({ clutch: true })).clutch).toBe(1);
    const rising = hold(controls, 0.3, 60, keys()).clutch;
    expect(rising).toBeGreaterThan(0.3);
    expect(rising).toBeLessThan(0.9);
    expect(hold(controls, 1, 60, keys()).clutch).toBe(0);
  });
});

describe('steering', () => {
  test('left is negative, right is positive', () => {
    expect(hold(new DriverControls(coupe), 0.5, 60, keys({ left: true })).steer).toBeLessThan(0);
    expect(hold(new DriverControls(coupe), 0.5, 60, keys({ right: true })).steer).toBeGreaterThan(0);
  });

  test('both keys together steer straight', () => {
    expect(hold(new DriverControls(coupe), 1, 60, keys({ left: true, right: true })).steer).toBe(0);
  });

  test('returns to center when released', () => {
    const controls = new DriverControls(coupe);
    hold(controls, 1, 60, keys({ right: true }));
    expect(hold(controls, 1.5, 60, keys()).steer).toBe(0);
  });

  test('turns the wheel no faster than a person can, without jerks, and still gets to full lock', () => {
    const controls = new DriverControls(coupe);
    const lock = (coupe.steeringLock * 180) / Math.PI;
    let [wheel, rate, fastestIn, fastestBack, worstJerk, reached] = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 480; i++) {
      const left = i < 240;
      const now = -controls.update(1 / 120, keys({ left }), at(2)).steer * lock;
      const speed = (now - wheel) * 120;
      worstJerk = Math.max(worstJerk, Math.abs(speed - rate));
      if (left) fastestIn = Math.max(fastestIn, speed);
      else fastestBack = Math.max(fastestBack, -speed);
      if (!reached && now > lock * 0.98) reached = i / 120;
      [wheel, rate] = [now, speed];
    }
    expect(fastestIn).toBeGreaterThan(320);
    expect(fastestIn).toBeLessThan(400);
    expect(fastestBack).toBeLessThan(560);
    // From one 120th of a second to the next, in degrees per second. The old wheel jumped by 900.
    expect(worstJerk).toBeLessThan(120);
    expect(reached).toBeGreaterThan(1);
    expect(reached).toBeLessThan(1.6);
    expect(wheel).toBeCloseTo(0, 1);
  });

  test('is quick where little is needed: a lane change on the highway', () => {
    const controls = new DriverControls(coupe);
    const wanted = hold(new DriverControls(coupe), 3, 60, keys({ left: true }), 30).steer;
    expect(hold(controls, 0.15, 60, keys({ left: true }), 30).steer / wanted).toBeGreaterThan(0.4);
    expect(hold(controls, 0.2, 60, keys({ left: true }), 30).steer / wanted).toBeGreaterThan(0.88);
  });

  test('a tap gives the same steering at any frame rate', () => {
    const tap = (fps: number) => hold(new DriverControls(coupe), 0.25, fps, keys({ left: true })).steer;
    const reference = tap(1000);
    for (const fps of [30, 60, 144]) expect(Math.abs(tap(fps) / reference - 1)).toBeLessThan(0.01);
  });

  test('reaches full lock at parking speed, forward or back', () => {
    expect(hold(new DriverControls(coupe), 2, 60, keys({ right: true }), 1).steer).toBe(1);
    expect(hold(new DriverControls(coupe), 2, 60, keys({ right: true }), -1).steer).toBe(1);
  });

  test.each([15, 30, 45])('a held key corners about as hard as the tires can at %i m/s, and no slide comes of it', (speed) => {
    const controls = new DriverControls(coupe);
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, speed);
    let [sum, count] = [0, 0];
    for (let i = 0; i < 4000; i++) {
      const inputs = controls.update(0.001, { ...keys({ left: true }), throttle: car.state.speed < speed ? 0.5 : 0 }, car.state);
      car.step(0.001, inputs);
      if (i > 2000) [sum, count] = [sum + Math.abs(car.state.accelRight) / G, count + 1];
      expect(Math.abs(Math.atan2(car.state.sideways, car.state.speed))).toBeLessThan(0.14);
    }
    expect(sum / count).toBeGreaterThan(1);
    expect(sum / count).toBeLessThan(1.35);
  });
});
