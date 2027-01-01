import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';

interface Part {
  kind: string;
  level: string;
  vertices: number;
  triangles: number;
  tall: number;
  position: number;
  normal: number;
  what: number;
  index: number;
}

const plain = gunzipSync(readFileSync(resolve(import.meta.dirname, '../../models/people.bin')));
const start = 4 + plain.readUInt32LE(0);
const { people } = JSON.parse(plain.subarray(4, start).toString('utf8')) as { people: Part[] };

describe.each(people)('person $kind, $level', ({ level, vertices, triangles, tall, position, normal, what, index }) => {
  const at = (i: number, axis: number) => plain.readInt16LE(start + position + (i * 3 + axis) * 2) / 16000;

  test('is seen from outside: its triangles face the way their normals do', () => {
    let right = 0;
    for (let t = 0; t < triangles; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => plain.readUInt16LE(start + index + (t * 3 + k) * 2)) as [number, number, number];
      const [u, v] = [b, c].map((q) => [0, 1, 2].map((axis) => at(q, axis) - at(a, axis))) as [number[], number[]];
      const face = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const lean = [0, 1, 2].map((axis) => [a, b, c].reduce((sum, q) => sum + plain.readInt8(start + normal + q * 3 + axis), 0));
      if (face[0]! * lean[0]! + face[1]! * lean[1]! + face[2]! * lean[2]! > 0) right++;
    }
    expect(right / triangles).toBeGreaterThan(0.97);
  });

  test('is as tall as a person, and stands on the ground', () => {
    const heights = Array.from({ length: vertices }, (_, i) => at(i, 1));
    expect(Math.min(...heights)).toBeGreaterThan(-0.03);
    expect(Math.min(...heights)).toBeLessThan(0.05);
    expect(Math.max(...heights)).toBeGreaterThan(1.68 * tall);
    expect(Math.max(...heights)).toBeLessThan(1.82 * tall);
  });

  test('has no triangle that reaches from head to toe', () => {
    for (let t = 0; t < triangles; t++) {
      const corners = [0, 1, 2].map((k) => plain.readUInt16LE(start + index + (t * 3 + k) * 2));
      const heights = corners.map((i) => at(i, 1));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(level === 'fine' ? 0.5 : 0.8);
    }
  });

  test('has two arms, and everything a person wears', () => {
    const all = new Set(Array.from({ length: vertices }, (_, i) => plain.readUInt8(start + what + i)));
    const limbs = new Set([...all].map((v) => v % 4));
    const kinds = new Set([...all].map((v) => Math.floor(v / 4)));
    expect([...limbs].sort()).toEqual([0, 1, 2]);
    expect([...kinds].sort()).toEqual([0, 1, 2, 3, 4]);
  });
});
