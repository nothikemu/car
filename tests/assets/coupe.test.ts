import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';

const file = resolve(import.meta.dirname, '../../public/models/coupe.glb');

interface Gltf {
  nodes: { name: string; mesh?: number; translation?: [number, number, number] }[];
  meshes: { primitives: { attributes: { POSITION: number }; material: number }[] }[];
  accessors: { min: number[]; max: number[] }[];
  materials: { name: string }[];
}

const bytes = readFileSync(file);
const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as Gltf;

const node = (name: string) => {
  const found = gltf.nodes.find((n) => n.name === name);
  if (!found) throw new Error(`The model has no "${name}"`);
  return found;
};

/** Size of a node's mesh, around its own pivot. */
function bounds(name: string) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { attributes } of gltf.meshes[node(name).mesh!]!.primitives) {
    const a = gltf.accessors[attributes.POSITION]!;
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, a.min[i]!);
      max[i] = Math.max(max[i]!, a.max[i]!);
    }
  }
  return { min, max, size: max.map((m, i) => m - min[i]!) };
}

describe('the coupe model', () => {
  test.each([
    ['FL', -1, -1],
    ['FR', 1, -1],
    ['RL', -1, 1],
    ['RR', 1, 1],
  ] as const)('wheel %s sits where the physics expects it', (corner, side, end) => {
    const front = end < 0;
    const radius = front ? coupe.tireRadiusFront : coupe.tireRadiusRear;
    const [x, y, z] = node(`wheel_${corner}`).translation!;

    expect(x).toBeCloseTo((side * (front ? coupe.trackFront : coupe.trackRear)) / 2, 2);
    expect(y).toBeCloseTo(radius, 2);
    expect(z).toBeCloseTo((end * coupe.wheelbase) / 2, 2);
    expect(node(`hub_${corner}`).translation).toEqual(node(`wheel_${corner}`).translation);

    const { size } = bounds(`wheel_${corner}`);
    expect(Math.abs(size[1]! / 2 - radius)).toBeLessThan(0.005);
    expect(Math.abs(size[0]! - (front ? coupe.tireWidthFront : coupe.tireWidthRear))).toBeLessThan(0.02);
  });

  test('is the size of a real coupe', () => {
    const { min, max, size } = bounds('body');
    expect(size[2]).toBeGreaterThan(4.4);
    expect(size[2]).toBeLessThan(4.8);
    expect(max[1]).toBeGreaterThan(1.2);
    expect(max[1]).toBeLessThan(1.35);
    expect(min[1]).toBeGreaterThan(0.08);
  });

  test('faces -Z, with the tail lights at +Z', () => {
    const light = gltf.materials.findIndex((m) => m.name === 'taillight');
    const part = gltf.meshes[node('body').mesh!]!.primitives.find((p) => p.material === light)!;
    expect(gltf.accessors[part.attributes.POSITION]!.min[2]).toBeGreaterThan(2);
  });

  test('stays small enough to download quickly', () => {
    expect(statSync(file).size).toBeLessThan(3e6);
  });
});
