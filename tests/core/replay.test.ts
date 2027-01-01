import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { kite } from '../../cars/kite';
import { Drive } from '../../src/core/drive';
import { Recorder, Replay } from '../../src/core/replay';
import { Director } from '../../src/render/tv-director';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { copyVehicleState, createVehicleState, type VehicleState } from '../../src/sim/vehicle-state';
import { loadLand } from '../race/island';

const land = await loadLand();

/** Drives for some seconds on film, and keeps what really happened at each frame. */
function film(seconds: number, { rival = false, reach = 600, traffic = false } = {}) {
  const drive = new Drive(land, coupe);
  drive.place(land.road('Ring Road'), 2600, 1.85, 25);
  if (rival) {
    const at = land.road('Ring Road').offsetAt(2620, 1.85);
    drive.add(kite).place(at.x, at.z, at.heading, 20);
  }
  drive.traffic.active = traffic;
  const recorder = new Recorder((_car, i) => `car ${i}`, () => 'someone');
  recorder.start(drive.cars);
  const seen: { time: number; state: VehicleState }[] = [];
  for (let i = 1; i <= seconds * 60; i++) {
    drive.advance(1 / 60, { ...createDriverInputs(), throttle: 0.6, steer: Math.sin(i / 50) * 0.06 });
    recorder.record(1 / 60, drive.traffic.cars, reach);
    seen.push({ time: i / 60, state: copyVehicleState(createVehicleState(), drive.state) });
  }
  return { drive, recorder, seen };
}

describe('a replay', () => {
  test('puts the cars where they were, with everything turning as it did', () => {
    const { recorder, seen } = film(4, { rival: true });
    const replay = new Replay(recorder.develop(), land);
    expect(replay.length).toBeGreaterThan(3.8);
    expect(replay.cars).toHaveLength(2);
    expect(replay.recording.cars.map(({ look }) => look)).toEqual(['car 0', 'car 1']);
    const first = replay.recording.moments[0]!.time;
    let [far, turned, revs] = [0, 0, 0];
    for (const { time, state } of seen) {
      if (time < first || time > first + replay.length) continue;
      replay.seek(time - first);
      const { position: p, wheels, rpm } = replay.me.state;
      far = Math.max(far, Math.hypot(p.x - state.position.x, p.y - state.position.y, p.z - state.position.z));
      turned = Math.max(turned, Math.abs(wheels[2].spin - state.wheels[2].spin));
      revs = Math.max(revs, Math.abs(rpm - state.rpm));
    }
    expect(far).toBeLessThan(0.02);
    expect(turned).toBeLessThan(0.15);
    expect(revs).toBeLessThan(500);
  });

  test('gives smoke and marks what they need: wheels on the ground, moving', () => {
    const { recorder } = film(2);
    const replay = new Replay(recorder.develop(), land);
    replay.seek(1.5);
    const { chassis } = replay.me.vehicle;
    const { velocity: v } = chassis.body;
    expect(Math.hypot(v.x, v.z)).toBeGreaterThan(24);
    for (const wheel of chassis.wheels) {
      expect(wheel.surface.name).toBe('asphalt');
      expect(wheel.speed * wheel.radius).toBeGreaterThan(20);
      expect(wheel.load).toBeGreaterThan(500);
      // Where the tire touches the road.
      const at = chassis.body.point({ x: 0, y: 0, z: 0 }, wheel.x, wheel.y + wheel.travel - wheel.radius, wheel.z);
      expect(Math.abs(at.y - land.at(at.x, at.z, at.y + 0.5, { height: 0, nx: 0, ny: 1, nz: 0, surface: wheel.surface }).height)).toBeLessThan(0.06);
    }
  });

  test('keeps only the last seconds, and forgets what was taken back', () => {
    const { recorder } = film(6, { reach: 3 });
    expect(recorder.length).toBeGreaterThan(2.9);
    expect(recorder.length).toBeLessThan(3.2);
    const before = recorder.length;
    recorder.rewind(1);
    expect(recorder.length).toBeLessThan(before - 0.9);
  });

  test('shows the traffic that was there', () => {
    const { recorder } = film(3, { traffic: true });
    const replay = new Replay(recorder.develop(), land);
    replay.seek(2);
    const here = replay.passers.filter((one) => one.here);
    expect(here.length).toBeGreaterThan(3);
    expect(here.some(({ velocity: v }) => Math.hypot(v.x, v.z) > 5)).toBe(true);
  });
});

describe('the director', () => {
  const { recorder } = film(40);
  const replay = new Replay(recorder.develop(), land);
  const spot = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never };
  const heightAt = (x: number, z: number, near: number) => land.at(x, z, near, spot).height;
  const direct = () => new Director(replay.length, (t, out) => replay.placeAt(t, out), heightAt, () => true);

  test('changes cameras, keeps them above the ground and the car in the picture', () => {
    const director = direct();
    const kinds = new Set<string>();
    let cuts = 0;
    let last = { x: 0, y: 0, z: 0 };
    let [worst, lowest] = [0, 9];
    for (let t = 0; t < replay.length; t += 1 / 30) {
      replay.seek(t);
      const { position: p, orientation: q, speed } = replay.me.state;
      director.update(1 / 30, t, { position: p, heading: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)), speed });
      const { position: c, target } = director;
      kinds.add(director.kind!);
      if (Math.hypot(c.x - last.x, c.z - last.z) > 6) cuts++;
      last = { ...c };
      lowest = Math.min(lowest, c.y - heightAt(c.x, c.z, c.y));
      // Angle between where the camera looks and where the car is, in shares of half the picture.
      const [ax, ay, az] = [target.x - c.x, target.y - c.y, target.z - c.z];
      const [bx, by, bz] = [p.x - c.x, p.y + 0.5 - c.y, p.z - c.z];
      const off = Math.acos(Math.min((ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz)), 1));
      if (director.kind !== 'wheel') worst = Math.max(worst, off / ((director.fov * Math.PI) / 360));
    }
    expect(kinds.size).toBeGreaterThanOrEqual(4);
    expect(cuts).toBeGreaterThan(4);
    expect(lowest).toBeGreaterThan(0.1);
    expect(worst).toBeLessThan(1.2);
  });
});
