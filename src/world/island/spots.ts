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
}

/** Places to start from. */
export const SPOTS: readonly Spot[] = [
  { name: 'Harbor', road: 'Ring Road', at: 640, way: 1 },
  { name: 'Airfield', road: 'Runway', at: 0.985, way: -1 },
  { name: 'Vesper Pass', road: 'Vesper Pass', at: 0.56, way: -1 },
  { name: 'Crater rim', road: 'Crater Road', at: 0.985, way: -1 },
  { name: 'North cliffs', road: 'Ring Road', at: 0.545, way: 1 },
  { name: 'Lighthouse', road: 'Lighthouse Road', at: 0.97, way: -1 },
  { name: 'Windmills', road: 'Windmill Road', at: 0.5, way: 1 },
  { name: 'Cinder Track', road: 'Cinder Track', at: 0.45, way: 1 },
];

/** Middle of the lane that a car drives in, in meters right of the road's middle. */
export function laneOf(road: Road, way: 1 | -1): number {
  const wide: Record<Road['kind'], number> = { highway: 1.8, coast: 1.85, pass: 1.6, lane: 1.4, street: 1.7, dirt: 0, runway: 0 };
  return wide[road.kind] * way;
}

export function findSpot(land: Land, { road: name, at, way }: Spot): { road: Road; s: number; lateral: number; way: 1 | -1 } {
  const road = land.road(name);
  return { road, s: at < 1 ? at * road.length : at, lateral: laneOf(road, way), way };
}
