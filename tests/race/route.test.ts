import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { RACES } from '../../src/race/events';
import { abilityOf } from '../../src/race/ability';
import { RacingLine } from '../../src/race/racing-line';
import { Route } from '../../src/race/route';
import { SURFACES } from '../../src/sim/ground';
import type { Land } from '../../src/world/island/land';
import { STEP } from '../../src/world/island/road';
import { loadLand } from './island';

let land: Land;
beforeAll(async () => {
  land = await loadLand();
});
const race = (id: string) => RACES.find((r) => r.id === id)!;

describe('Route', () => {
  test('every race has a route without jumps or kinks', () => {
    for (const { route: spec, name } of RACES) {
      const { path } = new Route(land, spec);
      for (let s = 0; s < path.length - STEP; s += STEP) {
        const [a, b] = [path.pointAt(s), path.pointAt(s + STEP)];
        expect(Math.hypot(b.x - a.x, b.z - a.z), `${name} at ${s}`).toBeCloseTo(STEP, 0);
        expect(Math.abs(b.y - a.y), `${name} at ${s}`).toBeLessThan(1.1);
        expect(Math.abs(a.curvature), `${name} at ${s}`).toBeLessThan(1 / 4);
      }
    }
  });

  test('stays on the pavement, also through junctions', () => {
    const ground = { height: 0, nx: 0, ny: 1, nz: 0, surface: SURFACES.asphalt };
    for (const { route: spec, name } of RACES) {
      const { path } = new Route(land, spec);
      for (let s = 0; s < path.length; s += STEP) {
        const p = path.pointAt(s);
        expect(['asphalt', 'dirt', 'concrete'], `${name} at ${s}`).toContain(land.at(p.x, p.z, p.y + 1, ground).surface.name);
      }
    }
  });

  test('leads from one road into the next', () => {
    const { turns, path, closed } = new Route(land, race('harbor').route);
    expect(closed).toBe(true);
    expect(turns).toHaveLength(3);
    // Turned all the way around once.
    let turned = 0;
    for (let s = 0; s < path.length; s += 1) turned += path.pointAt(s).curvature;
    expect(Math.abs(turned)).toBeCloseTo(2 * Math.PI, 0);
  });
});

describe('RacingLine', () => {
  test('keeps to the pavement with room for the car', () => {
    for (const { route: spec, name } of RACES) {
      const route = new Route(land, spec);
      const { lateral } = new RacingLine(route, abilityOf(coupe));
      for (let k = 0; k < route.count; k++) {
        if (route.left[k]! + route.right[k]! < 3) continue;
        expect(lateral[k]!, `${name} at ${k * STEP}`).toBeGreaterThan(-route.left[k]! + 1.3);
        expect(lateral[k]!, `${name} at ${k * STEP}`).toBeLessThan(route.right[k]! - 1.3);
      }
    }
  });

  test('is wider than the road through bends, and faster', () => {
    const route = new Route(land, race('climb').route);
    const line = new RacingLine(route, abilityOf(coupe));
    const tightest = (values: ArrayLike<number>) => Math.max(...Array.from(values, Math.abs));
    const middle = Array.from({ length: route.count }, (_, k) => route.path.pointAt(k * STEP).curvature);
    expect(tightest(line.curvature)).toBeLessThan(tightest(middle) * 0.95);
    const mean = (values: Float32Array) => values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean(line.speed)).toBeGreaterThan(mean(line.laneSpeed));
  });

  test('never asks for more braking than a car has', () => {
    const { speed } = new RacingLine(new Route(land, race('island').route), abilityOf(coupe));
    for (let k = 1; k < speed.length; k++) expect((speed[k - 1]! ** 2 - speed[k]! ** 2) / (2 * STEP)).toBeLessThan(13);
  });
});
