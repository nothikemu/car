import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { unpackIsland } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';
import { Ribbons, VERGE } from '../../src/world/island/ribbons';
import { buildTile, chooseTiles, QUADS, rangeOf, sizeOf, spacingOf, tileIndex, type Tile } from '../../src/world/island/tiles';

let land: Land;
beforeAll(async () => {
  land = new Land(await unpackIsland(readFileSync('models/island.bin')));
});

const flat = (): [number, number] => [0, 0];

/** Height of a patch's triangles at a spot. */
function surface(tile: Tile, x: number, z: number): number {
  const s = spacingOf(tile.level);
  const [u, v] = [(x - tile.x) / s, (z - tile.z) / s];
  const [i, j] = [Math.min(Math.floor(u), QUADS - 1), Math.min(Math.floor(v), QUADS - 1)];
  const [a, b] = [u - i, v - j];
  const h = (di: number, dj: number) => tile.positions[((j + dj) * (QUADS + 1) + i + di) * 3 + 1]!;
  if ((i + j) % 2 === 0) return b > a ? h(0, 0) + (h(0, 1) - h(0, 0)) * b + (h(1, 1) - h(0, 1)) * a : h(0, 0) + (h(1, 0) - h(0, 0)) * a + (h(1, 1) - h(1, 0)) * b;
  return a + b < 1 ? h(0, 0) + (h(1, 0) - h(0, 0)) * a + (h(0, 1) - h(0, 0)) * b : h(1, 1) + (h(0, 1) - h(1, 1)) * (1 - a) + (h(1, 0) - h(1, 1)) * (1 - b);
}

describe('patches of land', () => {
  test('cover the whole map once, finest around the camera', () => {
    const tiles = chooseTiles({ x: 830, y: 6, z: 1600 }, 4096, flat);
    expect(tiles.reduce((sum, { level }) => sum + sizeOf(level) ** 2, 0)).toBe(8192 ** 2);
    expect(new Set(tiles.map(({ level, x, z }) => `${level} ${x} ${z}`)).size).toBe(tiles.length);
    const under = tiles.find(({ level, x, z }) => x <= 830 && z <= 1600 && x + sizeOf(level) > 830 && z + sizeOf(level) > 1600)!;
    expect(under.level).toBe(0);
    expect(tiles.length).toBeLessThan(130);
  });

  test('next to a coarser patch, a patch has already taken its shape', () => {
    const camera = { x: 100, y: 0, z: 100 };
    const tiles = chooseTiles(camera, 4096, flat);
    for (const { level, x, z } of tiles) {
      if (level === 0) continue;
      const size = sizeOf(level);
      const away = Math.hypot(Math.max(x - camera.x, 0, camera.x - x - size), Math.max(z - camera.z, 0, camera.z - z - size));
      expect(away).toBeGreaterThanOrEqual(rangeOf(level - 1));
    }
  });

  test('every other point is shared with the next level, and the rest move onto its triangles', () => {
    const fine = buildTile(land, 1, 256, 1024);
    const rough = buildTile(land, 2, 0, 1024);
    for (let j = 0; j <= QUADS; j += 1) {
      for (let i = 0; i <= QUADS; i += 1) {
        const v = j * (QUADS + 1) + i;
        const [x, z] = [256 + i * 4, 1024 + j * 4];
        // Near roads each level dips under them in its own way.
        land.height(x, z);
        if (land.clear < 14) continue;
        expect(fine.positions[v * 3 + 1]! + fine.coarse[v]!).toBeCloseTo(surface(rough, x, z), 1);
      }
    }
  });

  test('triangles face up', () => {
    const index = tileIndex();
    const { positions } = buildTile(land, 3, 0, -1024);
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
      const [ux, uz] = [positions[b * 3]! - positions[a * 3]!, positions[b * 3 + 2]! - positions[a * 3 + 2]!];
      const [vx, vz] = [positions[c * 3]! - positions[a * 3]!, positions[c * 3 + 2]! - positions[a * 3 + 2]!];
      expect(uz * vx - ux * vz).toBeGreaterThan(0);
    }
  });
});

describe('roads on the land', () => {
  test('no patch of land comes up through a road or its verge', () => {
    let [checked, worst] = [0, -Infinity];
    for (const name of ['Ring Road', 'Vesper Pass', 'Valley Highway', 'Main Street East', 'Cinder Track']) {
      const road = land.road(name);
      for (let s = 40; s < road.length - 40; s += 197) {
        const p = road.pointAt(s);
        if (road.record.bridge[Math.floor(s / 4)]) continue;
        const [tx, tz] = [Math.floor(p.x / 128) * 128, Math.floor(p.z / 128) * 128];
        const tile = buildTile(land, 0, tx, tz);
        for (let lateral = -p.flat; lateral <= p.flat; lateral += 0.7) {
          const spot = road.offsetAt(s, lateral);
          if (spot.x < tx || spot.z < tz || spot.x >= tx + 128 || spot.z >= tz + 128) continue;
          worst = Math.max(worst, surface(tile, spot.x, spot.z) - spot.y);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect(worst).toBeLessThan(-0.05);
  });

  test('strips are as wide as the road, face up, and start at the edge of the road they join', () => {
    const ribbons = new Ribbons(land);
    const lane = land.road('Market Street East');
    const [from, to] = ribbons.drawn(lane);
    const strip = ribbons.build(lane, from, to, (half) => [-half, 0, half], () => 0);
    const { x, z } = strip.origin;
    const main = land.roads[lane.record.start!.road]!;
    for (const v of [0, 1, 2]) {
      const at = main.project(strip.positions[v * 3]! + x, strip.positions[v * 3 + 2]! + z);
      expect(Math.abs(at.lateral)).toBeCloseTo(main.pointAt(at.s).flat, 0);
    }
    const middle = Math.floor(strip.positions.length / 9 / 2) * 3;
    expect(Math.hypot(strip.positions[middle * 3]! - strip.positions[middle * 3 + 6]!, strip.positions[middle * 3 + 2]! - strip.positions[middle * 3 + 8]!)).toBeCloseTo(9.2, 1);
    for (let i = 1; i < strip.normals.length; i += 3) expect(strip.normals[i]).toBeGreaterThan(0.9);
    for (let t = 0; t < strip.indices.length; t += 3) {
      const [a, b, c] = [strip.indices[t]!, strip.indices[t + 1]!, strip.indices[t + 2]!];
      const at = (v: number) => [strip.positions[v * 3]!, strip.positions[v * 3 + 2]!] as const;
      const [[ax, az], [bx, bz], [cx, cz]] = [at(a), at(b), at(c)];
      expect((bz - az) * (cx - ax) - (bx - ax) * (cz - az)).toBeGreaterThan(-0.3);
    }
    expect(VERGE).toBeGreaterThan(3);
  });
});
