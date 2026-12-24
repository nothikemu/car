import type { Vec3 } from '../core/math';
import { ROAD_RIGHT } from './highway';
import type { RoadPath } from './road-path';

export const LAMP_SPACING = 60;
/** Height of the light itself, in meters. */
export const LAMP_HEIGHT = 10.4;
/** The pole stands clear of the shoulder and its arm reaches back over it. */
export const POLE_AT = ROAD_RIGHT + 1.7;
export const ARM = 2.3;

/** Part of the loop has no lamps: there it is only headlights, moon and dials. In meters along the road. */
const DARK = [5400, 9300] as const;

/** Light on level ground straight below a lamp, in the scene's units, where noon-bright sky alone gives 3.5. */
export const LAMP_LIGHT = 1.15;

export interface Lamp {
  /** Distance along the road, and where the light hangs. */
  s: number;
  x: number;
  z: number;
  heading: number;
}

export function isLit(s: number): boolean {
  return s < DARK[0] || s > DARK[1];
}

/** Every street lamp on the highway. */
export class LampRow {
  readonly lamps: Lamp[] = [];

  constructor(private readonly path: RoadPath) {
    for (let s = LAMP_SPACING / 2; s < path.length; s += LAMP_SPACING) {
      if (isLit(s)) this.lamps.push({ s, ...path.offsetAt(s, POLE_AT - ARM) });
    }
  }

  /** The lamps nearest to a place on the road: some it has passed, then some ahead. */
  around(s: number, behind: number, ahead: number): Lamp[] {
    const { lamps } = this;
    const at = this.path.wrap(s);
    let next = lamps.findIndex((lamp) => lamp.s >= at);
    if (next < 0) next = 0;
    return Array.from({ length: behind + ahead }, (_, i) => lamps[(next - behind + i + lamps.length) % lamps.length]!);
  }
}

/** How strongly a lamp shines at an angle from straight down. Its lens throws extra light outward, up to a cutoff. */
export function throwOf(cosine: number): number {
  const sine2 = 1 - cosine * cosine;
  const cutoff = Math.min(Math.max((cosine - 0.17) / 0.2, 0), 1);
  return (1 + 1.5 * sine2) * cutoff * cutoff * (3 - 2 * cutoff);
}

/**
 * The street light that falls on a spot, as one lamp: the direction to it, and its strength compared to the ground
 * straight below. Between two lamps it fades to nothing, so that its shadows can change over unseen.
 */
export function passingLight(lamps: Lamp[], x: number, y: number, z: number): { toward: Vec3; strength: number } {
  let [first, second] = [Infinity, Infinity];
  let nearest: Lamp | undefined;
  for (const lamp of lamps) {
    const distance = Math.hypot(lamp.x - x, lamp.z - z);
    if (distance < first) {
      second = first;
      first = distance;
      nearest = lamp;
    } else second = Math.min(second, distance);
  }
  if (!nearest) return { toward: { x: 0, y: 1, z: 0 }, strength: 0 };
  const drop = LAMP_HEIGHT - y;
  const away = Math.hypot(first, drop);
  const toward = { x: (nearest.x - x) / away, y: drop / away, z: (nearest.z - z) / away };
  // Equally far from two lamps means halfway between them.
  const lead = Math.min(Math.max((second - first) / 14, 0), 1);
  const share = lead * lead * (3 - 2 * lead);
  return { toward, strength: throwOf(toward.y) * (LAMP_HEIGHT / away) ** 2 * share };
}
