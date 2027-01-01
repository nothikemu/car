import { beforeEach, describe, expect, test } from 'vitest';
import { everyday } from '../../cars/everyday';
import { Chassis } from '../../src/sim/chassis';
import { LevelGround } from '../../src/sim/ground';
import { Breakables, type Prop, type Thing } from '../../src/world/breakables';
import { PropFilm } from '../../src/world/prop-film';

const CHAIR: Thing = { x: 0, y: 0, z: -12, heading: 0.4, size: [0.45, 0.88, 0.45], mass: 5, holds: 0, stuff: 'wood' };
const DT = 1 / 60;

describe('a film of things that get hit', () => {
  let things: Breakables;
  let film: PropFilm;
  let chair: Prop;
  let clock: number;
  let eye: { x: number; z: number };
  const ground = new LevelGround();

  beforeEach(() => {
    things = new Breakables(ground);
    film = new PropFilm(things);
    chair = things.add({ ...CHAIR });
    clock = 0;
    eye = { x: 0, z: 0 };
  });

  const run = (seconds: number, car?: Chassis): void => {
    for (let t = 0; t < seconds; t += DT) {
      things.step(DT, car ? [car] : [], eye);
      for (let i = 0; car && i < 1000 / 60; i++) car.step(0.001);
      film.record((clock += DT));
    }
  };
  const rolling = () => {
    const car = new Chassis(everyday('sedan'), ground);
    car.place(0, 0, 0, 20);
    return car;
  };

  test('shows a chair where it stood, in the air, and where it came to lie', () => {
    run(0.2);
    run(1, rolling());
    run(6);
    expect(chair.body).not.toBeNull();
    expect(film.at(0.1).get(chair)).toBeNull();
    const flying = film.at(0.9).get(chair)!;
    expect(flying.position.z).toBeLessThan(-12.5);
    expect(film.at(clock).get(chair)!.position).toEqual({ ...chair.body!.position });
    // Between two looks it is on its way from one to the other.
    const [a, b, c] = [0.9, 0.9 + DT / 2, 0.9 + DT].map((t) => film.at(t).get(chair)!.position.z) as [number, number, number];
    expect(b).toBeLessThan(a);
    expect(b).toBeGreaterThan(c);
  });

  test('puts it back in the picture, and lets it fall again with a sound', () => {
    run(1.2, rolling());
    run(6);
    things.changed.clear();
    things.knocks.length = 0;
    things.show(film.at(0.05));
    expect(things.where(chair)).toBeNull();
    expect(things.changed.has(chair)).toBe(true);
    things.show(film.at(1), true);
    expect(things.where(chair)).not.toBeNull();
    expect(things.knocks).toHaveLength(1);
    things.show(film.at(1.1), true);
    expect(things.knocks).toHaveLength(1);
    things.show(null);
    expect(things.where(chair)).toBe(chair.body);
  });

  test('knows what lay there from the start, and what was put back later', () => {
    run(1.2, rolling());
    run(6);
    film.start();
    const begun = clock;
    run(0.5);
    expect(film.at(begun + 0.01).get(chair)).not.toBeNull();
    eye = { x: 500, z: 0 };
    run(0.5);
    expect(chair.body).toBeNull();
    expect(film.at(clock).get(chair)).toBeNull();
    expect(film.at(begun + 0.3).get(chair)).not.toBeNull();
    // Once the beginning is cut off it is of no interest anymore.
    film.trim(clock);
    expect(film.at(clock).size).toBe(0);
  });

  test('forgets what was taken back', () => {
    run(0.2);
    run(1, rolling());
    things.rewind(1);
    film.rewind((clock -= 1));
    expect(chair.body).toBeNull();
    run(0.5);
    expect(film.at(clock).get(chair) ?? null).toBeNull();
    expect(film.at(0.15).get(chair) ?? null).toBeNull();
  });
});
