import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { headingOf } from '../../src/core/math';
import { PARTS } from '../../src/garage/parts';
import type { CarSpec } from '../../src/sim/car-spec';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { holdOn, LevelGround, SURFACES } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';
import { lowSpots } from '../../src/world/puddles';

const DT = 0.001;
const idle = createDriverInputs();
const slicks = PARTS.tires.parts.find(({ name }) => name === 'Slick')!.fit(coupe);

/** Level ground after rain. `low` says where the puddles stand. */
function rained(wet: number, puddles = 0, low?: (x: number, z: number) => number, surface = SURFACES.asphalt as never): LevelGround {
  const ground = new LevelGround(surface);
  Object.assign(ground.moisture, { wet, puddles, ...(low && { low }) });
  return ground;
}

/** Meters it takes to stop from 60 mph. */
function stop(spec: CarSpec, ground: LevelGround): number {
  const car = new Vehicle(spec, ground);
  car.reset(0, 0, 0, 26.8);
  const from = car.state.position.z;
  for (let t = 0; t < 12 && car.state.speed > 0.1; t += DT) car.step(DT, { ...idle, brake: 1 });
  return Math.abs(car.state.position.z - from);
}

describe('a wet road', () => {
  test('takes longer to stop on, and slicks suffer the most', () => {
    const [dry, wet] = [stop(coupe, rained(0)), stop(coupe, rained(1))];
    expect(wet / dry).toBeGreaterThan(1.25);
    expect(wet / dry).toBeLessThan(1.6);
    const [slickDry, slickWet] = [stop(slicks, rained(0)), stop(slicks, rained(1))];
    expect(slickDry).toBeLessThan(dry);
    expect(slickWet).toBeGreaterThan(wet * 1.1);
  });

  test('gets worse little by little as it gets wetter', () => {
    const way = [0, 0.33, 0.66, 1].map((wet) => stop(coupe, rained(wet)));
    for (let i = 1; i < way.length; i++) expect(way[i]!).toBeGreaterThan(way[i - 1]! + 0.5);
  });

  test('matters less on gravel than on asphalt', () => {
    const loss = (surface: (typeof SURFACES)[keyof typeof SURFACES]) => 1 - holdOn(surface, 0.72, 1, 0, 20);
    expect(loss(SURFACES.gravel)).toBeLessThan(loss(SURFACES.asphalt) / 2);
    expect(loss(SURFACES.sand)).toBe(0);
  });

  test('has puddles that do little in town and a lot on the highway', () => {
    const [slow, fast] = [12, 42].map((speed) => holdOn(SURFACES.asphalt, 0.72, 1, 1, speed)) as [number, number];
    expect(slow).toBeCloseTo(0.72, 2);
    expect(fast).toBeLessThan(0.55);
  });

  test('pulls the car toward the side that hits a puddle', () => {
    const turn = (speed: number) => {
      // Water only under the left wheels, for twelve meters.
      const car = new Vehicle(coupe, rained(1, 1, (x, z) => (x < 0 && z < -5 && z > -17 ? 1 : 0)));
      car.reset(0, 0, 0, speed);
      for (let t = 0; t < 1; t += DT) car.step(DT, { ...idle, throttle: 0.25 });
      return (headingOf(car.state.orientation) * 180) / Math.PI;
    };
    expect(turn(42)).toBeGreaterThan(0.25);
    expect(turn(42)).toBeLessThan(25);
    expect(Math.abs(turn(10))).toBeLessThan(0.25);
  });
});

describe('the hollows that puddles fill', () => {
  // A picture with one bright column, a quarter of the way across.
  const size = 64;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j++) data[(j * size + 16) * 4] = 255;
  const low = lowSpots({ size, data });

  test('repeat every 480 meters, like the pattern on the screen', () => {
    for (const [x, z] of [[3, 7], [-120.4, 77.7], [1234.5, -987.6]] as const) {
      expect(low(x + 480, z)).toBeCloseTo(low(x, z), 4);
      expect(low(x, z - 960)).toBeCloseTo(low(x, z), 4);
    }
  });

  test('stay between 0 and 1', () => {
    for (let i = 0; i < 400; i++) {
      const value = low(i * 1.37, i * -2.11);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});
