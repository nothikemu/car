import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import type { Obstacle } from '../../src/sim/ground';
import { unpackIsland } from '../../src/world/island/data';
import { Forest, KINDS } from '../../src/world/island/forest';
import { Land } from '../../src/world/island/land';

let land: Land;
let forest: Forest;
let took = 0;
beforeAll(async () => {
  land = new Land(await unpackIsland(readFileSync('models/island.bin')));
  const started = performance.now();
  forest = new Forest(land);
  took = performance.now() - started;
});

describe('the forest', () => {
  test('has tens of thousands of trees of every kind, planted in a moment', () => {
    const kinds = KINDS.map((_, k) => forest.kind.reduce((sum, kind) => sum + Number(kind === k), 0));
    expect(forest.count).toBeGreaterThan(40_000);
    expect(forest.count).toBeLessThan(170_000);
    for (const count of kinds) expect(count).toBeGreaterThan(100);
    expect(took).toBeLessThan(4000);
  });

  test('stands on the ground, off the roads and out of the houses', () => {
    for (let k = 0; k < forest.count; k += 37) {
      const [x, z] = [forest.x[k]!, forest.z[k]!];
      expect(Math.abs(land.height(x, z) - forest.y[k]!)).toBeLessThan(0.35);
      // Palms grow out of the paved square by the harbor.
      if (KINDS[forest.kind[k]!] !== 'palm') expect(land.clear).toBeGreaterThan(1);
      expect(forest.y[k]).toBeGreaterThan(0.8);
    }
    for (const place of land.data.places) {
      if (place.thing !== 'townhouse') continue;
      const [sin, cos] = [Math.sin(place.heading), Math.cos(place.heading)];
      const middle = { x: place.x + (sin * place.deep) / 2, z: place.z + (cos * place.deep) / 2 };
      forest.around(middle.x, middle.z, 3, () => expect.fail('a tree grows through a house'));
    }
  });

  test('finds the trees around a spot, and offers their trunks to run into', () => {
    const k = forest.kind.findIndex((kind) => kind === 2);
    const [x, z] = [forest.x[k]!, forest.z[k]!];
    let seen = 0;
    forest.around(x, z, 40, (tree) => {
      seen++;
      expect(Math.abs(forest.x[tree]! - x)).toBeLessThanOrEqual(40);
    });
    let real = 0;
    for (let i = 0; i < forest.count; i++) if (Math.abs(forest.x[i]! - x) <= 40 && Math.abs(forest.z[i]! - z) <= 40) real++;
    expect(seen).toBe(real);
    const out: Obstacle[] = [];
    land.obstacles(x, z, 2, out);
    expect(out.some((o) => o.kind === 'post' && Math.hypot(o.x - x, o.z - z) < 0.01 && o.radius > 0.15)).toBe(true);
  });

  test('throws shade on what is behind a tree, and none on open ground', () => {
    const k = forest.kind.findIndex((kind, i) => kind === 2 && forest.scale[i]! > 1);
    const toward = { x: 0.8, y: 0.4, z: 0.45 };
    const l = Math.hypot(toward.x, toward.y, toward.z);
    const way = { x: toward.x / l, y: toward.y / l, z: toward.z / l };
    const crown = { x: forest.x[k]!, y: forest.y[k]! + 6.4 * forest.scale[k]!, z: forest.z[k]! };
    expect(forest.lightAt({ x: crown.x - way.x * 9, y: crown.y - way.y * 9, z: crown.z - way.z * 9 }, way)).toBeLessThan(0.2);
    const runway = land.road('Runway').pointAt(800);
    expect(forest.lightAt({ x: runway.x, y: runway.y + 1, z: runway.z }, way)).toBe(1);
  });
});
