import { describe, expect, test } from 'vitest';
import { RoadPath, closeLoop, straight, turn } from '../../src/world/road-path';

describe('RoadPath', () => {
  test('a straight runs toward -Z', () => {
    const p = new RoadPath(straight(100)).pointAt(40);
    expect(p.x).toBeCloseTo(0, 12);
    expect(p.z).toBeCloseTo(-40, 12);
    expect(p.heading).toBe(0);
  });

  test('a left turn ends at its angle, to the left', () => {
    const path = new RoadPath([...turn(90, 500, 0)]);
    const { end } = path;
    expect(path.length).toBeCloseTo((Math.PI / 2) * 500, 9);
    expect(end.heading).toBeCloseTo(Math.PI / 2, 9);
    expect(end.x).toBeCloseTo(-500, 6);
    expect(end.z).toBeCloseTo(-500, 6);
  });

  test('a right turn goes the other way', () => {
    const path = new RoadPath([...turn(-90, 500, 0)]);
    const { end } = path;
    expect(end.x).toBeCloseTo(500, 6);
    expect(end.heading).toBeCloseTo(-Math.PI / 2, 9);
  });

  test('a spiral eases curvature in and out and still turns the full angle', () => {
    const path = new RoadPath([...turn(60, 600, 150)]);
    expect(path.pointAt(0).curvature).toBeCloseTo(0, 12);
    expect(path.pointAt(75).curvature).toBeCloseTo(1 / 1200, 12);
    expect(path.pointAt(path.length / 2).curvature).toBeCloseTo(1 / 600, 12);
    expect(path.end.heading).toBeCloseTo(Math.PI / 3, 9);
  });

  test('refuses a turn too short for its spirals', () => {
    expect(() => turn(5, 600, 150)).toThrow(/spiral/i);
  });

  test('distances wrap around the end', () => {
    const path = new RoadPath([...straight(100), ...turn(90, 300, 60)]);
    expect(path.pointAt(path.length + 30)).toEqual(path.pointAt(30));
    expect(path.pointAt(-10).z).toBeCloseTo(path.pointAt(path.length - 10).z, 9);
  });

  test('moving along the path covers the distance it says', () => {
    const path = new RoadPath([...straight(50), ...turn(120, 420, 120), ...turn(-70, 450, 100)]);
    const n = 200000;
    let sum = 0;
    let a = { ...path.pointAt(0) };
    for (let i = 1; i <= n; i++) {
      const b = path.pointAt(((path.length - 1e-6) * i) / n);
      sum += Math.hypot(b.x - a.x, b.z - a.z);
      a = { ...b };
    }
    expect(sum).toBeCloseTo(path.length, 4);
  });
});

describe('closeLoop', () => {
  const square = () => closeLoop([straight(1000), turn(90, 400, 100), 'free', turn(90, 400, 100), 'free', turn(90, 400, 100), straight(700), turn(90, 400, 100)], 120);

  test('brings the end back to the start', () => {
    const { end } = new RoadPath(square());
    expect(Math.hypot(end.x, end.z)).toBeLessThan(1e-6);
    expect(end.heading).toBeCloseTo(2 * Math.PI, 9);
  });

  test('makes the length a whole number of chunks', () => {
    const { length } = new RoadPath(square());
    expect(Math.abs(length / 120 - Math.round(length / 120))).toBeLessThan(1e-9);
  });

  test('refuses a loop whose turns do not add up to a full circle', () => {
    expect(() => closeLoop(['free', turn(90, 400, 100), 'free', turn(90, 400, 100)], 120)).toThrow(/circle/i);
  });

  test('refuses a loop that would need a straight of negative length', () => {
    expect(() =>
      closeLoop(['free', turn(180, 400, 100), 'free', turn(90, 400, 100), straight(9000), turn(90, 400, 100)], 120),
    ).toThrow(/straight/i);
  });
});

describe('project', () => {
  const path = new RoadPath(closeLoop([straight(1000), turn(90, 400, 100), 'free', turn(90, 400, 100), 'free', turn(90, 400, 100), straight(700), turn(90, 400, 100)], 120));

  const offset = (s: number, lateral: number) => {
    const p = path.pointAt(s);
    return { x: p.x + Math.cos(p.heading) * lateral, z: p.z - Math.sin(p.heading) * lateral };
  };

  test('finds distance and side for points beside the road', () => {
    for (let s = 3; s < path.length; s += 137.3) {
      for (const lateral of [-60, -5.5, 0, 1.8, 40]) {
        const { x, z } = offset(s, lateral);
        const found = path.project(x, z);
        expect(Math.abs(found.s - s)).toBeLessThan(1e-3);
        expect(Math.abs(found.lateral - lateral)).toBeLessThan(1e-3);
      }
    }
  });

  test('gives the same answer from a nearby hint', () => {
    for (let s = 3; s < path.length; s += 97.7) {
      const { x, z } = offset(s, 4);
      const found = path.project(x, z, s - 25);
      expect(Math.abs(found.s - s)).toBeLessThan(1e-3);
      expect(Math.abs(found.lateral - 4)).toBeLessThan(1e-3);
    }
  });

  test('works across the start line from a hint on the other side', () => {
    const { x, z } = offset(2, 3);
    expect(path.project(x, z, path.length - 5).s).toBeCloseTo(2, 3);
  });

  test('stays finite far away from the road', () => {
    for (const [x, z] of [[5000, 5000], [-8000, 300], [0, 9000]] as const) {
      const found = path.project(x, z);
      expect(Number.isFinite(found.s) && Number.isFinite(found.lateral)).toBe(true);
      expect(found.s).toBeGreaterThanOrEqual(0);
      expect(found.s).toBeLessThan(path.length);
    }
  });
});
