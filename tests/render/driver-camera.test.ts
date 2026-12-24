import { describe, expect, test } from 'vitest';
import { createVehicleState } from '../../src/sim/vehicle-state';
import { DriverCamera } from '../../src/render/driver-camera';

const EYE = { x: -0.37, y: 1.115, z: 0.42 };
const straight = { left: false, right: false };
const run = (camera: DriverCamera, state = createVehicleState(), seconds = 3, look = straight) => {
  for (let i = 0; i < seconds * 60; i++) camera.update(1 / 60, state, look);
};

describe('the driver camera', () => {
  test('rests at the eye point, looking ahead and a little down', () => {
    const camera = new DriverCamera(EYE);
    run(camera);
    expect(camera.position.x).toBeCloseTo(EYE.x, 2);
    expect(camera.position.y).toBeCloseTo(EYE.y, 2);
    expect(camera.position.z).toBeCloseTo(EYE.z, 2);
    expect(camera.yaw).toBeCloseTo(0, 2);
    expect(camera.pitch).toBeLessThan(0);
    expect(camera.pitch).toBeGreaterThan(-0.2);
  });

  test('braking throws the head forward, acceleration presses it back, corners push it outward', () => {
    const shift = (change: object) => {
      const camera = new DriverCamera(EYE);
      run(camera, Object.assign(createVehicleState(), change), 1.5);
      return { x: camera.position.x - EYE.x, z: camera.position.z - EYE.z };
    };
    expect(shift({ accelForward: -10 }).z).toBeLessThan(-0.015);
    expect(shift({ accelForward: 8 }).z).toBeGreaterThan(0.008);
    // Turning left accelerates the car to the left, so the head goes right.
    expect(shift({ accelRight: -9 }).x).toBeGreaterThan(0.012);
  });

  test('stays clear of the wheel and the roof however hard the car is thrown about', () => {
    const camera = new DriverCamera(EYE);
    const state = createVehicleState();
    for (let i = 0; i < 600; i++) {
      Object.assign(state, { accelForward: Math.sin(i / 3) * 40, accelRight: Math.cos(i / 4) * 40, clunk: 1, speed: 90, rpm: 7500, running: true });
      camera.update(1 / 60, state, straight);
      expect(Math.abs(camera.position.x - EYE.x)).toBeLessThan(0.07);
      expect(Math.abs(camera.position.y - EYE.y)).toBeLessThan(0.04);
      expect(Math.abs(camera.position.z - EYE.z)).toBeLessThan(0.09);
    }
  });

  test('looks into a corner, and to the side on request', () => {
    const camera = new DriverCamera(EYE);
    run(camera, Object.assign(createVehicleState(), { speed: 30, yawRate: 0.3 }));
    expect(camera.yaw).toBeGreaterThan(0.05);
    run(camera, createVehicleState(), 1, { left: false, right: true });
    expect(camera.yaw).toBeLessThan(-0.6);
    run(camera, createVehicleState(), 1.5);
    expect(camera.yaw).toBeCloseTo(0, 1);
  });

  test('widens with speed, but never past its limit', () => {
    const camera = new DriverCamera(EYE);
    run(camera);
    const slow = camera.fov;
    run(camera, Object.assign(createVehicleState(), { speed: 90 }));
    expect(camera.fov).toBeGreaterThan(slow + 3);
    expect(camera.fov).toBeLessThanOrEqual(DriverCamera.WIDEST);
  });

  test('remembers how the player sets the seat', () => {
    const camera = new DriverCamera(EYE);
    camera.adjust({ height: 0.02, reach: -0.03, fov: 5 });
    camera.adjust({ height: 1, reach: 0, fov: 0 });
    run(camera);
    expect(camera.position.y).toBeLessThanOrEqual(EYE.y + 0.05);
    expect(camera.position.z).toBeCloseTo(EYE.z - 0.03, 2);
  });
});

describe('looking around with the mouse', () => {
  const driving = Object.assign(createVehicleState(), { speed: 20 });

  test('turns all the way around, leaning between the seats to see out of the back', () => {
    const camera = new DriverCamera(EYE);
    camera.look(9000, 0);
    run(camera, driving, 1);
    expect(camera.yaw).toBeCloseTo(-Math.PI, 2);
    expect(camera.position.x).toBeGreaterThan(EYE.x + 0.12);
    camera.look(-18000, 0);
    run(camera, driving, 1);
    expect(camera.yaw).toBeCloseTo(Math.PI, 2);
    // Keys on top do not turn it any further.
    run(camera, driving, 1, { left: true, right: false });
    expect(camera.yaw).toBeCloseTo(Math.PI, 2);
  });

  test('follows the hand quickly but never in one jump', () => {
    const camera = new DriverCamera(EYE);
    camera.look(-300, 0);
    camera.update(1 / 60, driving, straight);
    expect(camera.yaw).toBeLessThan(0.2);
    run(camera, driving, 0.25);
    expect(camera.yaw).toBeGreaterThan(0.85);
  });

  test('goes back to the road a moment after letting go, but only once the car moves', () => {
    const camera = new DriverCamera(EYE);
    camera.look(400, 0);
    run(camera, createVehicleState(), 0.5);
    camera.letGo();
    run(camera, createVehicleState(), 5);
    expect(camera.yaw).toBeLessThan(-1.2);
    run(camera, driving, 0.5);
    expect(camera.yaw).toBeLessThan(-1.2);
    run(camera, driving, 2.5);
    expect(camera.yaw).toBeCloseTo(0, 1);
  });

  test('swings the eyes around the neck, and stays out of the collar when looking back', () => {
    const camera = new DriverCamera(EYE);
    camera.look(500, 0);
    run(camera, driving, 1);
    // Over the right shoulder the eyes end up farther right and farther back than they started.
    expect(camera.position.x).toBeGreaterThan(EYE.x + 0.04);
    expect(camera.position.z).toBeGreaterThan(EYE.z + 0.04);

    const bowed = new DriverCamera(EYE);
    bowed.look(0, 5000);
    run(bowed, driving, 1);
    expect(bowed.position.y).toBeLessThan(EYE.y - 0.03);
    expect(bowed.position.z).toBeLessThan(EYE.z);
    const lowest = bowed.pitch;
    bowed.look(9000, 0);
    run(bowed, driving, 1);
    expect(bowed.pitch).toBeGreaterThan(lowest + 0.3);
  });
});
