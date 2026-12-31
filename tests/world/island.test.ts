import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { createGroundPoint } from '../../src/sim/ground';
import { unpackIsland, type IslandData } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';
import { CORNER, openedHalf } from '../../src/world/island/ribbons';

let data: IslandData;
let land: Land;

beforeAll(async () => {
  data = await unpackIsland(readFileSync('models/island.bin'));
  land = new Land(data);
});

describe('the file of the island', () => {
  test('holds an island in the sea with a mountain on it', () => {
    const { heights, n } = data.land;
    expect(heights).toHaveLength(n * n);
    let [land_, highest, lowest] = [0, -Infinity, Infinity];
    for (const h of heights) {
      if (h > 0) land_++;
      highest = Math.max(highest, h);
      lowest = Math.min(lowest, h);
    }
    const area = (land_ * 16) / 1e6;
    expect(area).toBeGreaterThan(18);
    expect(area).toBeLessThan(35);
    expect(highest).toBeGreaterThan(650);
    expect(lowest).toBeLessThan(-10);
    // Water all around.
    for (let i = 0; i < n; i++) for (const k of [i, (n - 1) * n + i, i * n, i * n + n - 1]) expect(heights[k]).toBeLessThan(0);
  });

  test('has roads of every kind, more than 50 km of them, and a town', () => {
    const kinds = new Set(data.roads.map((r) => r.kind));
    expect([...kinds].sort()).toEqual(['coast', 'dirt', 'highway', 'lane', 'pass', 'runway', 'street']);
    expect(land.roads.reduce((sum, r) => sum + r.length, 0)).toBeGreaterThan(50_000);
    expect(data.places.filter((p) => p.thing === 'townhouse' || p.thing === 'shop').length).toBeGreaterThan(150);
    expect(data.places.some((p) => p.thing === 'lighthouse')).toBe(true);
  });

  test('every joint lies on the road it names', () => {
    for (const road of land.roads) {
      for (const [joint, at] of [[road.record.start, 0], [road.record.end, road.length]] as const) {
        if (!joint) continue;
        const [own, other] = [road.pointAt(at), land.roads[joint.road]!.pointAt(joint.s)];
        expect(Math.hypot(own.x - other.x, own.z - other.z)).toBeLessThan(0.5);
        expect(Math.abs(own.y - other.y)).toBeLessThan(0.25);
      }
    }
  });
});

