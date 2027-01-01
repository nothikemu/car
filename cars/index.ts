import type { CarSpec } from '../src/sim/car-spec';
import { condor } from './condor';
import { coupe } from './coupe';
import { finch } from './finch';
import { gheppio } from './gheppio';
import { kite } from './kite';
import { osprey } from './osprey';

/** The cars one can own, from the cheapest to the dearest. Names, prices and colors are in src/garage/catalog.ts. */
export const CARS: readonly CarSpec[] = [finch, condor, kite, osprey, coupe, gheppio];
