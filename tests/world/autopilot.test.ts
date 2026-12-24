import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { MPH } from '../../src/core/math';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { PlaceholderVehicle } from '../../src/sim/placeholder-vehicle';
import { Autopilot } from '../../src/world/autopilot';
import { createHighway, laneCenter } from '../../src/world/highway';

const highway = createHighway();

function lap(lane: number, mph: number) {
  const car = new PlaceholderVehicle(coupe);
  const pilot = new Autopilot(highway, coupe);
  const start = highway.offsetAt(0, laneCenter(lane));
  car.reset(start.x, start.z, start.heading, mph * MPH);

  const inputs = createDriverInputs();
  let traveled = 0;
  let worst = 0;
  let s = 0;
  let seconds = 0;
  while (traveled < highway.length && seconds < 600) {
    for (let i = 0; i < 100; i++) car.step(0.001, pilot.drive(car.state, lane, mph * MPH, inputs));
    seconds += 0.1;
    const now = highway.project(car.state.position.x, car.state.position.z, s);
    traveled += highway.wrap(now.s - s + highway.length / 2) - highway.length / 2;
    s = now.s;
    worst = Math.max(worst, Math.abs(now.lateral - laneCenter(lane)));
  }
  return { traveled, worst, seconds, speed: car.state.speed };
}

describe('Autopilot', () => {
  test('holds its lane for a full lap at 130 mph', () => {
    const { traveled, worst, seconds } = lap(2, 130);
    expect(traveled).toBeGreaterThanOrEqual(highway.length);
    expect(worst).toBeLessThan(0.5);
    expect(highway.length / seconds / MPH).toBeGreaterThan(120);
  });

  test('slows for bends it cannot take at the speed it was asked for', () => {
    const { traveled, worst } = lap(1, 190);
    expect(traveled).toBeGreaterThanOrEqual(highway.length);
    expect(worst).toBeLessThan(0.8);
  });

  test('settles into its lane from another one', () => {
    const car = new PlaceholderVehicle(coupe);
    const pilot = new Autopilot(highway, coupe);
    const start = highway.offsetAt(500, laneCenter(0));
    car.reset(start.x, start.z, start.heading, 30);
    const inputs = createDriverInputs();
    for (let i = 0; i < 12000; i++) car.step(0.001, pilot.drive(car.state, 3, 30, inputs));
    const { lateral } = highway.project(car.state.position.x, car.state.position.z);
    expect(Math.abs(lateral - laneCenter(3))).toBeLessThan(0.1);
  });
});
