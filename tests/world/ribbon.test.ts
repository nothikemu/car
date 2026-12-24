import { describe, expect, test } from 'vitest';
import { CHUNK, ROAD_LEFT, ROAD_RIGHT, createHighway } from '../../src/world/highway';
import { buildRibbon, type Ribbon } from '../../src/world/ribbon';

const highway = createHighway();
const chunk = (i: number) => buildRibbon(highway, i * CHUNK, (i + 1) * CHUNK, ROAD_LEFT, ROAD_RIGHT);

const world = (r: Ribbon, vertex: number) => ({
  x: r.origin.x + r.positions[vertex * 3]!,
  z: r.origin.z + r.positions[vertex * 3 + 2]!,
});

describe('buildRibbon', () => {
  test('neighbors share their edge all the way around, including the start line', () => {
    const count = Math.round(highway.length / CHUNK);
    for (let i = 0; i < count; i++) {
      const [a, b] = [chunk(i), chunk((i + 1) % count)];
      const last = a.positions.length / 3;
      for (const side of [0, 1]) {
        const [p, q] = [world(a, last - 2 + side), world(b, side)];
        expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(1e-4);
      }
    }
  });

  test('keeps vertices close to a local origin, so they stay exact kilometers from the start', () => {
    const r = chunk(60);
    expect(Math.hypot(r.origin.x, r.origin.z)).toBeGreaterThan(500);
    for (const v of r.positions) expect(Math.abs(v)).toBeLessThan(CHUNK);
  });

  test('maps lateral offset and distance along the chunk, in meters', () => {
    const r = chunk(7);
    expect([r.uvs[0], r.uvs[1]]).toEqual([Math.fround(ROAD_LEFT), 0]);
    expect([r.uvs.at(-2), r.uvs.at(-1)]).toEqual([Math.fround(ROAD_RIGHT), CHUNK]);
  });

  test('faces up', () => {
    const r = chunk(31);
    for (let i = 0; i < r.indices.length; i += 3) {
      const [a, b, c] = [world(r, r.indices[i]!), world(r, r.indices[i + 1]!), world(r, r.indices[i + 2]!)];
      const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      expect(up).toBeGreaterThan(0);
    }
  });

  test('follows the curve within a centimeter between its vertices', () => {
    for (let i = 0; i < highway.length / CHUNK; i++) {
      const r = chunk(i);
      for (let v = 0; v + 3 < r.positions.length / 3; v += 2) {
        const [a, b] = [world(r, v), world(r, v + 2)];
        const { lateral } = highway.project((a.x + b.x) / 2, (a.z + b.z) / 2, i * CHUNK + r.uvs[v * 2 + 1]!);
        expect(Math.abs(lateral - ROAD_LEFT)).toBeLessThan(0.01);
      }
    }
  });
});
