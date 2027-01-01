import { describe, expect, test } from 'vitest';
import { build } from '../../src/garage/build';
import { CATALOG, offerOf } from '../../src/garage/catalog';
import { COLORS } from '../../src/garage/paint';
import { Garage, newStable, type Stable } from '../../src/garage/garage';
import { priceOf, SLOTS, stock } from '../../src/garage/parts';
import { rate, windOf } from '../../src/garage/rating';
import { rivalsFor } from '../../src/garage/rivals';
import { DIALS, untuned } from '../../src/garage/tuning';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { Vehicle } from '../../src/sim/vehicle';

const purse = (credits: number) => ({ credits, earn(more: number) { this.credits += more; } });
const open = (credits = 0, stable = newStable()) => {
  const mine = purse(credits);
  return { mine, garage: new Garage(stable, mine) };
};
const full = (level: number) => Object.fromEntries(SLOTS.map((slot) => [slot, level])) as ReturnType<typeof stock>;

describe('the garage', () => {
  test('sells a car once, to whoever can pay, and puts them in it', () => {
    const { garage, mine } = open(40_000);
    expect(garage.buy(offerOf('osprey'))).toBe(false);
    expect(garage.buy(offerOf('kite'))).toBe(true);
    expect(mine.credits).toBe(2_000);
    expect(garage.chosen.id).toBe('kite');
    expect(garage.buy(offerOf('kite'))).toBe(false);
    expect(mine.credits).toBe(2_000);
    garage.choose('coupe');
    expect(garage.chosen.id).toBe('coupe');
    garage.choose('gheppio');
    expect(garage.chosen.id).toBe('coupe');
  });

  test('takes a car back for half of what it and its parts cost, but never the last one', () => {
    const { garage, mine } = open(60_000);
    expect(garage.sell(garage.chosen)).toBe(false);
    garage.buy(offerOf('kite'));
    const kite = garage.chosen;
    garage.fit(kite, 'tires', 1);
    const paid = offerOf('kite').price + priceOf('tires', 1, offerOf('kite').price);
    expect(mine.credits).toBe(60_000 - paid);
    expect(Math.abs(garage.worth(kite) - paid / 2)).toBeLessThan(101);
    expect(garage.sell(kite)).toBe(true);
    expect(mine.credits).toBe(60_000 - paid + Math.round(paid / 200) * 100);
    expect(garage.chosen.id).toBe('coupe');
    expect(garage.owned('kite')).toBeUndefined();
    expect(garage.sell(kite)).toBe(false);
  });

  test('takes money for a part only the first time', () => {
    const { garage, mine } = open(20_000);
    const car = garage.chosen;
    const cost = priceOf('tires', 1, offerOf('coupe').price);
    expect(garage.fit(car, 'tires', 1)).toBe(true);
    expect(mine.credits).toBe(20_000 - cost);
    expect(garage.fit(car, 'tires', 0)).toBe(true);
    expect(garage.fit(car, 'tires', 1)).toBe(true);
    expect(mine.credits).toBe(20_000 - cost);
    expect(garage.fit(car, 'engine', 3) || mine.credits >= 0).toBe(true);
    expect(mine.credits).toBeGreaterThanOrEqual(0);
  });

  test('makes sense of whatever was saved', () => {
    const broken = { cars: [{ id: 'spaceship' }, { id: 'finch', look: { color: 99, finish: 'velvet' }, fitted: { engine: 3, tires: 2 }, bought: { tires: [2, 77] }, tuning: { springs: 9 } }, { id: 'finch' }], chosen: 'boat' } as unknown as Stable;
    const { garage } = open(0, broken);
    expect(garage.stable.cars.map(({ id }) => id)).toEqual(['finch']);
    const car = garage.chosen;
    // A part that was never bought goes back on the shelf.
    expect(car.fitted.engine).toBe(0);
    expect(car.fitted.tires).toBe(2);
    expect(car.look.color).toBeLessThan(COLORS.length);
    expect(car.look.finish).toBe('gloss');
    expect(car.tuning.springs).toBe(1);
    expect(open(0, {} as Stable).garage.chosen.id).toBe('coupe');
  });
});

