import type { Obstacle } from '../../sim/ground';
import type { Land } from '../island/land';

/** How somebody spends the day: standing around, dancing with both arms up, clapping, filming with a phone, walking, or sitting on a chair. */
export const MOODS = { idle: 0, dance: 1, clap: 2, film: 3, walk: 4, sit: 5 } as const;
export type Mood = keyof typeof MOODS;

export interface Person {
  x: number;
  y: number;
  z: number;
  heading: number;
  mood: Mood;
  /** From 0 to 1: those with a high one are only out on a fine day. */
  rank?: number;
  /** The way to a wall close by that nobody can jump through. */
  wall?: { x: number; z: number };
  /** Moves on by so many seconds, for those who are on their way somewhere. */
  step?(dt: number): void;
}

/** A barrier of the kind that holds back a crowd: its middle on the ground, and the way it faces. */
export interface Barrier {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** The festival stands beside the runway: this far along it, and this far from its middle, in meters. */
const RUNWAY_AT = 1400;
const EDGE = 34;
/** Half the length of the ground, how deep it is, and the length of one barrier. */
export const GROUND = { half: 84, deep: 186, from: 12 };
const BARRIER = 2.4;
/** Where things stand: along the runway, and away from it. */
export const PLACES = {
  gate: { a: 0, o: 15 },
  stage: { a: 0, o: 152 },
  desk: { a: 0, o: 96 },
  wheel: { a: -58, o: 92 },
  balloons: [{ a: 62, o: 62 }, { a: 66, o: 112 }, { a: -66, o: 150 }],
  trucks: [{ a: 44, o: 84, turn: -1 }, { a: 44, o: 93, turn: -1 }, { a: 44, o: 102, turn: -1 }, { a: -30, o: 84, turn: 1 }],
} as const;
export const TENTS: readonly { a: number; o: number; turn: -1 | 1 }[] = [-1, 1].flatMap((side) => [26, 34, 42, 50, 58, 66].map((o) => ({ a: side * 17, o, turn: side as -1 | 1 })));

const spot = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never };

/** The ground beside the runway that belongs to the festival. */
export class Lot {
  /** Middle of its front edge. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** The way one looks from the runway into it, as a heading. */
  readonly heading: number;
  private readonly along: { x: number; z: number };
  private readonly out: { x: number; z: number };

  constructor(protected readonly land: Land) {
    const runway = land.road('Runway');
    const p = runway.pointAt(RUNWAY_AT);
    const edge = runway.offsetAt(RUNWAY_AT, EDGE);
    const far = runway.offsetAt(RUNWAY_AT, EDGE + 1);
    [this.x, this.y, this.z] = [edge.x, p.y, edge.z];
    this.out = { x: far.x - edge.x, z: far.z - edge.z };
    // With the back to the runway, this is to the right.
    this.along = { x: -this.out.z, z: this.out.x };
    this.heading = Math.atan2(-this.out.x, -this.out.z);
  }

  /** A place on the ground, `a` to the right of the middle and `o` into the site. */
  at(a: number, o: number): { x: number; y: number; z: number } {
    const [x, z] = [this.x + this.along.x * a + this.out.x * o, this.z + this.along.z * a + this.out.z * o];
    return { x, y: this.land.at(x, z, this.y + 2, spot).height, z };
  }

  /** See `Land.tended`. */
  readonly tended = (x: number, z: number): 0 | 1 | 2 => {
    const [dx, dz] = [x - this.x, z - this.z];
    const [a, o] = [dx * this.along.x + dz * this.along.z, dx * this.out.x + dz * this.out.z];
    if (Math.abs(a) > GROUND.half + 4 || o < -12 || o > GROUND.deep + 6) return 0;
    const within = (w: number, from: number, to: number, middle = 0) => Math.abs(a - middle) < w && o > from && o < to;
    const { stage, desk, wheel } = PLACES;
    const floor = within(2.8, 14, 90) || within(15.4, stage.o - 7.4, stage.o + 8.4) || within(2.8, desk.o - 2.2, desk.o + 2.2) || within(4.7, wheel.o - 3.2, wheel.o + 3.2, wheel.a) || TENTS.some((tent) => within(2.4, tent.o - 2.5, tent.o + 2.5, tent.a));
    return floor ? 2 : 1;
  };
}

