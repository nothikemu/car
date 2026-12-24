import { describe, expect, test } from 'vitest';
import {
  CHUNK,
  LANES,
  LANE_WIDTH,
  ROAD_LEFT,
  ROAD_RIGHT,
  createHighway,
  laneCenter,
  nearestLane,
  poseOnRoad,
} from '../../src/world/highway';

const highway = createHighway();

describe('the highway loop', () => {
  test('closes on itself without a kink', () => {
    expect(Math.hypot(highway.end.x, highway.end.z)).toBeLessThan(1e-3);
    expect(Math.abs(highway.end.heading)).toBeCloseTo(2 * Math.PI, 9);
  });

  test('is a whole number of chunks, between 9 and 15 km', () => {
    expect(Math.abs(highway.length / CHUNK - Math.round(highway.length / CHUNK))).toBeLessThan(1e-9);
    expect(highway.length).toBeGreaterThan(9000);
    expect(highway.length).toBeLessThan(15000);
  });

  test('bends gently and without jumps', () => {
    let last = highway.pointAt(0).curvature;
    let tightest = 0;
    for (let s = 1; s <= highway.length; s++) {
      const { curvature } = highway.pointAt(s);
      expect(Math.abs(curvature - last)).toBeLessThan(5e-5);
      tightest = Math.max(tightest, Math.abs(curvature));
      last = curvature;
    }
    expect(1 / tightest).toBeGreaterThan(400);
  });

  test('has a straight of at least 3 km from the start, for top speed runs', () => {
    for (let s = 0; s < 3000; s += 50) expect(highway.pointAt(s).curvature).toBe(0);
  });

  test('never runs within 40 m of another part of itself', () => {
    const points: { x: number; z: number }[] = [];
    for (let s = 0; s < highway.length; s += 20) points.push({ ...highway.pointAt(s) });
    const n = points.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 20; j < n; j++) {
        if (n - j + i < 20) continue;
        expect(Math.hypot(points[i]!.x - points[j]!.x, points[i]!.z - points[j]!.z)).toBeGreaterThan(40);
      }
    }
  });
});

describe('lanes', () => {
  test('sit side by side, centered on the road', () => {
    expect(laneCenter(0)).toBeCloseTo(-1.5 * LANE_WIDTH, 12);
    expect(laneCenter(LANES - 1)).toBeCloseTo(1.5 * LANE_WIDTH, 12);
  });

  test('the nearest lane to a point off the road is the edge lane on that side', () => {
    expect(nearestLane(-300)).toBe(0);
    expect(nearestLane(0.4 * LANE_WIDTH)).toBe(2);
    expect(nearestLane(300)).toBe(LANES - 1);
  });

  test('the shoulders reach past the outer lanes', () => {
    expect(ROAD_LEFT).toBeLessThan(laneCenter(0) - LANE_WIDTH / 2);
    expect(ROAD_RIGHT).toBeGreaterThan(laneCenter(LANES - 1) + LANE_WIDTH / 2);
  });
});

describe('poseOnRoad', () => {
  test('puts a car that left the road back in the nearest lane, facing along it', () => {
    for (let s = 40; s < highway.length; s += 611) {
      const lost = highway.offsetAt(s, 180);
      const pose = poseOnRoad(highway, lost.x, lost.z);
      const back = highway.project(pose.x, pose.z);
      expect(back.lateral).toBeCloseTo(laneCenter(LANES - 1), 6);
      expect(Math.abs(back.s - s)).toBeLessThan(0.01);
      expect(pose.heading).toBeCloseTo(highway.pointAt(back.s).heading, 6);
    }
  });

  test('works from kilometers away', () => {
    const pose = poseOnRoad(highway, 9000, -9000);
    expect(Math.abs(highway.project(pose.x, pose.z).lateral)).toBeLessThan(2 * LANE_WIDTH);
  });
});
