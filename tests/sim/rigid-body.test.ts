import { describe, expect, test } from 'vitest';
import { RigidBody } from '../../src/sim/rigid-body';

const body = () => new RigidBody(1600, { x: 2600, y: 2900, z: 620 });
const run = (b: RigidBody, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 1000); i++) {
    each?.();
    b.step(0.001);
  }
};

describe('a body that tumbles through the air', () => {
  test('never gains energy, however fast it spins', () => {
    const body = new RigidBody(1600, { x: 2650, y: 2850, z: 640 });
    body.place({ x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    Object.assign(body.spin, { x: 9, y: -14, z: 21 });
    const energy = () => {
      const { spin: w, right: r, up: u, back: b } = body;
      const along = (a: typeof r) => w.x * a.x + w.y * a.y + w.z * a.z;
      return 2650 * along(r) ** 2 + 2850 * along(u) ** 2 + 640 * along(b) ** 2;
    };
    const before = energy();
    for (let i = 0; i < 20000; i++) body.step(0.001);
    expect(energy() / before).toBeLessThan(1.0001);
    expect(energy() / before).toBeGreaterThan(0.9);
  });
});

describe('a rigid body', () => {
  test('falls like anything else', () => {
    const b = body();
    run(b, 1, () => b.push(b.position, 0, -9.81 * 1600, 0));
    expect(b.velocity.y).toBeCloseTo(-9.81, 3);
    expect(b.position.y).toBeCloseTo(-4.905, 1);
  });

  test('turns when pushed off center: right of the middle and forward turns it left', () => {
    const b = body();
    const at = { x: 0, y: 0, z: 0 };
    run(b, 0.5, () => b.push(b.point(at, 1, 0, 0), 0, 0, -1000));
    expect(b.spin.y).toBeGreaterThan(0.1);
    // Its own -Z axis now points to the left.
    expect(-b.back.x).toBeLessThan(0);
  });

  test('keeps its energy while it tumbles through the air', () => {
    const b = body();
    Object.assign(b.spin, { x: 2, y: 0.5, z: 3 });
    const energy = () => {
      const { spin: w, right: r, up: u, back: k } = b;
      const [x, y, z] = [r, u, k].map((a) => w.x * a.x + w.y * a.y + w.z * a.z) as [number, number, number];
      return 2600 * x * x + 2900 * y * y + 620 * z * z;
    };
    const before = energy();
    run(b, 3);
    expect(Math.abs(energy() / before - 1)).toBeLessThan(0.02);
    expect(Math.hypot(b.orientation.x, b.orientation.y, b.orientation.z, b.orientation.w)).toBeCloseTo(1, 9);
  });

  test('a knock moves the point it hits by as much as `give` says', () => {
    const b = body();
    const at = { x: 0.9, y: 0.3, z: -2 };
    const give = b.give(at, -1, 0, 0);
    b.knock(at, -500, 0, 0);
    expect(b.speedAt({ x: 0, y: 0, z: 0 }, at).x).toBeCloseTo(-500 * give, 6);
  });
});
