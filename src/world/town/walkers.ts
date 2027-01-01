import type { Mood, Person } from '../fair/site';
import { spotOn, type Walk } from './sidewalks';

/** How fast people walk, in m/s, and how fast they turn, in radians per second. */
const PACE = [1.2, 1.5] as const;
const TURNING = 3.4;
/** Seconds that somebody stands around where a walk ends. */
const PAUSE = 2.5;

/** Somebody who walks up and down a street, keeping to the right as people do. */
export class Walker implements Person {
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  mood: Mood = 'walk';
  private s: number;
  private way: 1 | -1;
  private off = 0;
  private readonly pace: number;
  private wait = 0;
  /** From 0 to 1: those with a high one stay at home when it rains or gets late. */
  readonly rank: number;
  /** The way to the nearest house, which nobody can jump through. */
  readonly wall: { x: number; z: number };

  constructor(
    private readonly walk: Walk,
    random: () => number,
    private readonly drift = (random() - 0.5) * 0.3,
  ) {
    this.s = walk.from + (walk.to - walk.from) * random();
    this.way = random() < 0.5 ? 1 : -1;
    this.pace = PACE[0] + (PACE[1] - PACE[0]) * random();
    this.rank = random();
    this.off = this.track();
    const { heading } = this.place();
    this.heading = this.ahead(heading);
    const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
    this.wall = { x: cos * walk.side, z: -sin * walk.side };
  }

  /** On the right of whoever comes toward them. */
  private track(): number {
    const { near, far, side } = this.walk;
    return (this.way === side ? far : near) + this.drift;
  }

  private ahead(heading: number): number {
    return heading + (this.way < 0 ? Math.PI : 0);
  }

  private place(): { heading: number } {
    const at = spotOn(this.walk, this.s, this.off);
    Object.assign(this, { x: at.x, y: at.y, z: at.z });
    return at;
  }

  step(dt: number): void {
    const { walk } = this;
    if (this.wait > 0) {
      this.wait -= dt;
      this.mood = this.wait > 0 ? 'idle' : 'walk';
    } else {
      this.s += this.way * this.pace * dt;
      if (this.s > walk.to || this.s < walk.from) {
        this.s = Math.min(Math.max(this.s, walk.from), walk.to);
        this.way = -this.way as 1 | -1;
        this.wait = PAUSE * (0.3 + 0.7 * this.rank);
      }
      const aside = this.track() - this.off;
      this.off += Math.sign(aside) * Math.min(Math.abs(aside), 0.5 * dt);
    }
    const { heading } = this.place();
    const turn = this.ahead(heading) - this.heading;
    const left = Math.atan2(Math.sin(turn), Math.cos(turn));
    this.heading += Math.sign(left) * Math.min(Math.abs(left), TURNING * dt);
  }
}

/** People for every walk: a few on a street, more along the harbor. */
export function strollers(all: readonly Walk[], random: () => number): Walker[] {
  return all.flatMap((walk) => {
    const long = walk.to - walk.from;
    const spacing = walk.road.kind === 'street' ? 17 : walk.side > 0 ? 24 : 13;
    return Array.from({ length: Math.round(long / spacing) }, () => new Walker(walk, random));
  });
}

/** Two or three who have met and stand there talking, turned to each other. */
export function chats(all: readonly Walk[], random: () => number): Person[] {
  const out: Person[] = [];
  for (const walk of all) {
    if (random() > 0.55) continue;
    const s = walk.from + 3 + (walk.to - walk.from - 6) * random();
    const wide = walk.far - walk.near;
    // On a narrow sidewalk they leave room for the others.
    const middle = spotOn(walk, s, walk.road.kind === 'street' ? walk.far - 0.25 : (walk.near + walk.far) / 2 + wide);
    const size = walk.road.kind === 'street' ? 2 : 2 + Math.floor(random() * 3);
    const turned = walk.road.kind === 'street' ? 0 : random() * 6;
    const rank = random();
    for (let k = 0; k < size; k++) {
      // Along the street, so that nobody stands in a wall.
      const angle = turned + (k / size) * 2 * Math.PI;
      const [right, back] = [Math.sin(angle) * (size > 2 ? 0.62 : 0), Math.cos(angle) * 0.46 * (size > 2 ? 1.35 : 1)];
      const [sin, cos] = [Math.sin(middle.heading), Math.cos(middle.heading)];
      const [dx, dz] = [cos * right + sin * back, -sin * right + cos * back];
      out.push({ x: middle.x + dx, y: middle.y, z: middle.z + dz, heading: Math.atan2(dx, dz), mood: 'idle', rank });
    }
  }
  return out;
}
