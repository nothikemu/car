import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { unpackFleet, type FleetModels } from '../../src/render/fleet-model';
import { bowl, dissolved, hazeOf, LIP } from '../../src/render/spokes';

/** A rim with flat spokes: each covers so many degrees of every circle, 5 cm out from the middle of the wheel. */
function rim(spokes: number, degrees: number, radius = 0.25): { at: (i: number) => [number, number, number]; index: number[] } {
  const points: [number, number, number][] = [];
  const index: number[] = [];
  const quad = (r0: number, r1: number, from: number, to: number, x: number) => {
    const n = points.length;
    for (const [r, a] of [[r0, from], [r1, from], [r1, to], [r0, to]] as const) points.push([x, r * Math.cos(a), r * Math.sin(a)]);
    index.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  for (let s = 0; s < spokes; s++) {
    const from = (s / spokes) * 2 * Math.PI;
    const wide = (degrees / 180) * Math.PI;
    for (let k = 0; k < 6; k++) quad(0.02, radius, from + (k / 6) * wide, from + ((k + 1) / 6) * wide, 0.05);
  }
  // The barrel behind them is no spoke.
  for (let k = 0; k < 30; k++) quad(0.02, radius, (k / 30) * 2 * Math.PI, ((k + 1) / 30) * 2 * Math.PI, -0.08);
  return { at: (i) => points[i]!, index };
}

describe('spokes at speed', () => {
  test('a haze is as dense as the spokes are wide', () => {
    for (const [spokes, degrees] of [[5, 24], [10, 9], [6, 45]] as const) {
      const { at, index } = rim(spokes, degrees);
      const haze = hazeOf(at, index);
      expect(haze.radius).toBeCloseTo(0.25, 2);
      for (const cover of haze.cover.slice(6, 20)) expect(cover).toBeCloseTo((spokes * degrees) / 360, 1);
      for (const out of haze.out.slice(6, 20)) expect(out).toBeCloseTo(0.05, 3);
    }
  });

  test('its bowl faces outward on both sides of a car', () => {
    const { at, index } = rim(5, 30);
    for (const side of [1, -1] as const) {
      const { vertices: v, index: corners } = bowl(hazeOf(at, index), side);
      for (let t = 100 * 3; t < corners.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((axis) => v[corners[t + k]! * 8 + axis]!)) as [number[], number[], number[]];
        const [p, q] = [b, c].map((corner) => corner.map((value, axis) => value - a[axis]!)) as [number[], number[]];
        const face = p[1]! * q[2]! - p[2]! * q[1]!;
        expect(Math.sign(face)).toBe(side);
        expect(Math.sign(v[corners[t]! * 8 + 3]!)).toBe(side);
      }
    }
  });

  test('they are whole when parked, and gone at highway speed', () => {
    const at = (speed: number) => dissolved(speed / 0.34);
    expect([0, 2, 4].map(at)).toEqual([0, 0, 0]);
    expect(at(9)).toBeGreaterThan(0.1);
    expect(at(9)).toBeLessThan(0.9);
    expect(at(30)).toBe(1);
    expect(at(-30)).toBe(1);
  });
});

describe('every car of the fleet', () => {
  let fleet: FleetModels;
  beforeAll(async () => {
    fleet = await unpackFleet(readFileSync('models/fleet.bin'));
  });

  test('has rims with gaps between their spokes', () => {
    const isRim = fleet.kinds.indexOf('rim');
    expect(isRim).toBeGreaterThanOrEqual(0);
    for (const [name, { wheel, radius }] of Object.entries(fleet.models)) {
      const { vertices: v, index } = wheel[0]!;
      const corners = [...index].filter((_, k, all) => v[all[k - (k % 3)]! * 8 + 7] === isRim);
      const haze = hazeOf((i) => [v[i * 8]!, v[i * 8 + 1]!, v[i * 8 + 2]!], corners);
      expect(haze.radius, name).toBeGreaterThan(radius * 0.5);
      expect(haze.radius, name).toBeLessThan(radius);
      const mean = haze.cover.reduce((sum, c) => sum + c, 0) / haze.cover.length;
      expect(mean, name).toBeGreaterThan(0.1);
      expect(mean, name).toBeLessThanOrEqual(1);
      expect(LIP).toBeLessThan(1);
    }
  });
});
