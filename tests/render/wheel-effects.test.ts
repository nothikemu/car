import { beforeEach, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { createDriverInputs, type DriverInputs } from '../../src/sim/driver-inputs';
import { LevelGround, SURFACES, type Surface } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';
import { WheelEffects, type Puff } from '../../src/render/wheel-effects';

const DT = 1 / 60;
let puffs: Puff[] = [];
let count = 0;
const random = () => ((count = (count * 48271 + 11) % 2147483647), count / 2147483647);

beforeEach(() => {
  puffs = [];
  count = 7;
});

/** Drives for a while and returns what the wheels threw up per second. */
function drive(surface: Surface, { wet = 0, speed = 25, deep = false, seconds = 2, aids = true }: { wet?: number; speed?: number; deep?: boolean; seconds?: number; aids?: boolean }, inputs: Partial<DriverInputs>): Puff[] {
  const ground = new LevelGround(surface);
  Object.assign(ground.moisture, { wet, puddles: wet, low: () => (deep ? 1 : 0) });
  const car = new Vehicle(coupe, ground);
  if (!aids) Object.assign(car.aids, { traction: false, stability: false, abs: false });
  car.reset(0, 0, 0, speed);
  const effects = new WheelEffects((puff) => void puffs.push({ ...puff }), random);
  for (let t = 0; t < seconds; t += DT) {
    for (let k = 0; k < 16; k++) car.step(DT / 16, { ...createDriverInputs(), ...inputs });
    effects.update(DT, [car.chassis], [], wet, car.state.position);
  }
  return puffs;
}

describe('what wheels throw up', () => {
  test('is nothing on a dry road, as long as they grip', () => {
    expect(drive(SURFACES.asphalt, {}, { throttle: 0.3 })).toHaveLength(0);
  });

  test('is smoke when the rear tires spin, and none in the rain', () => {
    const burn = drive(SURFACES.asphalt, { speed: 0, aids: false, seconds: 3 }, { throttle: 1, handbrake: 0 });
    expect(burn.length).toBeGreaterThan(40);
    expect(burn.every(({ lift, color }) => lift > 0 && color[2] > 0.7)).toBe(true);
    const dry = burn.length;
    puffs = [];
    const soaked = drive(SURFACES.asphalt, { speed: 0, aids: false, seconds: 3, wet: 1 }, { throttle: 1 }).filter(({ lift }) => lift > 0);
    expect(soaked.length).toBeLessThan(dry / 4);
  });

  test('is dust on gravel, and hardly any once it is wet', () => {
    const dry = drive(SURFACES.gravel, {}, { throttle: 0.3 }).length;
    expect(dry).toBeGreaterThan(30);
    puffs = [];
    expect(drive(SURFACES.gravel, { wet: 1 }, { throttle: 0.3 }).length).toBeLessThan(dry / 5);
  });

  test('is spray on a wet road, more the faster the car', () => {
    const fast = drive(SURFACES.asphalt, { wet: 1, speed: 35 }, { throttle: 0.4 }).length;
    puffs = [];
    const slow = drive(SURFACES.asphalt, { wet: 1, speed: 10 }, { throttle: 0.1 }).length;
    expect(fast).toBeGreaterThan(50);
    expect(fast).toBeGreaterThan(slow * 2.5);
  });

  test('flies out to both sides in a puddle', () => {
    const splash = drive(SURFACES.asphalt, { wet: 1, speed: 25, deep: true, seconds: 1 }, {}).filter(({ lift }) => lift < -5);
    expect(splash.length).toBeGreaterThan(30);
    const [left, right] = [splash.filter(({ vx }) => vx < -0.5), splash.filter(({ vx }) => vx > 0.5)];
    expect(left.length).toBeGreaterThan(splash.length / 4);
    expect(right.length).toBeGreaterThan(splash.length / 4);
  });

  test('reaches the windshield of whoever follows closely in the rain', () => {
    const effects = new WheelEffects(() => {}, random);
    const at = (x: number, z: number) => [{ position: { x, y: 0, z }, velocity: { x: 0, y: 0, z: -35 } }];
    const me = { x: 0, y: 0, z: 0 };
    expect(effects.spray(me, 0, at(0, -10), 1)).toBeGreaterThan(0.6);
    expect(effects.spray(me, 0, at(0, -60), 1)).toBe(0);
    expect(effects.spray(me, 0, at(0, 10), 1)).toBe(0);
    expect(effects.spray(me, 0, at(6, -10), 1)).toBe(0);
    expect(effects.spray(me, 0, at(0, -10), 0)).toBe(0);
  });
});
