import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { headingOf } from '../../src/core/math';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { unpackIsland } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';
import type { Road } from '../../src/world/island/road';
import { SPOTS } from '../../src/world/island/spots';

let land: Land;
let ring: Road;
let highway: Road;
beforeAll(async () => {
  land = new Land(await unpackIsland(readFileSync('models/island.bin')));
  ring = land.road('Ring Road');
  highway = land.road('Valley Highway');
});

const idle = createDriverInputs();
const flatOut = { ...idle, throttle: 1 };

describe('Drive', () => {
  test('starts parked in its lane, facing along the road', () => {
    const drive = new Drive(land, coupe);
    const { x, z } = drive.state.position;
    expect(drive.state.speed).toBe(0);
    expect(ring.project(x, z).lateral).toBeCloseTo(1.85, 2);
  });

  test('every place to start from is on its road, level enough to stand on and clear of everything', () => {
    for (const spot of SPOTS) {
      const drive = new Drive(land, coupe);
      drive.placeAt(spot);
      const { x, z } = drive.state.position;
      for (let i = 0; i < 90; i++) drive.advance(1 / 60, idle);
      const now = drive.state;
      expect(Math.hypot(now.position.x - x, now.position.z - z)).toBeLessThan(0.1);
      expect(Math.abs(now.pitch) + Math.abs(now.roll)).toBeLessThan(0.05);
      expect(now.hit).toBe(0);
    }
  });

  test('shows motion that matches the frame time, however uneven the frames', () => {
    const drive = new Drive(land, coupe);
    drive.place(highway, 2600, 5.4, 60);
    drive.autopilot = { road: highway, lateral: 5.4, speed: 60 };
    for (let i = 0; i < 40; i++) drive.advance(0.02, idle);
    let last = { ...drive.state.position };
    for (const frame of [0.016, 0.007, 0.0334, 0.0011, 0.0004, 0.05, 0.0123]) {
      drive.advance(frame, idle);
      const now = drive.state.position;
      const moved = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z);
      expect(Math.abs(moved - drive.state.speed * frame)).toBeLessThan(0.02);
      last = { ...now };
    }
  });

  test('placing the car jumps there at once, without a streak from the old spot', () => {
    const drive = new Drive(land, coupe);
    drive.advance(0.0165, flatOut);
    drive.place(ring, 5000, 1.85, 30);
    const spot = ring.offsetAt(5000, 1.85);
    const away = () => Math.hypot(drive.state.position.x - spot.x, drive.state.position.z - spot.z);
    expect(away()).toBeLessThan(0.01);
    drive.advance(0.0004, idle);
    expect(away()).toBeLessThan(0.05);
  });

  test('a jump from high ground to low ground leaves the car standing on its wheels', () => {
    const drive = new Drive(land, coupe);
    const heights = [['Crater Road', 4000], ['Ring Road', 640], ['Vesper Pass', 3000], ['Lighthouse Road', 200], ['Crater Road', 2000], ['Valley Highway', 300]] as const;
    for (const [name, s] of heights) {
      const road = land.road(name);
      drive.place(road, s, 1.5, 8);
      for (let i = 0; i < 12; i++) {
        drive.advance(1 / 60, idle);
        const { x, y, z } = drive.state.position;
        const p = road.pointAt(road.project(x, z).s);
        expect(Math.abs(y - p.y)).toBeLessThan(0.3);
        expect(drive.state.hit).toBe(0);
      }
    }
  });

  test('returns a car that left the road to the nearest one, stopped, in its lane and facing the way it was going', () => {
    const drive = new Drive(land, coupe);
    const lost = ring.offsetAt(6200, 60);
    drive.vehicle.reset(lost.x, lost.z, lost.heading + Math.PI, 20);
    drive.backToRoad();
    const { position, orientation, speed } = drive.state;
    const at = ring.project(position.x, position.z);
    expect(Math.abs(at.s - 6200)).toBeLessThan(20);
    expect(at.lateral).toBeCloseTo(-1.85, 1);
    expect(Math.cos(headingOf(orientation) - ring.pointAt(at.s).heading)).toBeCloseTo(-1, 2);
    expect(speed).toBe(0);
  });

  test('returning to the road also repairs a broken car', () => {
    const drive = new Drive(land, coupe);
    drive.vehicle.engine.health = 0;
    drive.vehicle.engine.stop();
    drive.advance(0.1, idle);
    expect(drive.state.running).toBe(false);
    drive.backToRoad();
    for (let i = 0; i < 60; i++) drive.advance(1 / 60, idle);
    expect(drive.state.running).toBe(true);
    expect(drive.state.health).toBe(1);
  });

  test('knows when the car is beyond help: on its roof, or in the sea', () => {
    const drive = new Drive(land, coupe);
    const { body } = drive.vehicle.chassis;
    Object.assign(body.orientation, { x: 0, y: 0, z: 1, w: 0 });
    body.position.y += 0.9;
    for (let i = 0; i < 20; i++) drive.advance(0.05, idle);
    expect(drive.stuck).toBe(false);
    for (let i = 0; i < 60; i++) drive.advance(0.05, idle);
    expect(drive.stuck).toBe(true);
    drive.backToRoad();
    drive.advance(0.05, idle);
    expect(drive.stuck).toBe(false);

    drive.vehicle.reset(3950, 3950, 0);
    drive.advance(0.05, idle);
    expect(drive.stuck).toBe(true);
  });

  test('the autopilot takes over from the player and hands back', () => {
    const drive = new Drive(land, coupe);
    drive.place(highway, 1500, 5.4, 30);
    drive.autopilot = { road: highway, lateral: 5.4, speed: 40 };
    for (let i = 0; i < 300; i++) drive.advance(1 / 60, { ...idle, brake: 1 });
    expect(drive.state.speed).toBeGreaterThan(38);
    drive.autopilot = null;
    for (let i = 0; i < 60; i++) drive.advance(1 / 60, { ...idle, brake: 1 });
    expect(drive.state.speed).toBeLessThan(32);
  });

  test('a long stall moves the car by a tenth of a second at most', () => {
    const drive = new Drive(land, coupe);
    drive.place(highway, 1500, 5.4, 50);
    const before = { ...drive.state.position };
    drive.advance(30, idle);
    expect(Math.hypot(drive.state.position.x - before.x, drive.state.position.z - before.z)).toBeLessThan(5.1);
  });
});
