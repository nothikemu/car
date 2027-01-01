import { beforeAll, describe, expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { RACES } from '../../src/race/events';
import { COUNTDOWN, Race } from '../../src/race/race';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import type { Land } from '../../src/world/island/land';
import { loadLand } from './island';

let land: Land;
beforeAll(async () => {
  land = await loadLand();
});
const start = (id: string, over: object, everyoneRaces = true) => {
  const drive = new Drive(land, coupe);
  return { drive, race: new Race(drive, { ...RACES.find((r) => r.id === id)!, ...over }, [coupe], 'medium', everyoneRaces) };
};
const idle = createDriverInputs();
function run(drive: Drive, seconds: number, each: () => boolean | void, inputs = idle) {
  for (let t = 0; t < seconds; t += 0.02) {
    drive.advance(0.02, inputs);
    if (each()) return;
  }
}

describe('Race', () => {
  test('a field drives a lap of the town, meets nobody hard, and comes home in order', () => {
    const { drive, race } = start('harbor', { field: 4, laps: 1 });
    let hardest = 0;
    run(drive, 90, () => {
      for (const { car } of race.runners) hardest = Math.max(hardest, car.vehicle.state.hit);
      return race.runners.every((r) => r.finished);
    });
    expect(race.runners.every((r) => r.finished > 40 && r.finished < 75)).toBe(true);
    expect(hardest).toBeLessThan(0.35);
    expect(race.racers.every((r) => r.rescues === 0)).toBe(true);
    const times = race.order.map((r) => r.finished);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(race.order.map((r) => r.place)).toEqual([1, 2, 3, 4]);
  }, 60000);

  test('gravel is no trouble for a racer alone', () => {
    const { drive, race } = start('cinder', { field: 1 });
    let [worst, hardest] = [0, 0];
    const [me] = race.runners;
    run(drive, 70, () => {
      if (race.time > 6) worst = Math.max(worst, Math.abs(me!.lateral - race.line.lateralAt(me!.s)));
      hardest = Math.max(hardest, me!.car.vehicle.state.hit);
    });
    expect(me!.progress).toBeGreaterThan(1500);
    expect(worst).toBeLessThan(1.5);
    expect(hardest).toBe(0);
  }, 60000);

  test('two cars that end up on their roofs side by side are both back in the race soon', () => {
    // The player stays on the grid, far behind.
    const { drive, race } = start('harbor', { field: 3 }, false);
    run(drive, 30, () => race.time > 11);
    const wrecks = race.runners.slice(1);
    const { s } = wrecks[0]!;
    wrecks.forEach((runner, i) => {
      const spot = race.route.path.offsetAt(s + i * 1.5, i ? 2.4 : -2.4);
      runner.car.place(spot.x, spot.z, spot.heading);
      const { body } = runner.car.vehicle.chassis;
      Object.assign(body.orientation, { x: Math.sin(spot.heading / 2), y: 0, z: Math.cos(spot.heading / 2), w: 0 });
      body.position.y += 0.7;
      body.step(0);
      runner.follow(0);
    });
    const before = wrecks.map((r) => r.progress);
    run(drive, 14, () => {});
    wrecks.forEach((runner, i) => {
      expect(runner.car.vehicle.chassis.body.up.y).toBeGreaterThan(0.9);
      expect(runner.progress - before[i]!).toBeGreaterThan(60);
    });
  }, 60000);

  test('a player who asks for help is not put on top of somebody', () => {
    const { drive, race } = start('harbor', { field: 3 }, false);
    run(drive, 6, () => race.time > 1);
    const [me, other] = race.runners;
    other!.car.pilot = null;
    const spot = race.route.path.offsetAt(me!.s + 1, race.line.lateralAt(me!.s));
    other!.car.place(spot.x, spot.z, spot.heading);
    other!.follow(0);
    race.rescuePlayer();
    expect(Math.abs(me!.gapTo(other!))).toBeGreaterThan(6);
    run(drive, 1, () => {});
    expect(me!.car.vehicle.state.hit).toBe(0);
  }, 60000);

  test('nobody moves before it is go, and the player starts last', () => {
    const { drive, race } = start('climb', { field: 6 }, false);
    expect(race.order.at(-1)).toBe(race.runners[0]);
    const before = race.runners.map((r) => ({ ...r.car.state.position }));
    // Even with a foot on the brake, which would otherwise select reverse, or on the gas.
    run(drive, COUNTDOWN / 2, () => {}, { ...idle, brake: 1 });
    run(drive, COUNTDOWN / 2 - 0.1, () => {}, { ...idle, throttle: 1 });
    expect(race.runners[0]!.car.state.rpm).toBeGreaterThan(2500);
    race.runners.forEach((r, i) => expect(Math.hypot(r.car.state.position.x - before[i]!.x, r.car.state.position.z - before[i]!.z)).toBeLessThan(0.05));
    expect(race.counting).toBe(true);
    run(drive, 3, () => {}, { ...idle, throttle: 1 });
    expect(race.counting).toBe(false);
    for (const r of race.runners) expect(r.car.state.speed).toBeGreaterThan(12);
    expect(race.runners[0]!.place).toBe(6);
  });

  test('a player who leaves the route makes no progress until they are back', () => {
    const { drive, race } = start('climb', { field: 2 }, false);
    run(drive, COUNTDOWN + 0.5, () => {}, { ...idle, brake: 1 });
    const [me] = race.runners;
    const { progress, s } = me!;
    // Up the hill, straight across the bends.
    const far = race.route.path.offsetAt(s + 1800, 0);
    me!.car.place(far.x, far.z, far.heading, 0);
    run(drive, 0.5, () => {}, { ...idle, brake: 1 });
    expect(me!.astray).toBe(true);
    expect(me!.progress).toBeCloseTo(progress, 0);
    race.rescuePlayer();
    run(drive, 0.2, () => {}, { ...idle, brake: 1 });
    expect(me!.astray).toBe(false);
    expect(Math.abs(me!.progress - progress)).toBeLessThan(3);
  });

  test('ends without a trace', () => {
    const { drive, race } = start('valley', { field: 8 }, false);
    expect(drive.cars).toHaveLength(8);
    race.end();
    expect(drive.cars).toHaveLength(1);
    expect(drive.onStep).toBeNull();
  });

  test('pays the winner most', () => {
    const { race } = start('harbor', { field: 6 }, false);
    const prizes = [1, 2, 3, 4, 5, 6].map((place) => race.prize(place));
    expect(prizes[0]).toBe(race.spec.prize);
    for (let i = 1; i < 6; i++) expect(prizes[i]!).toBeLessThan(prizes[i - 1]!);
    expect(prizes.at(-1)).toBeGreaterThan(0);
  });
});

describe('rewinding a race', () => {
  test('takes back everyone, the clock and the traffic light, and it goes on from there', () => {
    const { drive, race } = start('harbor', { field: 4, laps: 2 });
    run(drive, 14, () => {});
    const then = { time: race.time, progress: race.runners.map((r) => r.progress), x: race.runners.map((r) => r.car.state.position.x) };
    run(drive, 6, () => {});
    expect(race.runners[1]!.progress).toBeGreaterThan(then.progress[1]! + 50);
    drive.rewind(6);
    expect(Math.abs(race.time - then.time)).toBeLessThan(0.08);
    race.runners.forEach((r, i) => {
      expect(Math.abs(r.progress - then.progress[i]!)).toBeLessThan(4);
      expect(Math.abs(r.car.state.position.x - then.x[i]!)).toBeLessThan(4);
    });
    run(drive, 40, () => {});
    expect(race.runners.every((r) => r.progress > then.progress[0]! + 700)).toBe(true);
    expect(race.racers.every((r) => r.rescues === 0)).toBe(true);
  }, 60000);
});
