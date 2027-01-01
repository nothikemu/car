import type { CarSpec } from '../sim/car-spec';
import { PARTS, SLOTS, stock, type Fitted } from './parts';
import { tune, untuned, type Tuning } from './tuning';

/** A car as its owner has built it: the factory's measurements, with other parts, set up to taste. */
export function build(base: CarSpec, parts: Fitted = stock(), tuning: Tuning = untuned()): CarSpec {
  let car = base;
  for (const slot of SLOTS) car = PARTS[slot].parts[parts[slot]]!.fit(car);
  return tune(car, tuning);
}
