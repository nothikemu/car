import { beforeEach, describe, expect, test } from 'vitest';
import { everyday } from '../../cars/everyday';
import { Chassis } from '../../src/sim/chassis';
import { LevelGround } from '../../src/sim/ground';
import { Breakables, type Prop, type Thing } from '../../src/world/breakables';

const CHAIR: Thing = { x: 0, y: 0, z: -10, heading: 0.4, size: [0.45, 0.88, 0.45], mass: 5, holds: 0, stuff: 'wood' };
const LAMP: Thing = { x: 0.3, y: 0, z: -10, heading: 0, size: [0.2, 6.9, 0.2], mass: 95, holds: 14, stuff: 'steel' };
const DT = 1 / 60;

let ground: LevelGround;
let things: Breakables;
beforeEach(() => {
  ground = new LevelGround();
  things = new Breakables(ground);
  ground.obstacles = things.solid;
});

/** A car that rolls along -z at a speed, with nobody at the wheel. */
function rolling(speed: number, x = 0): Chassis {
  const car = new Chassis(everyday('sedan'), ground);
  car.place(x, 0, 0, speed);
  return car;
}

const eye = { x: 0, z: 0 };
function run(seconds: number, ...cars: Chassis[]): void {
  for (let t = 0; t < seconds; t += DT) {
    things.step(DT, cars, eye);
    for (const car of cars) for (let i = 0; i < 1000 / 60; i++) car.step(0.001);
  }
}
const speedOf = ({ body }: { body: { velocity: { x: number; y: number; z: number } } }) => Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z);

describe('a chair in the way', () => {
  let chair: Prop;
  beforeEach(() => {
    chair = things.add(CHAIR);
  });

  test('flies off ahead of the car, which hardly notices', () => {
    const car = rolling(20);
    let fastest = 0;
    for (let t = 0; t < 1; t += DT) {
      run(DT, car);
      if (chair.body) fastest = Math.max(fastest, speedOf({ body: chair.body }));
    }
    expect(chair.body).not.toBeNull();
    expect(chair.body!.position.z).toBeLessThan(-16);
    expect(fastest).toBeGreaterThan(19);
    expect(fastest).toBeLessThan(27);
    expect(speedOf(car)).toBeGreaterThan(18.8);
    expect(car.crash.hit).toBeLessThan(0.1);
    expect(things.knocks[0]).toMatchObject({ stuff: 'wood' });
  });

  test('comes to rest on the ground, not in it and not above it', () => {
    run(1, rolling(20));
    run(8);
    const { position, up, right, back } = chair.body!;
    const lowest = position.y - (Math.abs(up.y) * 0.44 + Math.abs(right.y) * 0.225 + Math.abs(back.y) * 0.225);
    expect(Math.abs(lowest)).toBeLessThan(0.03);
    expect(speedOf({ body: chair.body! })).toBeLessThan(0.15);
    const where = { ...position };
    run(2);
    expect(chair.body!.position).toEqual(where);
  });

  test('stays where it is when a car passes beside it', () => {
    run(1.5, rolling(20, 2.2));
    expect(chair.body).toBeNull();
  });

  test('is hit by the side of a car that slides into it', () => {
    const car = rolling(0);
    car.place(-3, -10, 0, 0);
    car.body.velocity.x = 8;
    run(0.5, car);
    expect(chair.body!.position.x).toBeGreaterThan(0.5);
  });

  test('stands again when time runs backward, and when nobody is near to see it', () => {
    const car = rolling(20);
    run(1, car);
    things.rewind(0.3);
    expect(chair.body).not.toBeNull();
    things.rewind(0.7);
    expect(chair.body).toBeNull();
    expect(things.loose).toHaveLength(0);

    run(0.7, rolling(20));
    run(7);
    expect(chair.body).not.toBeNull();
    things.step(DT, [], { x: 400, z: 0 });
    expect(chair.body).toBeNull();
    expect(things.changed.has(chair)).toBe(true);
  });
});

describe('a lamp post', () => {
  let lamp: Prop;
  const solid = () => {
    const out: Parameters<Breakables['solid']>[3] = [];
    things.solid(0, -10, 2, out);
    return out.length;
  };
  beforeEach(() => {
    lamp = things.add(LAMP);
  });

  test('stops a car that only rolls against it', () => {
    run(5, rolling(4));
    expect(lamp.body).toBeNull();
    expect(solid()).toBe(1);
  });

  test('snaps off when hit at speed, costs the car some of it, and falls over', () => {
    const car = rolling(20);
    run(0.6, car);
    expect(lamp.body).not.toBeNull();
    expect(solid()).toBe(0);
    const lost = 20 - speedOf(car);
    expect(lost).toBeGreaterThan(0.5);
    expect(lost).toBeLessThan(4);
    expect(car.crash.damage.count).toBeGreaterThan(0);
    run(8);
    expect(Math.abs(lamp.body!.up.y)).toBeLessThan(0.15);
    expect(lamp.body!.position.y).toBeLessThan(0.5);
  });

  test('a harder hit costs less of the speed', () => {
    const lost = [14, 40].map((speed) => {
      things.reset();
      const car = rolling(speed);
      run(1, car);
      return speed - speedOf(car);
    });
    expect(lost[1]!).toBeLessThan(lost[0]! + 0.8);
  });
});

test('sixty things at once take a fraction of a frame', () => {
  for (let i = 0; i < 60; i++) things.add({ ...CHAIR, x: (i % 6) * 0.5 - 1.25, z: -5 - Math.floor(i / 6) * 0.6 });
  run(0.6, rolling(25));
  expect(things.loose.length).toBeGreaterThan(30);
  const start = performance.now();
  for (let i = 0; i < 60; i++) things.step(DT, [], eye);
  // Generous, since tests run beside each other. Alone it is far less.
  expect((performance.now() - start) / 60).toBeLessThan(6);
});
