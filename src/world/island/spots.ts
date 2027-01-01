import type { Land } from './land';
import type { Road } from './road';

/** Somewhere to put the car: on a road, so far along it, in the right lane of one of its two ways. */
export interface Spot {
  name: string;
  road: string;
  /** Meters along the road, or a share of its length when below 1. */
  at: number;
  /** 1 along the road, -1 back. */
  way: 1 | -1;
  /** What a player finds there, in a sentence. */
  about: string;
}

/** Places to start from. */
export const SPOTS: readonly Spot[] = [
  { name: 'Harbor', road: 'Ring Road', at: 640, way: 1, about: 'The promenade in front of the town. A good first drive goes along the coast from here.' },
  { name: 'Festival', road: 'Runway', at: 0.9, way: -1, about: 'Music, food and a big wheel beside the runway. After dark the sky belongs to the fireworks.' },
  { name: 'Airfield', road: 'Runway', at: 0.985, way: -1, about: 'A mile of runway with nothing in the way. Find out how fast the car goes.' },
  { name: 'Vesper Pass', road: 'Vesper Pass', at: 0.56, way: -1, about: 'The saddle between the volcano and the eastern ridge, with hairpins down both sides.' },
  { name: 'Crater rim', road: 'Crater Road', at: 0.985, way: -1, about: 'The end of the climb, 2,260 ft above the sea. From here it only goes down.' },
  { name: 'North cliffs', road: 'Ring Road', at: 0.545, way: 1, about: 'The coast road at its highest, with the sea straight below the rail.' },
  { name: 'Lighthouse', road: 'Lighthouse Road', at: 0.97, way: -1, about: 'An islet in the southwest, over the only bridge.' },
  { name: 'Windmills', road: 'Windmill Road', at: 0.5, way: 1, about: 'A tight road over the western hills, past the wind turbines.' },
  { name: 'Cinder Track', road: 'Cinder Track', at: 0.45, way: 1, about: 'Gravel through the forest on the west flank of the volcano.' },
];

/** Middle of the lane that a car drives in, in meters right of the road's middle. */
export function laneOf(road: Road, way: 1 | -1): number {
  const wide: Record<Road['kind'], number> = { highway: 1.8, coast: 1.85, pass: 1.6, lane: 1.4, street: 1.7, dirt: 0, runway: 0 };
  return wide[road.kind] * way;
}

export function findSpot(land: Land, { road: name, at, way }: Pick<Spot, 'road' | 'at' | 'way'>): { road: Road; s: number; lateral: number; way: 1 | -1 } {
  const road = land.road(name);
  return { road, s: at < 1 ? at * road.length : at, lateral: laneOf(road, way), way };
}
