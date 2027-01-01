import { describe, expect, test, vi } from 'vitest';
import { Rumble, shakeOf } from '../../src/input/rumble';
import { createVehicleState, type VehicleState } from '../../src/sim/vehicle-state';

const calm = (): VehicleState => createVehicleState();

describe('rumble', () => {
  test('a parked car with its engine off does not shake', () => {
    expect(shakeOf({ ...calm(), running: false }, 0)).toEqual({ strong: 0, weak: 0 });
  });

  test('a crash shakes as hard as it can, and gravel less', () => {
    const crash = shakeOf({ ...calm(), hit: 1, speed: 20 }, 0);
    expect(crash).toEqual({ strong: 1, weak: 1 });
    const state = { ...calm(), speed: 30 };
    for (const wheel of state.wheels) Object.assign(wheel, { loose: 1, load: 4000 });
    const gravel = shakeOf(state, 0);
    expect(gravel.strong).toBeGreaterThan(0.1);
    expect(gravel.weak).toBeGreaterThan(gravel.strong);
    expect(gravel.weak).toBeLessThan(0.6);
  });

  test('front tires past their best are felt before they let go', () => {
    const state = { ...calm(), speed: 30 };
    state.wheels[0].slip = state.wheels[1].slip = 0.8;
    const quiet = shakeOf(state, 0).weak;
    state.wheels[0].slip = state.wheels[1].slip = 1.5;
    expect(shakeOf(state, 0).weak).toBeGreaterThan(quiet + 0.1);
  });

  test('the motors get a few orders a second, and none when nothing happens', () => {
    const playEffect = vi.fn(async () => {});
    const pad = { vibrationActuator: { playEffect } };
    const rumble = new Rumble();
    const state = { ...calm(), running: false };
    for (let i = 0; i < 60; i++) rumble.update(1 / 60, pad, state, 1);
    expect(playEffect).not.toHaveBeenCalled();
    state.hit = 1;
    for (let i = 0; i < 60; i++) rumble.update(1 / 60, pad, state, 0.5);
    expect(playEffect.mock.calls.length).toBeGreaterThan(8);
    expect(playEffect.mock.calls.length).toBeLessThan(20);
    expect(playEffect.mock.calls[0]).toMatchObject(['dual-rumble', { strongMagnitude: 0.5, weakMagnitude: 0.5 }]);
  });

  test('whoever turns it off gets peace, and so do browsers without motors', () => {
    const playEffect = vi.fn(async () => {});
    const rumble = new Rumble();
    const state = { ...calm(), hit: 1 };
    for (let i = 0; i < 30; i++) rumble.update(1 / 60, { vibrationActuator: { playEffect } }, state, 0);
    expect(playEffect).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++) rumble.update(1 / 60, {}, state, 1);
  });
});
