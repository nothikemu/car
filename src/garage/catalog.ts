import { condor } from '../../cars/condor';
import { coupe } from '../../cars/coupe';
import { finch } from '../../cars/finch';
import { gheppio } from '../../cars/gheppio';
import { kite } from '../../cars/kite';
import { osprey } from '../../cars/osprey';
import type { CarSpec } from '../sim/car-spec';
import { colorNamed, type Look } from './paint';

export type CarId = 'coupe' | 'finch' | 'kite' | 'condor' | 'gheppio' | 'osprey';

/** A car as the shop sees it. All makers, names and shapes are made up. */
export interface Offer {
  id: CarId;
  maker: string;
  name: string;
  /** In credits. */
  price: number;
  /** One line that says what it is like to live with. */
  about: string;
  /** What kind of car it is, in two or three words. */
  kind: string;
  /** What turns the wheels, in words. */
  engine: string;
  spec: CarSpec;
  look: Look;
  /** Where the driver's place sits compared to the first car's: meters up and ahead. */
  cabin: { up: number; ahead: number };
  /** Middle of the headlights, in meters up and ahead. */
  lamps: { up: number; ahead: number };
  /** What one sees through its windows: heights of their lower edge and of the roof, how far behind the middle of the car its seats stand, and half the cabin's width. */
  room: readonly [number, number, number, number];
}

const look = (color: string, finish: Look['finish'], rims: Look['rims'], accent = 'Signal red', stripe = ''): Look => ({ color: colorNamed(color), finish, stripe: stripe ? colorNamed(stripe) : -1, rims, accent: colorNamed(accent) });

/** What the shop has, from the cheapest to the dearest. */
export const CATALOG: readonly Offer[] = [
  {
    id: 'finch', maker: 'Oriel', name: 'Finch S', price: 18_000, kind: 'Hot hatch', engine: '2.0 L turbo four, front-wheel drive',
    about: 'Light and eager. Pulls itself out of corners and lifts a back wheel into them.',
    spec: finch, look: look('Tangerine', 'gloss', 'graphite'), cabin: { up: 0.06, ahead: 0.43 }, lamps: { up: 0.66, ahead: 2.02 }, room: [0.95, 1.4, 0.18, 0.72],
  },
  {
    id: 'condor', maker: 'Marlow', name: 'Condor 7.0', price: 26_000, kind: 'Muscle car', engine: '7.0 L V8, rear-wheel drive',
    about: 'Seven liters and no manners. Made for long roads and longer slides.',
    spec: condor, look: look('Plum', 'metallic', 'graphite', 'Signal red', 'Chalk'), cabin: { up: 0.02, ahead: -0.07 }, lamps: { up: 0.67, ahead: 2.3 }, room: [0.9, 1.27, 0.62, 0.72],
  },
  {
    id: 'kite', maker: 'Nordvik', name: 'Kite Rally', price: 38_000, kind: 'Rally sedan', engine: '2.5 L turbo flat four, all-wheel drive',
    about: 'Grips where there is nothing to grip. The car for the Cinder Rally.',
    spec: kite, look: look('Chalk', 'gloss', 'graphite'), cabin: { up: 0.065, ahead: 0.45 }, lamps: { up: 0.69, ahead: 2.15 }, room: [0.94, 1.43, 0.16, 0.74],
  },
  {
    id: 'osprey', maker: 'Harrow', name: 'Osprey Trail', price: 42_000, kind: 'Desert truck', engine: '6.2 L V8, all-wheel drive',
    about: 'Knee-high tires and a foot of suspension. Roads are a suggestion.',
    spec: osprey, look: look('Sand', 'gloss', 'graphite'), cabin: { up: 0.46, ahead: 0.77 }, lamps: { up: 1.02, ahead: 2.45 }, room: [1.31, 1.9, -0.12, 0.76],
  },
  {
    id: 'coupe', maker: 'Halden', name: 'Shrike GT', price: 64_000, kind: 'Grand tourer', engine: '4.0 L twin-turbo V8, rear-wheel drive',
    about: 'Seven hundred horsepower in a good suit. Quick everywhere, forgiving almost everywhere.',
    spec: coupe, look: look('Deep blue', 'metallic', 'graphite'), cabin: { up: 0, ahead: 0 }, lamps: { up: 0.58, ahead: 2.1 }, room: [0.88, 1.24, 0.56, 0.72],
  },
  {
    id: 'gheppio', maker: 'Sarti', name: 'Gheppio V10', price: 145_000, kind: 'Mid-engine exotic', engine: '5.2 L V10, rear-wheel drive',
    about: 'Screams to 8,700 and corners as if on rails, right up to the moment it does not.',
    spec: gheppio, look: look('Signal red', 'gloss', 'black', 'Mustard'), cabin: { up: -0.155, ahead: 0.39 }, lamps: { up: 0.52, ahead: 2.0 }, room: [0.79, 1.12, 0.2, 0.74],
  },
];

export const offerOf = (id: string): Offer => {
  const offer = CATALOG.find((one) => one.id === id);
  if (!offer) throw new Error(`There is no car called "${id}"`);
  return offer;
};
