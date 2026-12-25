import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { headingOf } from '../../src/core/math';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { createHighway, laneCenter } from '../../src/world/highway';

const highway = createHighway();
const idle = createDriverInputs();
const flatOut = { throttle: 1, brake: 0, steer: 0, clutch: 0, handbrake: 0 };

describe('Drive', () => {
  test('starts parked in a lane, facing along the road', () => {
    const drive = new Drive(highway, coupe);
    const { lateral } = highway.project(drive.state.position.x, drive.state.position.z);
    expect(drive.state.speed).toBe(0);
    expect(lateral).toBeCloseTo(laneCenter(2), 6);
  });

  test('shows motion that matches the frame time, however uneven the frames', () => {
    const drive = new Drive(highway, coupe);
    drive.place(100, 1, 80);
    drive.autopilot = { lane: 1, speed: 80 };
    drive.advance(0.02, idle);
    let last = { ...drive.state.position };
    for (const frame of [0.016, 0.007, 0.0334, 0.0011, 0.0004, 0.05, 0.0123]) {
      drive.advance(frame, idle);
      const now = drive.state.position;
      const moved = Math.hypot(now.x - last.x, now.z - last.z);
      expect(Math.abs(moved - drive.state.speed * frame)).toBeLessThan(4e-3);
      last = { ...now };
    }
  });

  test('placing the car jumps there at once, without a streak from the old spot', () => {
    const drive = new Drive(highway, coupe);
    drive.advance(0.0165, flatOut);
    drive.place(5000, 0, 30);
    const spot = highway.offsetAt(5000, laneCenter(0));
    expect(Math.hypot(drive.state.position.x - spot.x, drive.state.position.z - spot.z)).toBeLessThan(1e-9);
    drive.advance(0.0004, idle);
    expect(Math.hypot(drive.state.position.x - spot.x, drive.state.position.z - spot.z)).toBeLessThan(0.05);
  });

  test('returns a car that left the road to the nearest lane, stopped', () => {
    const drive = new Drive(highway, coupe);
    const lost = highway.offsetAt(4200, 250);
    drive.vehicle.reset(lost.x, lost.z, 2.5, 60);
    drive.backToRoad();
    const at = highway.project(drive.state.position.x, drive.state.position.z);
    expect(at.s).toBeCloseTo(4200, 1);
    expect(at.lateral).toBeCloseTo(laneCenter(3), 6);
    expect(headingOf(drive.state.orientation)).toBeCloseTo(headingOf({ x: 0, y: Math.sin(lost.heading / 2), z: 0, w: Math.cos(lost.heading / 2) }), 6);
    expect(drive.state.speed).toBe(0);
  });

  test('returning to the road also repairs a broken car', () => {
    const drive = new Drive(highway, coupe);
    drive.vehicle.engine.health = 0;
    drive.vehicle.engine.stop();
    drive.advance(0.1, idle);
    expect(drive.state.running).toBe(false);
    drive.backToRoad();
    for (let i = 0; i < 60; i++) drive.advance(1 / 60, idle);
    expect(drive.state.running).toBe(true);
    expect(drive.state.health).toBe(1);
  });

  test('the autopilot takes over from the player and hands back', () => {
    const drive = new Drive(highway, coupe);
    drive.place(0, 2, 30);
    drive.autopilot = { lane: 2, speed: 40 };
    for (let i = 0; i < 300; i++) drive.advance(1 / 60, { throttle: 0, brake: 1, steer: 0, clutch: 0, handbrake: 0 });
    expect(drive.state.speed).toBeGreaterThan(38);
    drive.autopilot = null;
    for (let i = 0; i < 60; i++) drive.advance(1 / 60, { throttle: 0, brake: 1, steer: 0, clutch: 0, handbrake: 0 });
    expect(drive.state.speed).toBeLessThan(32);
  });

  test('a long stall moves the car by a tenth of a second at most', () => {
    const drive = new Drive(highway, coupe);
    drive.place(0, 2, 50);
    const before = { ...drive.state.position };
    drive.advance(30, idle);
    expect(Math.hypot(drive.state.position.x - before.x, drive.state.position.z - before.z)).toBeLessThan(5.1);
  });
});
