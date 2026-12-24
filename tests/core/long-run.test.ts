import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { ROAD_LEFT, ROAD_RIGHT, createHighway } from '../../src/world/highway';

describe('a long session', () => {
  test('ten laps at 150 mph stay on the road with every number finite', () => {
    const highway = createHighway();
    const drive = new Drive(highway, coupe);
    drive.place(0, 1, 60);
    drive.autopilot = { lane: 1, speed: 67 };
    const idle = createDriverInputs();

    let [s, traveled, seconds] = [0, 0, 0];
    while (traveled < 10 * highway.length && seconds < 4000) {
      drive.advance(0.05, idle);
      seconds += 0.05;
      const { x, z } = drive.state.position;
      const at = highway.project(x, z, s);
      expect(at.lateral).toBeGreaterThan(ROAD_LEFT);
      expect(at.lateral).toBeLessThan(ROAD_RIGHT);
      traveled += highway.wrap(at.s - s + highway.length / 2) - highway.length / 2;
      s = at.s;
    }

    expect(traveled).toBeGreaterThanOrEqual(10 * highway.length);
    expect(JSON.stringify(drive.state)).not.toContain('null'); // JSON writes NaN and Infinity as null
  }, 60000);
});
