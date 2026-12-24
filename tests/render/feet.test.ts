import { Matrix4, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Feet, LEGS, placeLeg, SWING, trouserShares, type LegBones } from '../../src/render/cockpit/feet';
import { createVehicleState, type VehicleState } from '../../src/sim/vehicle-state';

const state = (over: Partial<VehicleState>) => Object.assign(createVehicleState(), over);
const run = (feet: Feet, seconds: number, car: VehicleState, watch?: () => void) => {
  for (let t = 0; t < seconds; t += 1 / 120) {
    feet.update(1 / 120, car);
    watch?.();
  }
};

describe('the feet', () => {
  test('go from throttle to brake and back, and no pedal moves without a foot on it', () => {
    const feet = new Feet();
    run(feet, 0.3, state({ accelerator: 1 }));
    expect(feet.pedals).toEqual({ throttle: 1, brake: 0, clutch: 0 });
    let highest = 0;
    run(feet, 0.3, state({ brake: 1 }), () => {
      if (feet.right.across < 0.6) expect(feet.pedals.brake).toBe(0);
      highest = Math.max(highest, feet.right.lift);
    });
    expect(highest).toBeGreaterThan(0.9);
    expect(feet.pedals.brake).toBeCloseTo(1, 3);
    run(feet, 0.3, state({ accelerator: 0.5 }));
    expect(feet.pedals.throttle).toBeCloseTo(0.5, 3);
    expect(feet.right).toEqual({ across: 0, lift: 0 });
  });

  test('stay over the brake for a moment while coasting', () => {
    const feet = new Feet();
    run(feet, 0.4, state({ brake: 1 }));
    run(feet, 0.4, state({}));
    expect(feet.right.across).toBe(1);
    run(feet, 0.8, state({}));
    expect(feet.right.across).toBe(0);
  });

  test('leave the clutch alone unless there is a lever to shift', () => {
    const feet = new Feet();
    run(feet, 0.4, state({ mode: 'automatic', clutch: 1 }));
    expect([feet.left.across, feet.pedals.clutch]).toEqual([0, 0]);
    run(feet, 0.4, state({ mode: 'manual', clutch: 1 }));
    expect([feet.left.across, feet.pedals.clutch]).toEqual([1, 1]);
  });
});

describe('a leg', () => {
  const bones = (): LegBones => [new Matrix4(), new Matrix4(), new Matrix4()];
  const rest = { across: 0, lift: 0 };

  test.each(['left', 'right'] as const)('keeps its length and stays joined up whatever the %s foot does', (side) => {
    const leg = LEGS[side];
    const before = bones();
    placeLeg(leg, rest, 0, before);
    for (const [place, swing] of [[rest, SWING.throttle], [{ across: 1, lift: 0 }, SWING.clutch], [{ across: 0.5, lift: 1 }, 0]] as const) {
      const after = bones();
      placeLeg(leg, place, swing, after);
      const moved = (bone: number, p: Vector3) => p.clone().applyMatrix4(before[bone]!.clone().invert()).applyMatrix4(after[bone]!);
      expect(moved(0, leg.hip).distanceTo(leg.hip)).toBeLessThan(1e-6);
      expect(moved(0, leg.knee).distanceTo(moved(1, leg.knee))).toBeLessThan(1e-6);
      expect(moved(1, leg.ankle).distanceTo(moved(2, leg.ankle))).toBeLessThan(0.002);
      // Knees give a few centimeters at most.
      expect(moved(0, leg.knee).distanceTo(leg.knee)).toBeLessThan(0.05);
    }
  });

  test('pushes the ball of the foot forward and down with the pedal', () => {
    const [still, pressed] = [bones(), bones()];
    placeLeg(LEGS.right, rest, 0, still);
    placeLeg(LEGS.right, rest, SWING.throttle, pressed);
    const ball = new Vector3(-0.262, 0.34, -0.6);
    const [a, b] = [ball.clone().applyMatrix4(still[2]), ball.clone().applyMatrix4(pressed[2])];
    expect(a.distanceTo(ball)).toBeLessThan(1e-6);
    expect(b.z).toBeLessThan(a.z);
    expect(b.y).toBeLessThan(a.y - 0.02);
  });

  test('its trousers follow the thigh above the knee and the shin below', () => {
    const { right } = LEGS;
    expect(trouserShares(right, 0.4)).toEqual([1, 0, 0]);
    expect(trouserShares(right, -0.2)).toEqual([0, 1, 0]);
    for (let z = -0.45; z < 0.6; z += 0.05) expect(trouserShares(right, z).reduce((a, b) => a + b)).toBeCloseTo(1, 6);
  });
});