/** Where the festival is and who is there. The same every time. */
export class Site extends Lot {
  readonly people: Person[] = [];
  readonly barriers: Barrier[] = [];
  readonly solid: Obstacle[] = [];
  private state = 11;

  constructor(land: Land) {
    super(land);
    this.fence();
    this.crowd();
  }

  private random(): number {
    this.state = (this.state * 48271) % 2147483647;
    return this.state / 2147483647;
  }

  /** Walls around everything, so that no car gets among the people. */
  private fence(): void {
    const { half, deep, from } = GROUND;
    const line = (a0: number, o0: number, a1: number, o1: number) => {
      const long = Math.hypot(a1 - a0, o1 - o0);
      const count = Math.round(long / BARRIER);
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const turned = Math.atan2(o1 - o0, a1 - a0);
        this.barriers.push({ ...this.at(a0 + (a1 - a0) * t, o0 + (o1 - o0) * t), heading: this.heading + turned });
      }
      const [p, q] = [this.at(a0, o0), this.at(a1, o1)];
      this.solid.push({ kind: 'wall', ax: p.x, az: p.z, bx: q.x, bz: q.z, bottom: this.y - 2, top: this.y + 1.1 });
    };
    line(-half, from, half, from);
    line(half, from, half, deep);
    line(half, deep, -half, deep);
    line(-half, deep, -half, from);
  }

  private add(a: number, o: number, heading: number, mood: Mood): void {
    this.people.push({ ...this.at(a, o), heading, mood });
  }

  private crowd(): void {
    const { stage, desk } = PLACES;
    const r = () => this.random();
    // Before the stage, thickest at the front. Nobody stands on anybody's feet.
    const taken: [number, number][] = [];
    for (let tries = 0; taken.length < 310 && tries < 9000; tries++) {
      const o = stage.o - 15.5 - 36 * r() ** 1.5;
      const a = (r() * 2 - 1) * (13 + (stage.o - o) * 0.28);
      if (Math.hypot(a - desk.a, o - desk.o) < 5 || taken.some(([b, p]) => Math.hypot(a - b, o - p) < 0.62)) continue;
      taken.push([a, o]);
      const mood = r();
      const toStage = Math.atan2((a - stage.a) * 0.6, stage.o - o);
      this.add(a, o, this.heading + toStage + (r() - 0.5) * 0.4, mood < 0.5 ? 'dance' : mood < 0.68 ? 'clap' : mood < 0.82 ? 'film' : 'idle');
    }
    // Small groups between the tents, turned to each other.
    for (let i = 0; i < 34; i++) {
      const [a, o] = [(r() * 2 - 1) * 12.5, 20 + r() * 52];
      const size = 2 + Math.floor(r() * 3);
      for (let k = 0; k < size; k++) {
        const angle = (k / size) * 2 * Math.PI + r();
        this.add(a + Math.cos(angle) * 0.62, o + Math.sin(angle) * 0.62, this.heading + Math.atan2(Math.cos(angle), -Math.sin(angle)), 'idle');
      }
    }
    // And those who came for the cars, along the barrier.
    for (let a = -78; a < 78; a += 0.7 + r() * 1.9) {
      if (Math.abs(a) < 6) continue;
      const mood = r();
      this.add(a, GROUND.from + 0.75 + r() * 0.9, this.heading + Math.PI + (r() - 0.5) * 0.7, mood < 0.22 ? 'film' : mood < 0.42 ? 'clap' : mood < 0.55 ? 'dance' : 'idle');
    }
  }
}