describe('the land', () => {
  test('meets every road at its edge, whatever the mountain does', () => {
    let checked = 0;
    for (const road of land.roads) {
      for (let s = 30; s < road.length - 30; s += 23) {
        const p = road.pointAt(s);
        if (road.record.bridge[Math.floor(s / 4)] || road.record.bridge[Math.floor(s / 4) + 1]) continue;
        for (const side of [-1, 1]) {
          const lateral = side * (p.flat + 0.35);
          const spot = road.offsetAt(s, lateral);
          const hit = land.nearestRoad(spot.x, spot.z, 1);
          if (hit && hit.road !== road) continue;
          expect(Math.abs(land.height(spot.x, spot.z) - (p.y + p.bank * side * p.flat))).toBeLessThan(1.3);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(4000);
  });

  test('roads are smooth enough to drive: no steps, no walls, no kinks', () => {
    for (const road of land.roads) {
      let last = road.pointAt(0);
      for (let s = 2; s < road.length; s += 2) {
        const p = road.pointAt(s);
        expect(Math.abs(p.grade)).toBeLessThan(0.24);
        // The sharpest is the dip where the Eagle Track comes down to the coast road.
        expect(Math.abs(p.grade - last.grade)).toBeLessThan(0.064);
        expect(Math.abs(p.curvature)).toBeLessThan(1 / 9);
        expect(p.y).toBeGreaterThan(1.5);
        last = p;
      }
    }
  });

  test('tells road from grass, sand and sea', () => {
    const out = createGroundPoint();
    const ring = land.road('Ring Road');
    const p = ring.offsetAt(4000, 1);
    expect(land.at(p.x, p.z, Infinity, out).surface.name).toBe('asphalt');
    expect(out.height).toBeCloseTo(p.y, 2);
    expect(land.at(4000, 4000, 0, out).surface.name).toBe('water');
    expect(land.at(350, -850, Infinity, out).surface.name).toBe('dirt');
    expect(out.height).toBeGreaterThan(550);
  });

  test('a bridge carries what is on it, and lets pass what is below', () => {
    const road = land.road('Lighthouse Road');
    const middle = road.record.bridge.indexOf(1) + 20;
    const p = road.pointAt(middle * 4);
    const [above, below] = [land.at(p.x, p.z, p.y + 0.4, createGroundPoint()), land.at(p.x, p.z, 0, createGroundPoint())];
    expect(above.height).toBeCloseTo(p.y, 1);
    expect(above.surface.name).toBe('asphalt');
    expect(below.height).toBeLessThan(0);
  });

  test('finds the way along a road again from a spot beside it', () => {
    const ring = land.road('Ring Road');
    for (let s = 100; s < ring.length; s += 1234) {
      const spot = ring.offsetAt(s, 3);
      const found = ring.project(spot.x, spot.z, s + 25);
      expect(Math.abs(found.s - s)).toBeLessThan(0.2);
      expect(found.lateral).toBeCloseTo(3, 1);
      const hit = land.nearestRoad(spot.x, spot.z)!;
      expect(hit.road).toBe(ring);
      expect(hit.lateral).toBeCloseTo(3, 1);
    }
  });
});

describe('where roads meet', () => {
  /** The highest step between points a hand's breadth apart, along the edge where the pavement of a side road opens into a main one. */
  const steps = () => {
    const ground = createGroundPoint();
    const at = (x: number, z: number, y: number) => land.at(x, z, y + 1, ground).height;
    const out: { name: string; step: number; at: number }[] = [];
    for (const road of land.roads) {
      for (const [joint, end] of [[road.record.start, 0], [road.record.end, road.length]] as const) {
        if (!joint || joint.side === 0) continue;
        const main = land.roads[joint.road]!;
        const flat = main.pointAt(joint.s).flat;
        const half = road.pointAt(end).half;
        let [worst, where] = [0, 0];
        for (let along = -half; along <= half; along += 0.5) {
          const a = main.offsetAt(joint.s + along, joint.side * (flat - 0.06));
          const b = main.offsetAt(joint.s + along, joint.side * (flat + 0.06));
          // Grass and gravel beside the pavement may rise.
          if (![a, b].every((p) => land.nearestRoad(p.x, p.z, 0, (r) => r === main || r === road))) continue;
          const step = Math.abs(at(a.x, a.z, a.y) - at(b.x, b.z, b.y));
          if (step > worst) [worst, where] = [step, along];
        }
        out.push({ name: `${road.record.name} into ${main.record.name}`, step: worst, at: where });
      }
    }
    return out.sort((a, b) => b.step - a.step);
  };

  test('the rounded corners are as even as they look: the ground lies where the pavement is drawn', () => {
    const ground = createGroundPoint();
    let spots = 0;
    for (const road of land.roads) {
      for (const [joint, end, way] of [[road.record.start, 0, 1], [road.record.end, road.length, -1]] as const) {
        if (!joint || joint.side === 0) continue;
        const main = land.roads[joint.road]!;
        const { flat } = main.pointAt(joint.s);
        for (let off = 0.3; off < 1.6 * CORNER[road.kind]; off += 0.7) {
          const s = end + way * (flat + off);
          const p = road.pointAt(s);
          for (const side of [-1, 1]) {
            const opened = openedHalf(land.roads, road, s, p.half, side);
            for (let lateral = p.half; lateral < opened - 0.2; lateral += 0.7) {
              const spot = road.offsetAt(s, side * lateral);
              if (main.project(spot.x, spot.z, joint.s).lateral * joint.side < flat) continue;
              const drawn = spot.y + land.seam(road, s, spot.x, spot.z);
              expect(Math.abs(land.at(spot.x, spot.z, drawn + 1, ground).height - drawn), `${road.record.name} into ${main.record.name}`).toBeLessThan(0.05);
              expect(['asphalt', 'dirt'], `${road.record.name} into ${main.record.name}, ${off.toFixed(1)} m out, ${(side * lateral).toFixed(1)} of ${opened.toFixed(1)} m aside`).toContain(ground.surface.name);
              spots++;
            }
          }
        }
      }
    }
    expect(spots).toBeGreaterThan(800);
  });

  test('there is no step to trip over', () => {
    const [worst] = steps();
    expect(worst!.step, `${worst!.name}, ${worst!.at} m from its middle`).toBeLessThan(0.06);
  });
});
