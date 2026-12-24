import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { beforeAll, describe, expect, test } from 'vitest';
import { bendArm } from '../../src/render/cockpit/arm';
import { rimCenter, unpackHands, type HandsModel } from '../../src/render/cockpit/hands-model';
import { SteeringHands } from '../../src/render/cockpit/steering-hands';

const DEGREE = Math.PI / 180;

describe('the hands file', () => {
  let model: HandsModel;
  beforeAll(async () => {
    model = await unpackHands(new Uint8Array(readFileSync(new URL('../../models/hands.bin', import.meta.url))));
  });

  test('has a full set of weights for every point, and poses for every joint', () => {
    const { position, weight, joint, index } = model.glove;
    const count = position.length / 3;
    expect([weight.length, joint.length]).toEqual([count * 4, count * 4]);
    expect(Math.max(...index)).toBe(count - 1);
    for (let i = 0; i < count; i += 41) expect(weight[i * 4]! + weight[i * 4 + 1]! + weight[i * 4 + 2]! + weight[i * 4 + 3]!).toBeCloseTo(1, 4);
    for (const pose of Object.values(model.poses)) expect([pose.turns.length, pose.places.length]).toEqual([26, 26]);
  });

  test('agrees with the wheel about where its rim runs', () => {
    for (const [angle, x, y] of model.rim.samples) {
      const at = rimCenter(model.rim, angle);
      expect(at.x).toBeCloseTo(x, 5);
      expect(at.y).toBeCloseTo(y, 5);
    }
  });
});

describe('hands on the wheel', () => {
  const run = (hands: SteeringHands, seconds: number, wheel: (t: number) => number, reach = false, check?: () => void) => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      hands.update(1 / 60, wheel(t), reach);
      check?.();
    }
  };

  test('rest a little above a quarter to three', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 1, () => 0);
    expect(hands.right.angle).toBeCloseTo(15 * DEGREE);
    expect(hands.left.angle).toBeCloseTo(165 * DEGREE);
  });

  test('turn with the wheel in a gentle bend, without letting go', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 1, (t) => 40 * DEGREE * Math.min(t * 2, 1), false, () => expect(hands.right.lift + hands.left.lift).toBe(0));
    expect(hands.right.angle).toBeCloseTo(55 * DEGREE, 1);
    expect(hands.left.angle).toBeCloseTo(205 * DEGREE, 1);
  });

  test('pass the wheel from hand to hand in a tight turn, and one always holds it', () => {
    for (const speed of [180, 420, 700]) {
      const hands = new SteeringHands(15 * DEGREE);
      let grips = 0;
      let lifted = false;
      run(hands, 430 / speed, (t) => speed * DEGREE * t, false, () => {
        expect(Math.min(hands.right.lift, hands.left.lift)).toBe(0);
        // Neither hand ends up on the far side of the wheel.
        expect(Math.cos(hands.right.angle)).toBeGreaterThan(-0.35);
        expect(Math.cos(hands.left.angle)).toBeLessThan(0.35);
        if (hands.right.lift > 0 && !lifted) grips++;
        lifted = hands.right.lift > 0;
      });
      expect(grips).toBeGreaterThan(0);
    }
  });

  test('go back to where they started once the car runs straight', () => {
    const hands = new SteeringHands(15 * DEGREE);
    const wheel = (t: number) => 400 * DEGREE * Math.max(0, Math.min(t, 1, 2.4 - t));
    run(hands, 5, wheel);
    expect(hands.right.angle).toBeCloseTo(15 * DEGREE, 2);
    expect(hands.left.angle).toBeCloseTo(165 * DEGREE, 2);
  });

  test('settle back on the wheel in a long bend, instead of hanging on where a sharp turn left them', () => {
    const hands = new SteeringHands(15 * DEGREE);
    const wheel = (t: number) => DEGREE * (t < 0.4 ? 300 * t : Math.max(30, 120 - 300 * (t - 0.4)));
    run(hands, 3, wheel);
    expect(hands.right.angle).toBeCloseTo(45 * DEGREE, 1);
    expect(hands.left.angle).toBeCloseTo(195 * DEGREE, 1);
  });

  test('the right hand reaches for the shifter quickly and comes back, while the left holds on', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 0.24, () => 0, true, () => expect(hands.left.lift).toBe(0));
    expect(hands.right.away).toBe(1);
    run(hands, 0.8, () => 0, false);
    expect(hands.right.away).toBe(0);
    expect(hands.right.lift).toBe(0);
  });
});

describe('an arm', () => {
  const shoulder = new Vector3(0.2, 1, 0.5);
  const down = new Vector3(0.3, -1, 0);

  test('bends at the elbow so that both halves keep their length', () => {
    const wrist = new Vector3(0.2, 0.85, 0.05);
    const elbow = bendArm(shoulder, wrist, 0.3, 0.262, down);
    expect(elbow.distanceTo(shoulder)).toBeCloseTo(0.3, 5);
    expect(elbow.distanceTo(wrist)).toBeCloseTo(0.262, 5);
    expect(elbow.y).toBeLessThan(0.9);
  });

  test('straightens when the hand is too far away', () => {
    const wrist = new Vector3(0.2, 1, -0.5);
    const elbow = bendArm(shoulder, wrist, 0.3, 0.262, down);
    expect(elbow.distanceTo(wrist)).toBeGreaterThan(0.262);
    expect(elbow.y).toBeCloseTo(1, 3);
  });
});
