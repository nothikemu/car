/**
 * Measures whole races. That takes minutes, so it only happens on request:
 *
 *     MEASURE=field LEVEL=hard npx vitest run tests/race/measure.test.ts
 *     MEASURE=keys PACE=0.7 LEVEL=easy ONLY=harbor,climb npx vitest run tests/race/measure.test.ts
 *
 * With CAR=kite the player's car is that one. CARS=mixed has the others bring one of each kind, CARS=fit those that the game
 * would pick. WET=1 soaks the roads, and PUDDLES names a file with the pixels of public/textures/noise.webp, four bytes each,
 * which fills their hollows.
 *
 * `field` lets rivals drive every car, the player's too. `keys` puts a stand-in for a person with four keys in the player's.
 * What comes out is added to tests/visual/out/races.txt.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CATALOG } from '../../src/garage/catalog';
import { rivalsFor } from '../../src/garage/rivals';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { RACES } from '../../src/race/events';
import { Race, type Level } from '../../src/race/race';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { lowSpots } from '../../src/world/puddles';
import { loadLand } from './island';
import { KeyDriver } from './key-driver';

const { MEASURE = '', LEVEL = 'medium', PACE = '0.8', ONLY = '', CAR = 'coupe', CARS: FIELD = '', WET = '0', PUDDLES = '' } = process.env;
const ALL = CATALOG.map(({ spec }) => spec);
const mine = ALL.find(({ id }) => id === CAR)!;
const theirs = (gravel = false) => (FIELD === 'fit' ? rivalsFor(mine, gravel).map((rival) => rival.spec) : FIELD === 'mixed' ? ALL : [coupe]);
/** Harder than this counts as a crash. Rivals may rub, they may not ram. */
const HARD = 0.3;

const report = (line: string) => {
  mkdirSync('tests/visual/out', { recursive: true });
  appendFileSync('tests/visual/out/races.txt', `${line}\n`);
};

describe.skipIf(MEASURE === '')(`races at the ${LEVEL} level`, () => {
  const picked = RACES.filter(({ id }) => ONLY === '' || ONLY.split(',').includes(id));

  test.each(picked)('$name', async (spec) => {
    const drive = new Drive(await loadLand(), mine);
    Object.assign(drive.land.moisture, { wet: Number(WET), puddles: Number(WET) });
    if (PUDDLES) {
      const data = new Uint8ClampedArray(readFileSync(PUDDLES));
      drive.land.moisture.low = lowSpots({ size: Math.sqrt(data.length / 4), data });
    }
    const race = new Race(drive, spec, theirs(spec.gravel), LEVEL as Level, MEASURE === 'field');
    const keys = MEASURE === 'keys' ? new KeyDriver(race, Number(PACE)) : null;
    const idle = createDriverInputs();
    const crashes = race.runners.map(() => ({ last: -9, count: 0 }));
    const [me] = race.runners;
    while (race.time < 900 && !(keys ? me!.finished : race.runners.every((r) => r.finished))) {
      drive.advance(1 / 60, keys ? keys.drive() : idle);
      race.runners.forEach(({ car }, i) => {
        const crash = crashes[i]!;
        if (car.vehicle.state.hit < HARD || race.time < crash.last + 3) return;
        crash.last = race.time;
        crash.count++;
      });
    }
    const times = race.order.map((r) => `${r === me && keys ? 'you ' : ''}${FIELD ? `${r.car.vehicle.car.id} ` : ''}${r.finished ? r.finished.toFixed(1) : '-'}`).join(', ');
    const rivals = race.racers.slice(keys ? 1 : 0);
    const rescues = rivals.reduce((n, r) => n + r.rescues, 0);
    const mishaps = race.runners.reduce((n, r) => n + r.car.mishaps, 0);
    report(`${spec.name}, ${LEVEL}${WET === '0' ? '' : `, wet ${WET}`}: ${times}. Crashes ${crashes.reduce((n, c) => n + c.count, 0)}, rivals rescued ${rescues}`);
    if (keys) report(`    with keys at ${PACE}: place ${me!.place}, ${keys.knocks} knocks, ${keys.rescues} calls for help, ${keys.off.mean.toFixed(1)} m off the line, at most ${keys.off.most.toFixed(1)}`);
    expect(mishaps).toBe(0);
    if (!keys) expect(race.runners.every((r) => r.finished)).toBe(true);
    expect(rescues).toBeLessThan(3);
  }, 900000);
});
