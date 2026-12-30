import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Tape } from '../../src/core/tape';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';

const run = (car: Vehicle, seconds: number, inputs: object, tape?: Tape) => {
  const held = { ...createDriverInputs(), ...inputs };
  for (let i = 0; i < seconds * 1000; i++) {
    car.step(0.001, held);
    if (i % 10 === 9) tape?.record(0.01);
  }
};
const look = (car: Vehicle) => JSON.parse(JSON.stringify(car.state)) as Record<string, unknown>;

describe('Tape', () => {
  test('puts a car back exactly, so that the same driving leads to the same place again', () => {
    const car = new Vehicle(coupe);
    const tape = new Tape([car], 0.01, 20);
    run(car, 4, { throttle: 1 }, tape);
    run(car, 0.1, { throttle: 1, steer: 0.2 }, tape);
    const moment = look(car);
    // From here once, back, and once more.
    run(car, 2, { throttle: 0.6, steer: -0.4, handbrake: 0.5 }, tape);
    const there = look(car);
    expect(there).not.toEqual(moment);
    tape.rewind(2);
    expect(look(car)).toEqual(moment);
    run(car, 2, { throttle: 0.6, steer: -0.4, handbrake: 0.5 });
    expect(look(car)).toEqual(there);
  });

  test('goes back even over a shift, a crash and a stalled engine', () => {
    const car = new Vehicle(coupe);
    const tape = new Tape([car]);
    run(car, 3, { throttle: 1 }, tape);
    const { gear } = car.state;
    car.setMode('manual');
    car.stopEngine();
    run(car, 3, { brake: 1 }, tape);
    expect(car.state.running).toBe(false);
    tape.rewind(3.2);
    run(car, 0.01, { throttle: 1 });
    expect(car.state.running).toBe(true);
    expect(car.state.mode).toBe('automatic');
    expect(Math.abs(car.state.gear - gear)).toBeLessThanOrEqual(1);
  });

  test('remembers as far as it should and no farther', () => {
    const thing = { a: 0, deep: [{ b: true }] };
    const tape = new Tape([thing], 0.1, 2);
    for (let i = 0; i < 50; i++) {
      thing.a = i;
      thing.deep[0]!.b = i % 2 === 0;
      tape.record(0.1);
    }
    expect(tape.length).toBeGreaterThan(1.8);
    expect(tape.length).toBeLessThan(2.3);
    expect(tape.rewind(1)).toBe(true);
    expect(thing.a).toBe(39);
    expect(tape.rewind(60)).toBe(false);
    expect(thing.a).toBeGreaterThan(25);
  });
});
