import { beforeAll, describe, expect, test } from 'vitest';
import { RACES } from '../../src/race/events';
import { startLine } from '../../src/race/race';
import { Route } from '../../src/race/route';
import { FARTHEST } from '../../src/world/sky';
import { SIGHT } from '../../src/render/scene';
import { Forest } from '../../src/world/island/forest';
import type { Land } from '../../src/world/island/land';
import { GROUND, Site } from '../../src/world/fair/site';
import { spectators } from '../../src/world/fair/spectators';
import { loadLand } from '../race/island';

let land: Land;
let site: Site;
beforeAll(async () => {
  land = await loadLand();
  site = new Site(land);
});

/** Meters from a point to a wall. */
const apart = (x: number, z: number, { ax, az, bx, bz }: { ax: number; az: number; bx: number; bz: number }) => {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0), 1);
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
};

describe('the festival', () => {
  test('stands on level ground beside the runway, not on it', () => {
    for (const a of [-GROUND.half, 0, GROUND.half]) {
      for (const o of [GROUND.from, 90, GROUND.deep]) {
        const { x, y, z } = site.at(a, o);
        expect(Math.abs(y - site.y)).toBeLessThan(2.2);
        const { lateral } = land.road('Runway').project(x, z);
        expect(Math.abs(lateral)).toBeGreaterThan(land.road('Runway').pointAt(1400).half + 10);
      }
    }
  });

  test('has hundreds of people, all behind the barriers', () => {
    expect(site.people.length).toBeGreaterThan(350);
    for (const { x, z } of site.people) {
      // The front barrier, and everyone on the far side of it from the runway.
      const { lateral } = land.road('Runway').project(x, z);
      expect(lateral).toBeGreaterThan(34 + GROUND.from + 0.3);
      expect(Math.min(...site.solid.map((wall) => apart(x, z, wall as never)))).toBeGreaterThan(0.3);
    }
  });

  test('has no trees on its ground once it is there', () => {
    const inside = (forest: Forest) => {
      let count = 0;
      for (let k = 0; k < forest.count; k++) if (site.tended(forest.x[k]!, forest.z[k]!) > 0) count++;
      return count;
    };
    const wild = land.tended;
    expect(inside(new Forest(land))).toBeGreaterThan(0);
    land.tended = site.tended;
    expect(inside(new Forest(land))).toBe(0);
    land.tended = wild;
  });
});

describe('spectators', () => {
  test('come to most start lines, and keep off the road and behind something solid', () => {
    let crowded = 0;
    for (const spec of RACES) {
      const route = new Route(land, spec.route);
      const s = startLine(route, spec);
      const p = route.path.pointAt(s);
      const { people, solid, barriers } = spectators(land, [{ x: p.x, z: p.z, heading: p.heading, left: p.flat, right: p.flat }]);
      if (people.length > 10) crowded++;
      expect(solid).toHaveLength(barriers.length);
      for (const { x, z } of people) {
        const road = land.nearestRoad(x, z, 1);
        if (road) expect(Math.abs(road.lateral)).toBeGreaterThan(road.point.half);
        expect(Math.min(...solid.map((wall) => apart(x, z, wall as never)))).toBeLessThan(3);
      }
    }
    expect(crowded).toBeGreaterThanOrEqual(5);
  });
});

test('the sky lies behind everything on the island, and within sight', () => {
  const { n, cell } = land.data.land;
  expect(FARTHEST).toBeGreaterThan(n * cell * Math.SQRT2);
  expect(FARTHEST).toBeLessThan(SIGHT);
});
