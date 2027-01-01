import { describe, expect, test, vi } from 'vitest';
import { createWishes } from '../../src/input/driver-controls';
import { SteeringWheel, WheelSetupGuide, type WheelSetup } from '../../src/input/steering-wheel';

/** A wheel whose pedals report 1 when let go and -1 when pressed, but 0 until somebody moves them, as many do. */
class Rig {
  id = 'Some Wheel (Vendor: 1234 Product: 5678)';
  axes = [0, 0, 0, 0];
  buttons = Array.from({ length: 12 }, () => ({ pressed: false }));
}

const DT = 1 / 60;

/** Sets a wheel up the way a person would. */
function setUp(rig: Rig, { skip = false } = {}): WheelSetup | null {
  const guide = new WheelSetupGuide();
  const wait = (seconds: number) => {
    for (let t = 0; t < seconds; t += DT) guide.watch(DT, [null, rig]);
  };
  const move = (axis: number, to: number, seconds = 0.5) => {
    const from = rig.axes[axis]!;
    const steps = Math.round(seconds / DT);
    for (let i = 1; i <= steps; i++) {
      rig.axes[axis] = from + ((to - from) * i) / steps;
      guide.watch(DT, [null, rig]);
    }
  };
  const push = (button: number) => {
    rig.buttons[button]!.pressed = true;
    wait(0.1);
    rig.buttons[button]!.pressed = false;
    wait(0.1);
  };
  wait(0.2);
  expect(guide.step).toBe('left');
  move(0, -1);
  wait(0.5);
  expect(guide.step).toBe('right');
  move(0, 1, 1);
  wait(0.5);
  expect(guide.step).toBe('gas');
  move(0, 0);
  wait(0.5);
  expect(guide.step).toBe('gas');
  move(2, -1);
  move(2, 1);
  wait(0.5);
  expect(guide.step).toBe('brake');
  move(3, -1);
  move(3, 1);
  wait(0.5);
  expect(guide.step).toBe('up');
  for (const button of [4, 5, 7]) {
    if (skip) guide.skip();
    else push(button);
  }
  expect(guide.step).toBe('done');
  return guide.result;
}

describe('WheelSetupGuide', () => {
  test('learns how a wheel works from what the player does', () => {
    expect(setUp(new Rig())).toEqual({
      id: 'Some Wheel (Vendor: 1234 Product: 5678)',
      steer: { axis: 0, from: -1, to: 1 },
      gas: { axis: 2, from: 1, to: -1 },
      brake: { axis: 3, from: 1, to: -1 },
      up: 4,
      down: 5,
      handbrake: 7,
    });
  });

  test('does without paddles', () => {
    const setup = setUp(new Rig(), { skip: true })!;
    expect([setup.up, setup.down, setup.handbrake]).toEqual([undefined, undefined, undefined]);
  });

  test('cannot skip the pedals', () => {
    const guide = new WheelSetupGuide();
    guide.skip();
    expect(guide.step).toBe('left');
  });

  test('waits for the wheel to be seen', () => {
    const guide = new WheelSetupGuide();
    for (let i = 0; i < 100; i++) guide.watch(DT, [null, null]);
    expect(guide.step).toBe('left');
  });
});

describe('SteeringWheel', () => {
  const setup: WheelSetup = { id: 'Some Wheel (Vendor: 1234 Product: 5678)', steer: { axis: 0, from: -1, to: 1 }, gas: { axis: 2, from: 1, to: -1 }, brake: { axis: 3, from: 1, to: -1 }, up: 4, down: 5, handbrake: 7 };

  test('turns the car’s wheel as far as the real one', () => {
    const [rig, wishes] = [new Rig(), createWishes()];
    const wheel = new SteeringWheel(() => {});
    rig.axes = [-0.5, 0, 1, 1];
    expect(wheel.read(setup, [rig], wishes)).toBe(true);
    expect(wishes).toMatchObject({ steer: -0.5, throttle: 0, brake: 0, handbrake: 0, direct: true });
    rig.axes = [1, 0, -1, 0];
    rig.buttons[7]!.pressed = true;
    wheel.read(setup, [rig], wishes);
    expect(wishes).toMatchObject({ steer: 1, throttle: 1, handbrake: 1 });
    expect(wishes.brake).toBeCloseTo(0.5, 1);
  });

  test('a paddle shifts once for each pull', () => {
    const [rig, shift] = [new Rig(), vi.fn()];
    const wheel = new SteeringWheel(shift);
    for (const pressed of [true, true, false, true]) {
      rig.buttons[4]!.pressed = pressed;
      wheel.read(setup, [rig], createWishes());
    }
    rig.buttons[5]!.pressed = true;
    wheel.read(setup, [rig], createWishes());
    expect(shift.mock.calls).toEqual([[1], [1], [-1]]);
  });

  test('leaves the car alone when the wheel is not there', () => {
    const wishes = createWishes();
    expect(new SteeringWheel(() => {}).read(setup, [null], wishes)).toBe(false);
    expect(new SteeringWheel(() => {}).read(null, [new Rig()], wishes)).toBe(false);
    expect(wishes).toEqual(createWishes());
  });
});
