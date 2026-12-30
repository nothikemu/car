import { MPH } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';
import type { Land } from '../world/island/land';
import type { Road } from '../world/island/road';
import { starsFor, type Career } from './career';
import { driftRate } from './skills';

export type Marks = readonly [number, number, number];

/** A sign that measures how fast one passes. */
export interface SpeedTrap {
  id: string;
  name: string;
  about: string;
  road: string;
  /** Meters along the road, or a share of its length below 1. */
  at: number;
  /** Which way to come from, and how far off to start, in meters. */
  way: 1 | -1;
  lead: number;
  /** For one, two and three stars, in miles per hour. */
  marks: Marks;
}

/** A stretch of road where sliding is what counts. */
export interface DriftZone {
  id: string;
  name: string;
  about: string;
  road: string;
  from: number;
  to: number;
  /** For one, two and three stars, in points. */
  marks: Marks;
}

export const TRAPS: readonly SpeedTrap[] = [
  { id: 'promenade', name: 'Promenade', road: 'Ring Road', at: 230, way: 1, lead: 420, marks: [80, 105, 130], about: 'Between the palms and the shop windows. Mind the traffic.' },
  { id: 'west-shore', name: 'West shore', road: 'Ring Road', at: 6300, way: 1, lead: 700, marks: [110, 135, 155], about: 'The beach road opens up here. Come out of the last bend fast.' },
  { id: 'north-cliffs', name: 'Above the cliffs', road: 'Ring Road', at: 12100, way: 1, lead: 600, marks: [105, 130, 150], about: 'The sea is on the other side of the rail. Far down.' },
  { id: 'east-coast', name: 'East coast', road: 'Ring Road', at: 16300, way: 1, lead: 700, marks: [110, 135, 155], about: 'Long sweeps between pines and rocks, all the way down the coast.' },
  { id: 'valley', name: 'Valley straight', road: 'Valley Highway', at: 0.56, way: 1, lead: 1500, marks: [140, 165, 185], about: 'The fastest place on a public road. Four lanes, hardly a bend.' },
  { id: 'runway', name: 'Runway', road: 'Runway', at: 0.12, way: -1, lead: 1400, marks: [150, 175, 190], about: 'A mile of concrete to build up speed, and just enough left to stop.' },
];

export const ZONES: readonly DriftZone[] = [
  { id: 'south-hairpins', name: 'South hairpins', road: 'Vesper Pass', from: 1750, to: 2650, marks: [900, 2000, 3400], about: 'Hairpins on the way up to the pass. Handbrake in, throttle out.' },
  { id: 'north-side', name: 'North side', road: 'Vesper Pass', from: 4300, to: 5100, marks: [800, 1800, 3000], about: 'The pass falls toward the sea. Downhill the tail comes around by itself.' },
  { id: 'crater-bends', name: 'Crater bends', road: 'Crater Road', from: 1500, to: 2400, marks: [900, 2000, 3400], about: 'Black rock on one side and nothing on the other.' },
  { id: 'windmill-esses', name: 'Windmill esses', road: 'Windmill Road', from: 2500, to: 3400, marks: [900, 2000, 3400], about: 'Left, right, left, below the turbines. Find a rhythm.' },
  { id: 'cinder-slide', name: 'Cinder slide', road: 'Cinder Track', from: 2300, to: 3100, marks: [1100, 2400, 3900], about: 'On gravel everything slides. The question is how elegantly.' },
];

/** Credits for each star the first time. */
const STAR = 500;

export interface Outcome {
  name: string;
  /** What was measured, in words. */
  text: string;
  stars: number;
  best: boolean;
}

/** Watches for speed traps and drift zones as the player comes by, and keeps score. */
export class Challenges {
  /** The zone the player slides through right now, and their points in it. */
  zone: { spec: DriftZone; points: number } | null = null;
  readonly traps: { spec: SpeedTrap; road: Road; s: number }[];
  readonly zones: { spec: DriftZone; road: Road }[];
  private readonly last = new Map<SpeedTrap, number>();

  constructor(
    private readonly land: Land,
    private readonly career: Career,
    private readonly tell: (outcome: Outcome) => void,
  ) {
    this.traps = TRAPS.map((spec) => {
      const road = land.road(spec.road);
      return { spec, road, s: spec.at < 1 ? spec.at * road.length : spec.at };
    });
    this.zones = ZONES.map((spec) => ({ spec, road: land.road(spec.road) }));
  }

  /** Forgets where the player was, after a jump. */
  reset(): void {
    this.zone = null;
    this.last.clear();
  }

  update(dt: number, state: VehicleState): void {
    const { x, z } = state.position;
    const hit = this.land.nearestRoad(x, z, 6);
    for (const { spec, road, s } of this.traps) {
      if (hit?.road !== road) {
        this.last.delete(spec);
        continue;
      }
      let off = hit.s - s;
      if (road.record.closed) off = road.wrap(off + road.length / 2) - road.length / 2;
      const before = this.last.get(spec);
      this.last.set(spec, off);
      if (before !== undefined && Math.sign(before) !== Math.sign(off) && Math.abs(off - before) < 40) this.pass(spec, Math.hypot(state.speed, state.sideways));
    }

    const here = this.zones.find(({ spec, road }) => hit?.road === road && hit.s > spec.from && hit.s < spec.to);
    if (this.zone && this.zone.spec !== here?.spec) {
      const { spec, points } = this.zone;
      this.zone = null;
      if (points > 50) this.finish(spec, points);
    }
    if (here && !this.zone) this.zone = { spec: here.spec, points: 0 };
    if (this.zone) this.zone.points += driftRate(state) * dt;
  }

  private pass(spec: SpeedTrap, speed: number): void {
    const mph = speed / MPH;
    if (mph < 25) return;
    const known = this.career.progress.speeds[spec.id] ?? 0;
    const best = this.career.speed(spec.id, speed);
    const stars = starsFor(mph, spec.marks);
    this.reward(stars - starsFor(known / MPH, spec.marks));
    this.tell({ name: spec.name, text: `${Math.round(mph)} mph`, stars, best });
  }

  private finish(spec: DriftZone, points: number): void {
    const known = this.career.progress.drifts[spec.id] ?? 0;
    const best = this.career.drift(spec.id, points);
    const stars = starsFor(points, spec.marks);
    this.reward(stars - starsFor(known, spec.marks));
    this.tell({ name: spec.name, text: `${Math.round(points).toLocaleString('en-US')} points`, stars, best });
  }

  private reward(newStars: number): void {
    if (newStars > 0) this.career.earn(newStars * STAR);
  }
}
