import type { CarSpec } from '../sim/car-spec';
import { build } from './build';
import { CATALOG, type CarId } from './catalog';
import { PARTS, stock, type Fitted, type Slot } from './parts';
import { rate } from './rating';

/** A rival's car, built to keep up with the player's. */
export interface Rival {
  id: CarId;
  spec: CarSpec;
  force: number;
}

/** In which order a sensible owner spends money, one step at a time. */
const WISHES: readonly Slot[] = ['tires', 'exhaust', 'weight', 'engine', 'suspension', 'gearbox', 'floor'];
/** Three rounds of better parts. */
const ROUNDS = 3;

let every: Rival[] | null = null;
let onGravel: Rival[] | null = null;

/** Every car at every stage of being built up, each rated once. */
function builds(gravel: boolean): Rival[] {
  const known = gravel ? onGravel : every;
  if (known) return known;
  const out: Rival[] = [];
  for (const { id, spec } of CATALOG) {
    const fitted: Fitted = stock();
    const add = () => {
      const parts = gravel ? { ...fitted, tires: PARTS.tires.parts.length - 1 } : { ...fitted };
      const car = build(spec, parts);
      const rating = rate(car);
      out.push({ id, spec: car, force: gravel ? rating.dirt : rating.force });
    };
    add();
    for (let round = 1; round <= ROUNDS; round++) {
      for (const slot of WISHES) {
        if (gravel && slot === 'tires') continue;
        fitted[slot] = round;
        add();
      }
    }
  }
  if (gravel) onGravel = out;
  else every = out;
  return out;
}

/** Nobody takes a car to a rally whose road tires cope worse with loose ground than this, unless the player does. */
const DELICATE = -0.2;
/** Cars this far apart, in points of the rating, still make a race. */
const CLOSE = 0.55;

/**
 * Cars that fit the player's, the closest match first: of every kind the one that was built up just far enough. Kinds that
 * are too fast even in stock, or never get fast enough, stay at home. `gravel` is for races off the pavement, where tires
 * count for more than power.
 */
export function rivalsFor(mine: CarSpec, gravel = false): Rival[] {
  const rating = rate(mine);
  const wanted = gravel ? rating.dirt : rating.force;
  const best = new Map<CarId, Rival>();
  const at = (id: CarId) => CATALOG.find((offer) => offer.id === id)!.spec.tires.loose;
  for (const rival of builds(gravel)) {
    if (gravel && at(rival.id) < DELICATE && rival.id !== mine.id) continue;
    const known = best.get(rival.id);
    if (!known || Math.abs(rival.force - wanted) < Math.abs(known.force - wanted)) best.set(rival.id, rival);
  }
  const sorted = [...best.values()].sort((a, b) => Math.abs(a.force - wanted) - Math.abs(b.force - wanted));
  const close = sorted.filter(({ force }) => Math.abs(force - wanted) < CLOSE);
  // At least two kinds, or every race would be a one-make series.
  return close.length >= 2 ? close : sorted.slice(0, 2);
}
