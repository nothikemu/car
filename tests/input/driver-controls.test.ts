import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { DriverControls, type DriveKeys } from '../../src/input/driver-controls';
import { Vehicle } from '../../src/sim/vehicle';

const G = 9.80665;
const keys = (over: Partial<DriveKeys> = {}): DriveKeys => ({ forward: false, back: false, left: false, right: false, clutch: false, ...over });

/** Holds keys for a while at a given frame rate and returns the last inputs. */
function hold(controls: DriverControls, seconds: number, fps: number, held: DriveKeys, speed = 20) {
  const frames = Math.round(seconds * fps);
  let last = controls.update(0, held, speed);
  for (let i = 0; i < frames; i++) last = controls.update(seconds / frames, held, speed);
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
    expect(hold(controls, 1, 60, keys()).steer).toBe(0);
  });

  test('a tap gives the same steering at any frame rate', () => {
    const at = (fps: number) => hold(new DriverControls(coupe), 0.25, fps, keys({ left: true })).steer;
    const reference = at(1000);
    for (const fps of [30, 60, 144]) expect(Math.abs(at(fps) / reference - 1)).toBeLessThan(0.01);
  });

  test('reaches full lock at parking speed, forward or back', () => {
    expect(hold(new DriverControls(coupe), 2, 60, keys({ right: true }), 1).steer).toBe(1);
    expect(hold(new DriverControls(coupe), 2, 60, keys({ right: true }), -1).steer).toBe(1);
  });

  test.each([30, 60, 90])('a held key asks for about 0.9 g at %i m/s', (speed) => {
    const controls = new DriverControls(coupe);
    const car = new Vehicle(coupe);
    car.reset(0, 0, 0, speed);
    for (let i = 0; i < 2000; i++) {
      car.state.speed = speed;
      car.step(0.001, { throttle: 0, brake: 0, clutch: 0, steer: controls.update(0.001, keys({ left: true }), speed).steer });
    }
    expect(Math.abs(car.state.accelRight) / G).toBeGreaterThan(0.85);
    expect(Math.abs(car.state.accelRight) / G).toBeLessThan(0.95);
  });
});