describe('building a car', () => {
  test('leaves the factory’s numbers alone', () => {
    for (const { spec } of CATALOG) {
      const before = structuredClone(spec);
      build(spec, full(3), { ...untuned(), springs: 1, gearing: -1 });
      expect(spec).toEqual(before);
      expect(build(spec).massHeight).toBeCloseTo(spec.massHeight, 10);
      expect(build(spec).brakes.front).toBeCloseTo(spec.brakes.front, 6);
    }
  });

  test('every part makes the car faster, and each step more than the one before', () => {
    for (const { spec } of CATALOG) {
      const forces = [0, 1, 2, 3].map((level) => rate(build(spec, full(level))).force);
      for (let i = 1; i < 4; i++) expect(forces[i]!).toBeGreaterThan(forces[i - 1]! + 0.3);
      for (const slot of SLOTS) {
        if (slot === 'suspension' || slot === 'gearbox') continue;
        const better = rate(build(spec, { ...stock(), [slot]: 3 }));
        expect(better.force, `${spec.id} ${slot}`).toBeGreaterThan(rate(spec).force + 0.02);
      }
    }
  });

  test('gravel tires help on gravel and cost a little on the road', () => {
    for (const { spec } of CATALOG) {
      const [before, after] = [rate(spec), rate(build(spec, { ...stock(), tires: 4 }))];
      if (before.dirt < 9.5) expect(after.dirt).toBeGreaterThan(before.dirt + (spec.tires.loose > 0.7 ? -0.6 : 0.8));
      expect(after.force).toBeLessThan(before.force);
    }
  });

  test('no set-up makes a car that cannot be driven', () => {
    const idle = createDriverInputs();
    for (const { spec } of CATALOG) {
      for (const end of [-1, 1]) {
        const tuning = Object.fromEntries(DIALS.map(({ key }) => [key, end])) as unknown as ReturnType<typeof untuned>;
        const car = new Vehicle(build(spec, full(3), tuning));
        for (let t = 0; t < 2.5; t += 0.001) car.step(0.001, { ...idle, throttle: 1 });
        expect(car.state.speed, `${spec.id} ${end}`).toBeGreaterThan(12);
        expect(Math.abs(car.state.position.x)).toBeLessThan(1);
        for (let t = 0; t < 2; t += 0.001) car.step(0.001, { ...idle, steer: 0.12, throttle: 0.3 });
        expect(car.chassis.body.up.y).toBeGreaterThan(0.95);
        expect(Math.abs(Math.atan2(car.state.sideways, car.state.speed))).toBeLessThan(0.25);
      }
    }
  });
});

describe('the rating', () => {
  test('puts the cars in the order anyone would', () => {
    const force = (id: string) => rate(offerOf(id).spec).force;
    expect(force('osprey')).toBeLessThan(force('condor'));
    expect(force('condor')).toBeLessThan(force('finch'));
    expect(force('finch')).toBeLessThan(force('kite'));
    expect(force('kite')).toBeLessThan(force('coupe'));
    expect(force('coupe')).toBeLessThan(force('gheppio'));
    const dirt = CATALOG.map(({ id, spec }) => ({ id, dirt: rate(spec).dirt })).sort((a, b) => b.dirt - a.dirt);
    expect(dirt.slice(0, 2).map(({ id }) => id)).toEqual(['kite', 'osprey']);
    expect(windOf(0)).toBe('Calm');
    expect(windOf(12)).toBe('Hurricane');
  });
});

describe('rivals', () => {
  test('bring several kinds of cars that are about as fast as the player’s', () => {
    for (const { spec } of CATALOG) {
      for (const level of [0, 2]) {
        const mine = build(spec, full(level));
        const field = rivalsFor(mine);
        const { force } = rate(mine);
        expect(field.length, `${spec.id} ${level}`).toBeGreaterThanOrEqual(2);
        expect(Math.abs(field[0]!.force - force)).toBeLessThan(0.35);
        for (const rival of field) expect(Math.abs(rival.force - force)).toBeLessThan(1.7);
      }
    }
    // Most of the time three kinds or more.
    const kinds = CATALOG.map(({ spec }) => rivalsFor(spec).length);
    expect(kinds.reduce((a, b) => a + b) / kinds.length).toBeGreaterThan(2.6);
  });

  test('come on gravel tires when the race is on gravel', () => {
    const field = rivalsFor(offerOf('kite').spec, true);
    expect(field.map(({ id }) => id)).not.toContain('gheppio');
    for (const { id, spec } of field) expect(spec.tires.loose).toBeGreaterThan(Math.min(offerOf(id).spec.tires.loose + 0.2, 0.95));
  });
});
