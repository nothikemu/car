import { readFileSync } from 'node:fs';
import { Matrix4, Vector3 } from 'three';
import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createWishes, DriverControls } from '../../src/input/driver-controls';
import { bendArm, placeBones, type ArmPose } from '../../src/render/cockpit/arm';
import { rimCenter, unpackHands, type HandsModel } from '../../src/render/cockpit/hands-model';
import { SteeringHands } from '../../src/render/cockpit/steering-hands';
import { createVehicleState } from '../../src/sim/vehicle-state';

const DEGREE = Math.PI / 180;
/** Meters per second, as in a parking lot. */
const CREEPING = 3;

let model: HandsModel;
beforeAll(async () => {
  model = await unpackHands(new Uint8Array(readFileSync(new URL('../../models/hands.bin', import.meta.url))));
});

describe('the hands file', () => {
  test('has a full set of weights for every point, and poses for every joint', () => {
    const { position, weight, joint, index } = model.glove;
    const count = position.length / 3;
    expect([weight.length, joint.length]).toEqual([count * 4, count * 4]);
    expect(Math.max(...index)).toBe(count - 1);
    for (let i = 0; i < count; i += 41) expect(weight[i * 4]! + weight[i * 4 + 1]! + weight[i * 4 + 2]! + weight[i * 4 + 3]!).toBeCloseTo(1, 4);
    for (const pose of Object.values(model.poses)) expect([pose.turns.length, pose.places.length]).toEqual([26, 26]);
  });

  test('dresses an arm that bends the way the game bends it, with every bit of cloth held by its bones', () => {
    const { shoulder, elbow, wrist, pole } = Object.fromEntries(Object.entries(model.arm).map(([name, at]) => [name, new Vector3(...at)])) as unknown as ArmPose;
    const bent = bendArm(shoulder, wrist, shoulder.distanceTo(elbow), elbow.distanceTo(wrist), pole);
    expect(bent.distanceTo(elbow)).toBeLessThan(0.0005);

    for (const { position, bones, index, open } of [model.sleeve, model.sewing]) {
      expect([bones.length, open.length]).toEqual([position.length, position.length / 3]);
      expect(index.reduce((a, b) => Math.max(a, b))).toBeLessThan(open.length);
      for (let i = 0; i < bones.length; i += 3) expect(bones[i]! + bones[i + 1]! + bones[i + 2]!).toBeCloseTo(1, 4);
    }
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
      hands.update(1 / 60, wheel(t), CREEPING, reach);
      check?.();
    }
  };

  test('rest a little above a quarter to three', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 1, () => 0);
    expect(hands.right.angle).toBeCloseTo(15 * DEGREE);
    expect(hands.left.angle).toBeCloseTo(165 * DEGREE);
  });

  test('go along with the wheel for more than a quarter turn, without letting go', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 1.1, (t) => 85 * DEGREE * Math.min(t, 1), false, () => expect(hands.right.lift + hands.left.lift + hands.right.open + hands.left.open).toBeLessThan(1e-6));
    expect(hands.right.angle).toBeCloseTo(100 * DEGREE, 1);
    expect(hands.left.angle).toBeCloseTo(250 * DEGREE, 1);
  });

  /** A key held to full lock and let go, as the player's own controls turn it. */
  const toLockAndBack = (check: (hands: SteeringHands, wheel: number, rate: number, t: number) => void, side: 'left' | 'right' = 'left') => {
    const [controls, hands] = [new DriverControls(coupe), new SteeringHands(15 * DEGREE)];
    const car = Object.assign(createVehicleState(), { speed: CREEPING });
    let last = 0;
    for (let i = 0; i < 120 * 5; i++) {
      const t = i / 120;
      const wheel = -controls.update(1 / 120, { ...createWishes(), steer: t < 2 ? (side === 'left' ? -1 : 1) : 0 }, car).steer * coupe.steeringLock;
      hands.update(1 / 120, wheel, CREEPING, false);
      check(hands, wheel, (wheel - last) * 120, t);
      last = wheel;
    }
  };

  test.each(['left', 'right'] as const)('pass the wheel from hand to hand in a tight turn to the %s, one of them always holding it', (side) => {
    let [grips, lifted] = [0, false];
    toLockAndBack((hands, _wheel, _rate, t) => {
      expect(Math.min(hands.right.lift, hands.left.lift)).toBe(0);
      expect(Math.min(hands.right.open, hands.left.open)).toBeLessThan(0.5);
      // Each hand keeps to its own half of the wheel, give or take. The arms never cross, and the hands never touch.
      expect(hands.right.x).toBeGreaterThan(-0.55);
      expect(hands.left.x).toBeLessThan(0.55);
      expect(hands.right.x).toBeGreaterThan(hands.left.x);
      expect(Math.hypot(hands.right.x - hands.left.x, hands.right.y - hands.left.y) * model.rim.radius).toBeGreaterThan(0.085);
      const up = hands.right.lift + hands.left.lift > 0;
      if (up && !lifted && t < 1.4) grips++;
      lifted = up;
    }, side);
    expect(grips).toBeGreaterThanOrEqual(3);
    expect(grips).toBeLessThanOrEqual(6);
  });

  test('move like arms do: no jolts, no superhuman speed, and they meet the rim at its own speed', () => {
    const { radius } = model.rim;
    const before = { x: 1, y: 0, vx: 0, vy: 0, lift: 0 };
    let [landings, fastest, hardest] = [0, 0, 0];
    toLockAndBack(({ right }, _wheel, rate, t) => {
      const [vx, vy] = [(right.x - before.x) * radius * 120, (right.y - before.y) * radius * 120];
      if (t > 0.05) {
        fastest = Math.max(fastest, Math.hypot(vx, vy));
        hardest = Math.max(hardest, Math.hypot(vx - before.vx, vy - before.vy) * 120);
      }
      if (before.lift > 0 && right.lift === 0 && t < 1.4) {
        landings++;
        const rim = [-Math.sin(right.angle) * rate * radius, Math.cos(right.angle) * rate * radius] as const;
        expect(Math.hypot(vx - rim[0], vy - rim[1])).toBeLessThan(0.45);
      }
      Object.assign(before, { x: right.x, y: right.y, vx, vy, lift: right.lift });
    });
    expect(landings).toBeGreaterThan(0);
    // Meters per second and per second squared.
    expect(fastest).toBeLessThan(3.2);
    expect(hardest).toBeLessThan(60);
  });

  test('let the wheel run back through loose fingers, and have it again when it is straight', () => {
    let loose = 0;
    toLockAndBack((hands, wheel, _rate, t) => {
      if (t > 2.3 && t < 2.9) {
        expect(hands.right.lift + hands.left.lift).toBe(0);
        loose += Math.min(hands.right.open, hands.left.open) / 72;
      }
      if (t > 4.5) {
        expect(wheel).toBeCloseTo(0, 3);
        expect(hands.right.open + hands.left.open).toBeLessThan(0.01);
        expect(Math.abs(hands.right.angle - 15 * DEGREE)).toBeLessThan(9 * DEGREE);
        expect(Math.abs(hands.left.angle - 165 * DEGREE)).toBeLessThan(9 * DEGREE);
      }
    });
    expect(loose).toBeGreaterThan(0.25);
  });

  test('come to rest near where they started when the wheel is held at full lock', () => {
    const hands = new SteeringHands(15 * DEGREE);
    run(hands, 4, (t) => 450 * DEGREE * Math.min(t / 1.3, 1));
    expect(Math.abs(hands.right.angle - 29 * DEGREE)).toBeLessThan(10 * DEGREE);
    expect(Math.abs(hands.left.angle - 179 * DEGREE)).toBeLessThan(10 * DEGREE);
    expect(hands.right.lift + hands.left.lift).toBe(0);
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

  test('turning the hand twists the cuff and leaves the elbow alone', () => {
    const pose = { shoulder, elbow: new Vector3(0.24, 0.78, 0.3), wrist: new Vector3(0.2, 0.85, 0.05), thumb: new Vector3(1, 0.3, 0), pole: down };
    const place = (thumb: Vector3) => {
      const bones = [new Matrix4(), new Matrix4(), new Matrix4()] as const;
      placeBones({ ...pose, thumb }, bones);
      return bones;
    };
    const [flat, turned] = [place(pose.thumb), place(new Vector3(0.1, 1, 0.2))];
    for (const bone of flat) expect(bone.determinant()).toBeCloseTo(1, 5);
    expect(turned[0].equals(flat[0])).toBe(false);
    expect(turned[1].equals(flat[1]) && turned[2].equals(flat[2])).toBe(true);
  });
});
