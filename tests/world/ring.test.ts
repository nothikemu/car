import { beforeAll, describe, expect, test } from 'vitest';
import type { Land } from '../../src/world/island/land';
import { createPiles, Mason, PAINTS, paintOf } from '../../src/world/island/mason';
import { Ring, ROW, WIDE, type Falling } from '../../src/world/ring';
import { loadLand } from '../race/island';

let land: Land;
let walls: { ax: number; az: number; bx: number; bz: number }[];
const DAY: Falling = { from: { x: 0.5, y: 0.7, z: 0.5 }, direct: [5, 4.6, 4], sky: 3.5, haze: 0.00006 };
beforeAll(async () => {
  land = await loadLand();
  const mason = new Mason();
  for (const place of land.data.places) mason.build(place, createPiles(), 0, 0);
  walls = mason.solid.filter((one) => one.kind === 'wall');
});

const read = (ring: Ring, row: number, column: number) => [...ring.data.subarray((row * WIDE + column) * 4, (row * WIDE + column) * 4 + 4)] as [number, number, number, number];
const way = (i: number) => {
  const angle = ((i + 0.5) / WIDE) * 2 * Math.PI - Math.PI;
  return [Math.cos(angle), Math.sin(angle)] as const;
};

/** How far one sees from a place before there is a wall. */
function sight(x: number, z: number, dx: number, dz: number): number {
  let nearest = Infinity;
  for (const { ax, az, bx, bz } of walls) {
    if (Math.abs(ax - x) > 120 || Math.abs(az - z) > 120) continue;
    const [ex, ez] = [bx - ax, bz - az];
    const across = dx * ez - dz * ex;
    if (Math.abs(across) < 1e-9) continue;
    const t = ((ax - x) * ez - (az - z) * ex) / across;
    const u = ((ax - x) * dz - (az - z) * dx) / across;
    if (t > 0 && u >= 0 && u <= 1) nearest = Math.min(nearest, t);
  }
  return nearest;
}

describe('the ring around the car', () => {
  test.each([['Main Street East', 120], ['Harbor Avenue', 200], ['Ring Road', 560]])('knows the walls around %s', (name, s) => {
    const ring = new Ring(land);
    const at = land.road(name).offsetAt(s, 2);
    ring.fill(at, DAY, 1);
    expect(ring.count).toBeGreaterThan(8);
    let [checked, off] = [0, 0];
    for (let i = 0; i < WIDE; i++) {
      const [dx, dz] = way(i);
      const real = sight(at.x, at.z, dx, dz);
      const n = read(ring, ROW.near, i)[0];
      if (real > 74 && n < 0) continue;
      checked++;
      if (n < 0) {
        off++;
        continue;
      }
      const [nx, nz, plane] = read(ring, ROW.plane, n);
      if (Math.abs(plane / (dx * nx + dz * nz) - real) > 0.6) off++;
    }
    expect(checked).toBeGreaterThan(60);
    expect(off / checked).toBeLessThan(0.05);
  });

  test('a spot on a wall is somewhere between its ends', () => {
    const ring = new Ring(land);
    const at = land.road('Main Street East').offsetAt(120, 2);
    ring.fill(at, DAY, 1);
    for (let i = 0; i < WIDE; i++) {
      const [n] = read(ring, ROW.near, i);
      if (n < 0) continue;
      const [dx, dz] = way(i);
      const [nx, nz, plane, from] = read(ring, ROW.plane, n);
      const [, , , side] = read(ring, ROW.heights, n);
      const away = plane / (dx * nx + dz * nz);
      const along = (dx * away * -nz + dz * away * nx) * side + from;
      const wide = read(ring, ROW.color, n)[3];
      expect(along).toBeGreaterThan(-0.05);
      expect(along).toBeLessThan(wide + 0.05);
    }
  });

  test('sees the volcano from the valley, and nothing over the sea', () => {
    const ring = new Ring(land);
    const at = land.road('Valley Highway').pointAt(2400);
    ring.fill(at, DAY, 1);
    const slopes = Array.from({ length: WIDE }, (_, i) => read(ring, ROW.far, i)[3]);
    expect(Math.max(...slopes)).toBeGreaterThan(0.12);
    const cape = land.road('Lighthouse Road').pointAt(1200);
    ring.fill(cape, DAY, 1);
    const open = Array.from({ length: WIDE }, (_, i) => read(ring, ROW.far, i)[3]).filter((slope) => slope < 0.002).length;
    expect(open).toBeGreaterThan(WIDE * 0.3);
  });

  test('sees trees on a road through the woods', () => {
    const ring = new Ring(land);
    const road = land.road('Cinder Track');
    let most = 0;
    for (let s = 200; s < road.length; s += 300) {
      ring.fill(road.pointAt(s), DAY, 1);
      most = Math.max(most, Array.from({ length: WIDE }, (_, i) => read(ring, ROW.near, i)[1]).filter((away) => away > 0).length);
    }
    expect(most).toBeGreaterThan(WIDE * 0.5);
  });

  test('takes a small part of a frame', () => {
    const ring = new Ring(land);
    const road = land.road('Main Street East');
    for (let s = 20; s < 60; s += 1) ring.fill(road.pointAt(s), DAY, 1);
    const start = performance.now();
    for (let s = 60; s < 160; s += 1) ring.fill(road.pointAt(s), DAY, 1);
    expect((performance.now() - start) / 100).toBeLessThan(1.5);
  });
});

test('houses have all kinds of paint', () => {
  const many = new Array<number>(PAINTS.length).fill(0);
  for (const { seed } of land.data.places) many[paintOf((seed % 1000) / 1000)]!++;
  expect(Math.min(...many)).toBeGreaterThan(20);
});
