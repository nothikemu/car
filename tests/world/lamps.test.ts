import { describe, expect, test } from 'vitest';
import { createHighway, ROAD_RIGHT } from '../../src/world/highway';
import { LAMP_HEIGHT, LAMP_SPACING, LampRow, isLit, passingLight } from '../../src/world/lamps';

const highway = createHighway();
const row = new LampRow(highway);

describe('street lamps', () => {
  test('stand beside the road, evenly spaced, with stretches left dark', () => {
    expect(row.lamps.length).toBeGreaterThan(100);
    for (const { x, z, s } of row.lamps) {
      const at = highway.project(x, z, s);
      expect(at.lateral).toBeGreaterThan(ROAD_RIGHT - 2);
      expect(at.lateral).toBeLessThan(ROAD_RIGHT + 1);
      expect(isLit(s)).toBe(true);
    }
    const dark = Array.from({ length: Math.floor(highway.length / 100) }, (_, i) => i * 100).filter((s) => !isLit(s));
    expect(dark.length * 100).toBeGreaterThan(2000);
  });

  test('the ones around the car are found, across the start line too', () => {
    const near = row.around(20, 3, 7);
    expect(near).toHaveLength(10);
    const { x, z } = highway.pointAt(20);
    const distances = near.map((lamp) => Math.hypot(lamp.x - x, lamp.z - z));
    expect(Math.min(...distances)).toBeLessThan(LAMP_SPACING / 2 + ROAD_RIGHT + 1);
    expect(Math.max(...distances)).toBeLessThan(LAMP_SPACING * 8);
    // Three behind the start line and seven ahead of it.
    expect(near.filter((lamp) => lamp.s > highway.length / 2)).toHaveLength(3);
  });
});

describe('light passing over the car', () => {
  const along = (s: number) => {
    const { x, z } = highway.pointAt(s);
    return passingLight(row.around(s, 2, 3), x, 1, z);
  };

  test('swings from ahead to behind, brightest beside a lamp', () => {
    const lamp = row.lamps[10]!;
    const [before, beside, after] = [along(lamp.s - 20), along(lamp.s), along(lamp.s + 20)];
    // The straight runs toward -z, so ahead is negative.
    expect(before.toward.z).toBeLessThan(-0.4);
    expect(after.toward.z).toBeGreaterThan(0.4);
    expect(beside.strength).toBeGreaterThan(before.strength * 1.3);
    expect(beside.toward.y).toBeGreaterThan(0.5);
  });

  test('fades out before it jumps to the next lamp', () => {
    let last = along(600);
    for (let s = 600.25; s < 1200; s += 0.25) {
      const now = along(s);
      const turned = 1 - (now.toward.x * last.toward.x + now.toward.y * last.toward.y + now.toward.z * last.toward.z);
      if (turned > 0.02) expect(Math.max(now.strength, last.strength)).toBeLessThan(0.03);
      expect(Math.abs(now.strength - last.strength)).toBeLessThan(0.08);
      last = now;
    }
  });

  test('stays dark where there are no lamps', () => {
    expect(isLit(7000)).toBe(false);
    expect(along(7000).strength).toBe(0);
  });

  test('comes from the height of a lamp', () => {
    const lamp = row.lamps[5]!;
    const { x, z } = highway.pointAt(lamp.s);
    const { toward } = passingLight([lamp], x, 1, z);
    expect(toward.y / Math.hypot(toward.x, toward.z)).toBeCloseTo((LAMP_HEIGHT - 1) / Math.hypot(lamp.x - x, lamp.z - z), 3);
  });
});
