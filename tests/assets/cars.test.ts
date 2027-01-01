import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { CATALOG } from '../../src/garage/catalog';

const models = resolve(import.meta.dirname, '../../models');

interface Part {
  node: string;
  material: string;
  at: [number, number, number];
  triangles: number;
  low: [number, number, number];
  reach: [number, number, number];
}

function load(id: string): { parts: Part[]; size: number } {
  const path = resolve(models, `${id}.car`);
  const plain = gunzipSync(readFileSync(path));
  const { parts } = JSON.parse(plain.subarray(4, 4 + plain.readUInt32LE(0)).toString('utf8')) as { parts: Part[] };
  return { parts, size: statSync(path).size };
}

/** The box around some parts, each around its own middle. */
function box(parts: Part[]) {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const { low, reach } of parts) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, low[k]!);
      max[k] = Math.max(max[k]!, low[k]! + reach[k]!);
    }
  }
  return { min, max, size: max.map((m, k) => m - min[k]!) };
}

describe.each(CATALOG)('the model of the $maker $name', ({ id, spec, lamps }) => {
  const { parts, size } = load(id);
  const of = (node: string) => parts.filter((part) => part.node === node);

  test('has its wheels where the physics expects them, and as large', () => {
    for (const [corner, side, end] of [['FL', -1, -1], ['FR', 1, -1], ['RL', -1, 1], ['RR', 1, 1]] as const) {
      const front = end < 0;
      const radius = front ? spec.tireRadiusFront : spec.tireRadiusRear;
      const wheel = of(`wheel_${corner}`);
      const [x, y, z] = wheel[0]!.at;
      expect(x).toBeCloseTo((side * (front ? spec.trackFront : spec.trackRear)) / 2, 2);
      expect(y).toBeCloseTo(radius, 2);
      expect(z).toBeCloseTo((end * spec.wheelbase) / 2, 2);
      expect(of(`hub_${corner}`)[0]!.at).toEqual(wheel[0]!.at);
      const tire = box(wheel.filter(({ material }) => material === 'tire')).size;
      expect(Math.abs(tire[1]! / 2 - radius)).toBeLessThan(0.006);
      expect(Math.abs(tire[0]! - (front ? spec.tireWidthFront : spec.tireWidthRear))).toBeLessThan(0.03);
    }
  });

  test('has a body of the size that the physics crashes with', () => {
    const painted = box(parts.filter(({ node, material }) => ['hood', 'body', 'tail'].includes(node) && ['paint', 'glass'].includes(material)));
    expect(Math.abs(painted.size[2]! / 2 - spec.size.halfLength)).toBeLessThan(0.14);
    // Without its mirrors.
    const shell = box(of('hood').filter(({ material }) => material === 'paint'));
    expect(Math.abs(shell.size[0]! / 2 - spec.size.halfWidth)).toBeLessThan(0.13);
    expect(Math.abs(painted.max[1]! - spec.size.height)).toBeLessThan(0.12);
    expect(box(of('body')).min[1]).toBeGreaterThan(0.08);
  });

  test('faces -Z, with lamps at both ends', () => {
    expect(box(of('tail').filter(({ material }) => material === 'taillight')).min[2]).toBeGreaterThan(1.5);
    const front = box(of('hood').filter(({ material }) => material === 'headlight'));
    expect(front.max[2]).toBeLessThan(-1.5);
    // The beam starts where there is a lamp, be it the main one or a lower one for fog.
    expect(lamps.up).toBeGreaterThan(front.min[1]! - 0.03);
    expect(lamps.up).toBeLessThan(front.max[1]! + 0.03);
    expect(Math.abs(-front.min[2]! - lamps.ahead)).toBeLessThan(0.3);
  });

  test('stays small enough to download quickly', () => {
    expect(size).toBeLessThan(1.6e6);
    expect(parts.reduce((sum, part) => sum + part.triangles, 0)).toBeLessThan(160_000);
  });
});
