import { describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { BodyEffects } from '../../src/render/body-effects';
import { Dents } from '../../src/render/dents';
import type { Spark } from '../../src/render/sparks';
import type { Puff } from '../../src/render/wheel-effects';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { LevelGround, SURFACES, type Obstacle } from '../../src/sim/ground';
import { Vehicle } from '../../src/sim/vehicle';

const DT = 0.001;
const idle = createDriverInputs();
/** A wall across the way, and a tree to one side of it. */
const WALL: Obstacle = { kind: 'wall', ax: -20, az: -12, bx: 20, bz: -12, bottom: -1, top: 1.2 };
const TREE: Obstacle = { kind: 'post', x: -0.6, z: -12, radius: 0.3, bottom: -1, top: 5 };

function drive(obstacle: Obstacle, speed: number, seconds = 12 / speed + 0.6): Vehicle {
  const car = new Vehicle(coupe, new LevelGround(SURFACES.asphalt, [obstacle]));
  car.reset(0, 0, 0, speed);
  for (let t = 0; t < seconds; t += DT) car.step(DT, idle);
  return car;
}

let count = 3;
const random = () => ((count = (count * 48271 + 11) % 2147483647), count / 2147483647);
const watch = () => {
  const [sparks, puffs]: [Spark[], Puff[]] = [[], []];
  return { sparks, puffs, effects: new BodyEffects((s) => void sparks.push({ ...s }), (p) => void puffs.push({ ...p }), random) };
};

describe('damage', () => {
  test('dents the front of a car that runs into a wall, deeper the faster it was', () => {
    const [slow, fast] = [6, 20].map((speed) => drive(WALL, speed).chassis.crash.damage);
    const deepest = (d: typeof slow) => d!.blows.slice(0, d!.count).reduce((a, b) => (b.deep > a.deep ? b : a));
    expect(deepest(fast).z).toBeLessThan(-1.8);
    expect(deepest(fast).nz).toBeGreaterThan(0.9);
    expect(deepest(fast).deep).toBeGreaterThan(deepest(slow).deep * 1.8);
  });

  test('is none after a drive without any contact, and gone after a repair', () => {
    expect(drive(WALL, 3, 1).chassis.crash.damage.count).toBe(0);
    const car = drive(WALL, 20);
    expect(car.chassis.crash.damage.count).toBeGreaterThan(0);
    car.repair();
    expect(car.chassis.crash.damage.count).toBe(0);
  });

  test('bends the body where it was hit, and nowhere else', () => {
    const dents = new Dents();
    dents.fit(0.95, 1.25, 2.27);
    const blow = { x: -0.9, y: 0.5, z: -2.2, nx: 0, ny: 0, nz: 1, deep: 0.2, wide: 0.5, scratch: 0.6, id: 1 };
    expect(dents.update({ blows: [], count: 0 })).toBe(true);
    expect(dents.update({ blows: [blow], count: 1 })).toBe(true);
    expect(dents.update({ blows: [blow], count: 1 })).toBe(false);
    expect(dents.at(-0.9, 0.5, -2.2)).toBeGreaterThan(0.08);
    expect(dents.at(0.9, 0.5, 2.2)).toBe(0);
    // Many blows on one spot do not turn the car inside out.
    const many = Array.from({ length: 30 }, (_, i) => ({ ...blow, id: i + 1 }));
    dents.update({ blows: many, count: 30 });
    expect(dents.at(-0.9, 0.5, -2.2)).toBeLessThan(0.43);
  });

  test('comes off again when time runs backward', () => {
    const dents = new Dents();
    dents.fit(0.95, 1.25, 2.27);
    const blows = [1, 2].map((id) => ({ x: 0, y: 0.5, z: id === 1 ? -2.2 : 2.2, nx: 0, ny: 0, nz: 1, deep: 0.1, wide: 0.5, scratch: 0, id }));
    dents.update({ blows, count: 2 });
    dents.update({ blows, count: 1 });
    expect(dents.at(0, 0.5, -2.2)).toBeGreaterThan(0.03);
    expect(dents.at(0, 0.5, 2.2)).toBe(0);
    // Another blow after that takes the place of the one that never happened.
    dents.update({ blows: [blows[0]!, { ...blows[1]!, x: 0.9, z: 0, id: 3 }], count: 2 });
    expect(dents.at(0, 0.5, 2.2)).toBe(0);
    expect(dents.at(0.9, 0.5, 0)).toBeGreaterThan(0.03);
  });
});

describe('what flies in a crash', () => {
  test('sparks off a wall, but not off a tree', () => {
    const [wall, tree] = [watch(), watch()];
    wall.effects.contacts(drive(WALL, 18).chassis);
    tree.effects.contacts(drive(TREE, 18).chassis);
    expect(wall.sparks.length).toBeGreaterThan(4);
    expect(tree.sparks).toHaveLength(0);
    expect(tree.puffs.length).toBeGreaterThan(2);
  });

  test('is seen once, not again in the next frame', () => {
    const { effects, sparks } = watch();
    const { chassis } = drive(WALL, 18);
    effects.contacts(chassis);
    const seen = sparks.length;
    effects.contacts(chassis);
    expect(sparks).toHaveLength(seen);
  });
});

describe('flames from the exhaust', () => {
  const pipes = [[-0.4, 0.3, 2.3], [0.4, 0.3, 2.3]] as const;
  const burn = (rpm: number, pops: number) => {
    const { effects, sparks } = watch();
    const { chassis } = new Vehicle(coupe);
    for (let t = 0; t < 2; t += 1 / 60) effects.exhaust(1 / 60, chassis, pipes, { throttle: t < 1 ? 1 : 0, rpm, redline: 7500, pops, shifting: false, running: true });
    return sparks;
  };

  test('come when the foot goes up at high revs, and only then', () => {
    const flames = burn(6800, 1);
    expect(flames.length).toBeGreaterThan(2);
    expect(flames.every(({ flame }) => flame && flame[2] > 0)).toBe(true);
    expect(burn(2500, 1)).toHaveLength(0);
    expect(burn(6800, 0)).toHaveLength(0);
  });
});
