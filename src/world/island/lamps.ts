import type { Vec3 } from '../../core/math';
import type { Land } from './land';
import { isMouth, type Mouth } from './ribbons';
import type { Road } from './road';

/** Height of a highway lamp above its foot, in meters. Lamps in town are smaller in every way. */
export const LAMP_HEIGHT = 10.4;
const TOWN_SCALE = 0.66;
/** From the light back to the pole. */
export const ARM = 2.3;

/** Light on level ground straight below a lamp, in the scene's units, where noon-bright sky alone gives 3.5. */
export const LAMP_LIGHT = 1.15;

export interface Lamp {
  /** Where the light hangs. */
  x: number;
  y: number;
  z: number;
  /** The way the road runs with the pole on its right. */
  heading: number;
  /** Compared to a highway lamp. */
  scale: number;
  /** Someone has knocked it over. */
  out?: boolean;
}

/** Street lamps: all over town, at the villages, along the valley highway, and where roads meet. */
export class Lamps {
  readonly all: Lamp[] = [];
  private readonly squares = new Map<number, Lamp[]>();

  constructor(
    private readonly land: Land,
    private readonly mouths: readonly Mouth[][],
  ) {
    const ring = land.road('Ring Road');
    const town = land.road('Harbor Avenue').pointAt(0);
    const near = (x: number, z: number, reach: number) => (px: number, pz: number) => Math.hypot(px - x, pz - z) < reach;
    const lit = [near(town.x, town.z, 950), near(-1130, -1790, 330), near(2820, 1700, 330)];
    this.along(ring, 44, 1, 0.85, (x, z) => lit.some((inside) => inside(x, z)));
    this.along(land.road('Valley Highway'), 62, 1, 1, () => true);
    this.along(land.road('Vesper Pass'), 46, 1, 0.8, near(town.x, town.z, 760));
    for (const road of land.roads) if (road.kind === 'street') this.along(road, 27, 0, TOWN_SCALE, () => true);
    // One where a side road opens, on the far side of the main road.
    for (const road of land.roads) {
      for (const joint of [road.record.start, road.record.end]) {
        if (!joint || joint.side === 0) continue;
        const main = land.roads[joint.road]!;
        if (main.kind === 'street' || main.kind === 'dirt' || road.kind === 'street') continue;
        this.put(main, joint.s, joint.side === 1 ? -1 : 1, 0.85);
      }
    }
    for (const lamp of this.all) {
      const key = squareOf(lamp.x, lamp.z);
      const list = this.squares.get(key);
      if (list) list.push(lamp);
      else this.squares.set(key, [lamp]);
    }
  }

  /** `side` 0 changes sides with every lamp. */
  private along(road: Road, spacing: number, side: 1 | -1 | 0, scale: number, where: (x: number, z: number) => boolean): void {
    const count = Math.max(Math.floor(road.length / spacing), 1);
    for (let i = 0; i < count; i++) {
      const s = ((i + 0.5) * road.length) / count;
      const p = road.pointAt(s);
      const on = side || (i % 2 ? 1 : -1);
      if (where(p.x, p.z) && !isMouth(road, this.mouths[road.index]!, s, on, 2)) this.put(road, s, on, scale);
    }
  }

  private put(road: Road, s: number, side: 1 | -1, scale: number): void {
    const p = road.pointAt(s);
    // In town the pole stands on the curb, elsewhere behind the shoulder and any rail.
    const pole = road.kind === 'street' ? p.half + 0.55 : p.flat + 0.75;
    const foot = road.offsetAt(s, side * pole);
    const light = road.offsetAt(s, side * (pole - ARM * scale));
    if (this.all.some((lamp) => Math.hypot(lamp.x - light.x, lamp.z - light.z) < 13)) return;
    const y = road.kind === 'street' ? foot.y + 0.13 : Math.min(this.land.height(foot.x, foot.z), foot.y + 0.4);
    this.all.push({ x: light.x, y: y + LAMP_HEIGHT * scale, z: light.z, heading: side > 0 ? p.heading : p.heading + Math.PI, scale });
  }

  /** Lamps within reach of a spot, nearest first. */
  around(x: number, z: number, count: number, reach = 420): Lamp[] {
    const found: { lamp: Lamp; away: number }[] = [];
    const steps = Math.ceil(reach / SQUARE);
    for (let j = -steps; j <= steps; j++) {
      for (let i = -steps; i <= steps; i++) {
        for (const lamp of this.squares.get(squareOf(x + i * SQUARE, z + j * SQUARE)) ?? []) {
          if (lamp.out) continue;
          const away = Math.hypot(lamp.x - x, lamp.z - z);
          if (away < reach) found.push({ lamp, away });
        }
      }
    }
    return found.sort((a, b) => a.away - b.away).slice(0, count).map(({ lamp }) => lamp);
  }
}

const SQUARE = 140;
const squareOf = (x: number, z: number) => Math.floor(x / SQUARE) * 4096 + Math.floor(z / SQUARE);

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
export function passingLight(lamps: readonly Lamp[], x: number, y: number, z: number): { toward: Vec3; strength: number } {
  const nearest = lamps[0];
  if (!nearest) return { toward: { x: 0, y: 1, z: 0 }, strength: 0 };
  const distance = (lamp: Lamp) => Math.hypot(lamp.x - x, lamp.z - z);
  const first = distance(nearest);
  const second = lamps[1] ? distance(lamps[1]) : Infinity;
  const drop = Math.max(nearest.y - y, 0.5);
  const away = Math.hypot(first, drop);
  const toward = { x: (nearest.x - x) / away, y: drop / away, z: (nearest.z - z) / away };
  // Equally far from two lamps means halfway between them.
  const lead = Math.min(Math.max((second - first) / 14, 0), 1);
  return { toward, strength: throwOf(toward.y) * Math.min(((LAMP_HEIGHT * nearest.scale) / away) ** 2, 1) * lead * lead * (3 - 2 * lead) };
}
