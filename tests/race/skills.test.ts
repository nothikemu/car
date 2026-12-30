import { beforeAll, describe, expect, test } from 'vitest';
import { MPH } from '../../src/core/math';
import { Career, clockTime, newProgress, starsFor } from '../../src/race/career';
import { Challenges, TRAPS, ZONES, type Outcome } from '../../src/race/challenges';
import { driftAngle, driftRate, Skills, type Neighbor } from '../../src/race/skills';
import { createVehicleState } from '../../src/sim/vehicle-state';
import type { Land } from '../../src/world/island/land';
import { loadLand } from './island';

const moving = (speed: number, sideways = 0) => {
  const state = createVehicleState();
  Object.assign(state, { speed, sideways });
  for (const wheel of state.wheels) wheel.load = 4000;
  return state;
};
const run = (skills: Skills, seconds: number, state: ReturnType<typeof moving>, neighbors: Neighbor[] = []) => {
  for (let t = 0; t < seconds; t += 0.02) skills.update(0.02, state, neighbors);
};

describe('Skills', () => {
  test('a slide earns more the faster and the deeper it is, and plain cornering nothing', () => {
    expect(driftAngle({ speed: 10, sideways: -10 })).toBeCloseTo(45);
    expect(driftRate({ speed: 25, sideways: 2 })).toBe(0);
    expect(driftRate({ speed: 4, sideways: 3 })).toBe(0);
    expect(driftRate({ speed: 20, sideways: 12 })).toBeGreaterThan(driftRate({ speed: 20, sideways: 8 }));
    expect(driftRate({ speed: 30, sideways: 18 })).toBeGreaterThan(driftRate({ speed: 20, sideways: 12 }));
  });

  test('a chain is booked once it has been quiet for a while', () => {
    let booked = 0;
    const skills = new Skills((credits) => (booked += credits));
    run(skills, 4, moving(18, 9));
    expect(skills.chain.state).toBe('on');
    const { worth } = skills;
    expect(worth).toBeGreaterThan(30);
    run(skills, 2, moving(20));
    expect(booked).toBe(0);
    run(skills, 1, moving(20));
    expect(booked).toBe(worth);
    run(skills, 4, moving(20));
    expect(skills.chain.state).toBe('none');
  });

  test('a knock takes everything', () => {
    let booked = 0;
    const skills = new Skills((credits) => (booked += credits));
    run(skills, 4, moving(18, 9));
    run(skills, 0.1, Object.assign(moving(12), { hit: 0.4 }));
    expect(skills.chain.state).toBe('lost');
    run(skills, 6, moving(20));
    expect(booked).toBe(0);
  });

  test('passing someone by a hair counts, with room to spare it does not', () => {
    const pass = (aside: number, velocity: { x: number; z: number }) => {
      const skills = new Skills(() => {});
      const other: Neighbor = { position: { x: aside, z: -20 }, velocity, halfLength: 2.2, halfWidth: 0.9 };
      const me = moving(25);
      for (let t = 0; t < 3; t += 0.01) {
        other.position.z += (velocity.z + 25) * 0.01;
        skills.update(0.01, me, [other]);
      }
      return skills.chain;
    };
    expect(pass(2.4, { x: 0, z: -12 })).toMatchObject({ label: 'Close pass', points: 200 });
    expect(pass(2.4, { x: 0, z: 18 })).toMatchObject({ label: 'Oncoming, by a hair', points: 320 });
    expect(pass(4.5, { x: 0, z: 18 }).points).toBe(0);
  });
});

describe('Career', () => {
  test('keeps the best of everything and adds up credits', () => {
    let saved = 0;
    const career = new Career(newProgress(), () => saved++);
    expect(career.finishRace('climb', 4, 260, 1000).best).toBe(true);
    expect(career.finishRace('climb', 2, 270, 2000).best).toBe(false);
    expect(career.progress.races.climb).toEqual({ place: 2, time: 260 });
    expect(career.progress.credits).toBe(3000);
    expect(career.speed('valley', 60)).toBe(true);
    expect(career.speed('valley', 50)).toBe(false);
    expect(saved).toBeGreaterThan(2);
  });

  test('counts stars and writes times', () => {
    expect([10, 100, 150, 900].map((v) => starsFor(v, [100, 150, 200]))).toEqual([0, 1, 2, 3]);
    expect(clockTime(0)).toBe('0:00.0');
    expect(clockTime(59.98)).toBe('0:59.9');
    expect(clockTime(264.679, 2)).toBe('4:24.67');
  });
});

describe('Challenges', () => {
  let land: Land;
  beforeAll(async () => {
    land = await loadLand();
  });
  const watch = () => {
    const career = new Career(newProgress(), () => {});
    const told: Outcome[] = [];
    return { career, told, challenges: new Challenges(land, career, (outcome) => told.push(outcome)) };
  };

  test('all of them lie on their roads', () => {
    for (const { road, at } of TRAPS) expect(at < 1 ? 0.5 : at).toBeLessThan(land.road(road).length);
    for (const { road, from, to } of ZONES) {
      expect(to).toBeLessThan(land.road(road).length);
      expect(to - from).toBeGreaterThan(300);
    }
  });

  test('a trap measures whoever passes, and pays for each star once', () => {
    const { career, told, challenges } = watch();
    const road = land.road('Valley Highway');
    const pass = (speed: number) => {
      for (let s = 0.56 * road.length - 60; s < 0.56 * road.length + 60; s += speed / 60) {
        const state = moving(speed);
        Object.assign(state.position, road.offsetAt(s, 5));
        challenges.update(1 / 60, state);
      }
      challenges.reset();
    };
    pass(150 * MPH);
    expect(told).toEqual([{ name: 'Valley straight', text: '150 mph', stars: 1, best: true }]);
    expect(career.progress.credits).toBe(500);
    pass(145 * MPH);
    expect(told[1]).toMatchObject({ stars: 1, best: false });
    expect(career.progress.credits).toBe(500);
    pass(190 * MPH);
    expect(told[2]).toMatchObject({ stars: 3, best: true });
    expect(career.progress.credits).toBe(1500);
  });

  test('a zone adds up the slides between its ends', () => {
    const { career, told, challenges } = watch();
    const { road: name, from, to } = ZONES[0]!;
    const road = land.road(name);
    for (let s = from - 30; s < to + 30; s += 18 / 60) {
      const state = moving(18, 9);
      Object.assign(state.position, road.offsetAt(s, 0));
      challenges.update(1 / 60, state);
    }
    expect(told).toHaveLength(1);
    expect(told[0]!.stars).toBe(3);
    expect(career.progress.drifts['south-hairpins']).toBeGreaterThan(3400);
  });
});
