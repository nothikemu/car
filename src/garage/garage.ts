import type { CarSpec } from '../sim/car-spec';
import { build } from './build';
import { CATALOG, offerOf, type CarId, type Offer } from './catalog';
import { COLORS, FINISHES, RIMS, type Look } from './paint';
import { PARTS, priceOf, SLOTS, stock, type Fitted, type Slot } from './parts';
import { untuned, type Tuning } from './tuning';

/** A car someone owns. Everything about it that they chose. */
export interface Owned {
  id: CarId;
  look: Look;
  fitted: Fitted;
  /** Every part that was ever bought for it, by its number. Stock parts are always there. */
  bought: Partial<Record<Slot, number[]>>;
  tuning: Tuning;
}

/** What the browser remembers. */
export interface Stable {
  cars: Owned[];
  chosen: CarId;
}

/** Everyone starts with this car, and with enough for a small one more, or for some parts. */
const FIRST: CarId = 'coupe';
export const WELCOME = 20_000;

const factoryNew = (id: CarId): Owned => ({ id, look: { ...offerOf(id).look }, fitted: stock(), bought: {}, tuning: untuned() });
export const newStable = (): Stable => ({ cars: [factoryNew(FIRST)], chosen: FIRST });

/** Whoever pays. */
export interface Purse {
  readonly credits: number;
  /** Takes credits out, or puts some in, and keeps whatever else changed. */
  earn(credits: number): void;
}

/** The player's cars: buying them, painting them, and what is bolted to them. Keeps everything in `stable`, which can be saved as it is. */
export class Garage {
  constructor(
    readonly stable: Stable,
    private readonly purse: Purse,
  ) {
    this.sweep();
  }

  get chosen(): Owned {
    return this.stable.cars.find(({ id }) => id === this.stable.chosen)!;
  }

  owned(id: CarId): Owned | undefined {
    return this.stable.cars.find((car) => car.id === id);
  }

  /** What the car is now, parts and set-up included. */
  specOf({ id, fitted, tuning }: Owned): CarSpec {
    return build(offerOf(id).spec, fitted, tuning);
  }

  affords(credits: number): boolean {
    return this.purse.credits >= credits;
  }

  choose(id: CarId): void {
    if (!this.owned(id)) return;
    this.stable.chosen = id;
    this.purse.earn(0);
  }

  /** Buys a car and gets in. False if the money does not reach. */
  buy({ id, price }: Offer): boolean {
    if (this.owned(id) || !this.affords(price)) return false;
    this.stable.cars.push(factoryNew(id));
    this.stable.chosen = id;
    this.purse.earn(-price);
    return true;
  }

  /** What a dealer gives for a car: half of what it and its parts cost. */
  worth(car: Owned): number {
    const { price } = offerOf(car.id);
    const parts = SLOTS.flatMap((slot) => (car.bought[slot] ?? []).map((part) => priceOf(slot, part, price)));
    return Math.round((price + parts.reduce((sum, cost) => sum + cost, 0)) / 200) * 100;
  }

  /** Sells a car. Not the last one. Whoever was driving it gets into another. */
  sell(car: Owned): boolean {
    const { stable } = this;
    const at = stable.cars.indexOf(car);
    if (at < 0 || stable.cars.length < 2) return false;
    const worth = this.worth(car);
    stable.cars.splice(at, 1);
    if (stable.chosen === car.id) stable.chosen = stable.cars[0]!.id;
    this.purse.earn(worth);
    return true;
  }

  /** What it costs to have a part in the car: nothing once it was bought. */
  costOf(car: Owned, slot: Slot, part: number): number {
    return part === 0 || car.bought[slot]?.includes(part) ? 0 : priceOf(slot, part, offerOf(car.id).price);
  }

  /** Fits a part, and buys it first if need be. False if the money does not reach. */
  fit(car: Owned, slot: Slot, part: number): boolean {
    const cost = this.costOf(car, slot, part);
    if (!this.affords(cost)) return false;
    if (cost > 0) car.bought[slot] = [...(car.bought[slot] ?? []), part];
    car.fitted[slot] = part;
    this.purse.earn(-cost);
    return true;
  }

  paint(car: Owned, look: Partial<Look>): void {
    Object.assign(car.look, look);
    this.purse.earn(0);
  }

  tune(car: Owned, tuning: Partial<Tuning>): void {
    Object.assign(car.tuning, tuning);
    this.purse.earn(0);
  }

  /** What was saved may come from an older version, or from someone who edited it. Whatever makes no sense becomes stock again. */
  private sweep(): void {
    const { stable } = this;
    const known = new Set<string>(CATALOG.map(({ id }) => id));
    const cars = Array.isArray(stable.cars) ? stable.cars.filter((car, i, all) => car && known.has(car.id) && all.findIndex((other) => other?.id === car.id) === i) : [];
    stable.cars = cars.map((saved) => {
      const fresh = factoryNew(saved.id);
      const look = { ...fresh.look, ...saved.look };
      const color = (value: number, least = 0) => Number.isInteger(value) && value >= least && value < COLORS.length;
      if (!color(look.color)) look.color = fresh.look.color;
      if (!color(look.stripe, -1)) look.stripe = -1;
      if (!color(look.accent)) look.accent = fresh.look.accent;
      if (!(look.finish in FINISHES)) look.finish = fresh.look.finish;
      if (!(look.rims in RIMS)) look.rims = fresh.look.rims;
      const bought: Owned['bought'] = {};
      for (const slot of SLOTS) {
        const exists = (part: number) => Number.isInteger(part) && part > 0 && part < PARTS[slot].parts.length;
        const list = saved.bought?.[slot];
        if (Array.isArray(list)) bought[slot] = list.filter(exists);
        const part = saved.fitted?.[slot] ?? 0;
        fresh.fitted[slot] = bought[slot]?.includes(part) ? part : 0;
      }
      for (const key of Object.keys(fresh.tuning) as (keyof Tuning)[]) {
        const value = Number(saved.tuning?.[key]);
        if (Number.isFinite(value)) fresh.tuning[key] = Math.min(Math.max(value, -1), 1);
      }
      return { ...fresh, look, bought };
    });
    if (stable.cars.length === 0) Object.assign(stable, newStable());
    if (!this.owned(stable.chosen)) stable.chosen = stable.cars[0]!.id;
  }
}
