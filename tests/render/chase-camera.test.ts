import { describe, expect, test } from 'vitest';
import { quatFromHeading } from '../../src/core/math';
import { ChaseCamera, fitFov } from '../../src/render/chase-camera';
import { createVehicleState, type VehicleState } from '../../src/sim/vehicle-state';

/** Exact state of a car circling at constant speed. */
function circling(t: number, speed: number, yawRate: number): VehicleState {
  const s = createVehicleState();
  const h = yawRate * t;
  const r = speed / yawRate;
  s.position = { x: r * (Math.cos(h) - 1), y: 0, z: -r * Math.sin(h) };
  quatFromHeading(s.orientation, h);
  s.speed = speed;
  s.yawRate = yawRate;
  s.accelRight = -speed * yawRate;
  return s;
}

function film(seconds: number, frame: () => number, speed = 40, yawRate = 0.22) {
  const camera = new ChaseCamera();
  camera.snap(circling(0, speed, yawRate));
  let t = 0;
  while (t < seconds) {
    const dt = Math.min(frame(), seconds - t);
    t += dt;
    camera.update(dt, circling(t, speed, yawRate));
  }
  return camera;
}

describe('ChaseCamera', () => {
  test('gives the same view at any frame rate', () => {
    let seed = 3;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const reference = film(3, () => 1 / 1000);
    for (const frame of [() => 1 / 30, () => 1 / 60, () => 1 / 144, () => 0.004 + random() * 0.05]) {
      const camera = film(3, frame);
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(Math.abs(camera.position[axis] - reference.position[axis])).toBeLessThan(1e-3);
        expect(Math.abs(camera.target[axis] - reference.target[axis])).toBeLessThan(1e-3);
      }
      expect(camera.fov).toBeCloseTo(reference.fov, 9);
    }
  });

  test('rides behind and above the car, looking past it', () => {
    const state = createVehicleState();
    state.position = { x: 100, y: 0, z: -50 };
    const camera = new ChaseCamera();
    camera.snap(state);
    expect(camera.position.x).toBeCloseTo(100, 9);
    expect(camera.position.z).toBeGreaterThan(-50 + 4);
    expect(camera.position.y).toBeGreaterThan(1);
    expect(camera.target.z).toBeLessThan(-50);
  });

  test('keeps a rigid distance at constant speed, however fast', () => {
    const offset = (speed: number, frames: number) => {
      const camera = new ChaseCamera();
      const state = createVehicleState();
      state.speed = speed;
      camera.snap(state);
      const seen: number[] = [];
      for (let i = 0; i < frames; i++) {
        state.position.z -= speed / 60;
        camera.update(1 / 60, state);
        seen.push(camera.position.z - state.position.z);
      }
      return Math.max(...seen) - Math.min(...seen);
    };
    expect(offset(90, 300)).toBeLessThan(1e-9);
  });

  test('trails the turn, so the car noses into the bend on screen', () => {
    const camera = film(4, () => 1 / 60, 40, 0.3);
    const car = circling(4, 40, 0.3);
    // Heading of the view, compared with the car's.
    const view = Math.atan2(-(camera.target.x - camera.position.x), -(camera.target.z - camera.position.z));
    expect(0.3 * 4 - view).toBeGreaterThan(0.03);
    expect(0.3 * 4 - view).toBeLessThan(0.12);
    expect(car.speed).toBe(40);
  });

  test('does not swing around when the heading passes the half-turn seam', () => {
    const camera = new ChaseCamera();
    const state = createVehicleState();
    quatFromHeading(state.orientation, Math.PI - 0.01);
    camera.snap(state);
    const before = { ...camera.position };
    quatFromHeading(state.orientation, -Math.PI + 0.01);
    camera.update(1 / 60, state);
    expect(Math.hypot(camera.position.x - before.x, camera.position.z - before.z)).toBeLessThan(0.1);
  });

  test('widens the view with speed', () => {
    const at = (speed: number) => {
      const state = createVehicleState();
      state.speed = speed;
      const camera = new ChaseCamera();
      camera.snap(state);
      return camera.fov;
    };
    expect(at(80)).toBeGreaterThan(at(10) + 5);
    expect(at(90)).toBeLessThan(75);
  });
});

describe('fitFov', () => {
  /** Width of the view in degrees. */
  const across = (fov: number, aspect: number) => (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect) * 180) / Math.PI;

  test('leaves widescreen alone', () => {
    expect(fitFov(50, 16 / 9)).toBe(50);
    expect(fitFov(62, 21 / 9)).toBe(62);
  });

  test('opens up on narrow screens so the car is not cropped', () => {
    expect(across(fitFov(48, 0.6), 0.6)).toBeCloseTo(across(48, 1.4), 6);
  });

  test('stays below a fisheye on very tall screens', () => {
    expect(fitFov(62, 0.3)).toBeLessThanOrEqual(100);
  });
});
