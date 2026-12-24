import { describe, expect, test } from 'vitest';
import { headingOf, quatFromHeading } from '../../src/core/math';
import { blendVehicleState, copyVehicleState, createVehicleState } from '../../src/sim/vehicle-state';

function sample(offset: number) {
  const s = createVehicleState();
  s.position = { x: offset, y: offset / 10, z: -offset };
  quatFromHeading(s.orientation, offset / 100);
  s.speed = offset;
  s.yawRate = offset / 50;
  s.accelForward = offset / 5;
  s.accelRight = -offset / 5;
  s.steeringWheel = offset / 20;
  s.brake = offset / 10;
  s.rpm = offset * 100;
  s.boost = offset / 9;
  s.gear = Math.round(offset);
  Object.assign(s.shift, { active: true, from: 1, to: 2, progress: offset / 20 });
  s.wheels.forEach((w, i) => Object.assign(w, { steer: i * 0.01 * offset, spin: offset * i, travel: 0.001 * offset }));
  return s;
}

describe('blendVehicleState', () => {
  test('returns its ends at 0 and 1', () => {
    const [a, b, out] = [sample(3), sample(8), createVehicleState()];
    const close = (x: unknown, y: unknown) =>
      expect(JSON.parse(JSON.stringify(x), round)).toEqual(JSON.parse(JSON.stringify(y), round));
    const round = (_k: string, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(10)) + 0 : v);

    close({ ...blendVehicleState(out, a, b, 0), gear: a.gear }, a);
    close(blendVehicleState(out, a, b, 1), b);
  });

  test('blends every wheel halfway', () => {
    const [a, b, out] = [sample(2), sample(6), createVehicleState()];
    blendVehicleState(out, a, b, 0.5);
    expect(out.position.x).toBeCloseTo(4, 12);
    expect(out.wheels[2].spin).toBeCloseTo((a.wheels[2].spin + b.wheels[2].spin) / 2, 12);
  });

  test('turns the short way across the half-turn seam', () => {
    const [a, b, out] = [createVehicleState(), createVehicleState(), createVehicleState()];
    quatFromHeading(a.orientation, Math.PI - 0.02);
    quatFromHeading(b.orientation, -Math.PI + 0.02);
    blendVehicleState(out, a, b, 0.5);
    expect(Math.abs(headingOf(out.orientation))).toBeCloseTo(Math.PI, 9);
  });
});

describe('copyVehicleState', () => {
  test('copies the values without sharing any object', () => {
    const [from, to] = [sample(4), createVehicleState()];
    copyVehicleState(to, from);
    expect(to).toEqual(from);
    from.position.x = 99;
    from.wheels[1].spin = 99;
    expect(to.position.x).toBe(4);
    expect(to.wheels[1].spin).not.toBe(99);
  });
});
