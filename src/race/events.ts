import type { Sky } from '../world/weather';
import type { RouteSpec } from './route';

/** A race that can be started from the map or from the road. */
export interface RaceSpec {
  id: string;
  name: string;
  about: string;
  route: RouteSpec;
  /** Times around, for a route that is closed. */
  laps: number;
  /** Cars at the start, the player's included. */
  field: number;
  /** When it is held, and in what weather, if that is part of it. */
  hour?: number;
  sky?: Sky;
  /** Mostly off the pavement. */
  gravel?: boolean;
  /** Credits for winning. The others get less. */
  prize: number;
}

export const RACES: readonly RaceSpec[] = [
  {
    id: 'harbor', name: 'Harbor Circuit', laps: 3, field: 6, prize: 4000,
    about: 'Three laps around the old town, between walls and shop windows, and flat out along the promenade.',
    route: { closed: true, legs: [{ road: 'Ring Road', from: 'East Avenue', to: 'West Avenue' }, { road: 'West Avenue', from: 'Ring Road', to: 'Harbor Avenue' }, { road: 'East Avenue', from: 'Harbor Avenue', to: 'Ring Road' }] },
  },
  {
    id: 'climb', name: 'Crater Climb', laps: 1, field: 8, prize: 7000,
    about: 'From the edge of town up to the crater rim. Every hairpin on the south side is on the way.',
    route: { legs: [{ road: 'Vesper Pass', from: 160, to: 'Crater Road' }, { road: 'Crater Road', from: 'Vesper Pass', to: 0.985 }] },
  },
  {
    id: 'descent', name: 'Pass Descent', laps: 1, field: 8, prize: 6000,
    about: 'Over the saddle and down the north side to the sea. Brakes matter more than power.',
    route: { legs: [{ road: 'Vesper Pass', from: 0.5, to: 'Ring Road' }, { road: 'Ring Road', from: 'Vesper Pass', to: 14900 }] },
  },
  {
    id: 'valley', name: 'Valley Sprint', laps: 1, field: 8, prize: 5000,
    about: 'Along the coast, then the whole highway at full speed. Whoever finds a slipstream wins.',
    route: { legs: [{ road: 'Ring Road', from: 760, to: 'Valley Highway' }, { road: 'Valley Highway', from: 0, to: 'end' }] },
  },
  {
    id: 'windmills', name: 'Windmill Run', laps: 1, field: 8, prize: 8000,
    about: 'Over the western hills on the narrowest road of the island. Hard to pass on, easy to fall off.',
    route: { legs: [{ road: 'Windmill Road', from: 60, to: 'Valley Highway' }, { road: 'Valley Highway', from: 'Windmill Road', to: 'Ring Road', way: -1 }] },
  },
  {
    id: 'cinder', name: 'Cinder Rally', laps: 1, field: 6, gravel: true, prize: 9000,
    about: 'Gravel through the woods below the volcano. The car never points where it goes.',
    route: { legs: [{ road: 'Cinder Track', from: 60, to: 'Valley Highway' }, { road: 'Valley Highway', from: 'Cinder Track', to: 'Windmill Road', way: -1 }] },
  },
  {
    id: 'east', name: 'East Coast at Night', laps: 1, field: 8, hour: 22.5, sky: 'clear', prize: 8000,
    about: 'From the north cliffs down the whole east coast, by headlight and moonlight.',
    route: { legs: [{ road: 'Ring Road', from: 11300, to: 17600 }] },
  },
  {
    id: 'island', name: 'Lap of the Island', laps: 1, field: 8, prize: 20000,
    about: 'Once around everything: town, beaches, cliffs and back. Nearly thirteen miles.',
    route: { closed: true, legs: [{ road: 'Ring Road', from: 780, to: 780 }] },
  },
];
