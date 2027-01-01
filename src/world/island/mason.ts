import type { Obstacle } from '../../sim/ground';
import type { Place } from './data';

export type Triple = readonly [number, number, number];

/** What a wall shows: nothing, a house's front, a shop's front, the plain side of a house, or sheet metal. */
export const WALL = { blank: 0, front: 1, shop: 2, side: 3, metal: 4, glass: 5, church: 6 } as const;

/** What the walls of houses are painted with, as shares of light. */
export const PAINTS = [[0.52, 0.45, 0.33], [0.54, 0.5, 0.42], [0.5, 0.29, 0.19], [0.48, 0.34, 0.15], [0.53, 0.52, 0.48], [0.33, 0.4, 0.42], [0.52, 0.37, 0.27], [0.4, 0.43, 0.33]] as const;
/** Which of them a house has. `own` is its seed, from 0 to 1. */
export const paintOf = (own: number): number => Math.floor((Math.sin(own * 127.1 + 3433.4) * 43758.5453 - Math.floor(Math.sin(own * 127.1 + 3433.4) * 43758.5453)) * PAINTS.length);
/** What a wall shows and its paint travel as one number: the paint in steps of a twentieth. */
const PAINT_STEP = 0.05;

/** Heights of the ground floor and the floors above, in meters. The shader that draws the windows counts with the same ones. */
export const GROUND_FLOOR = 3.6;
export const FLOOR = 3.05;

/** Triangles for one material, ready for the renderer. Positions are measured from the block's corner. */
export class Pile {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly uv: number[] = [];
  /** Walls: width, height, seed, and what they show. Painted things: red, green, blue and roughness. */
  readonly data: number[] = [];
  readonly index: number[] = [];

  /** Four corners in order around the face, seen from outside or not: `out` settles which way it looks. */
  quad(corners: readonly [Triple, Triple, Triple, Triple], out: Triple, uvs: readonly (readonly [number, number])[], data: readonly [number, number, number, number], smooth?: readonly Triple[]): void {
    const [a, b, c] = corners;
    const n: Triple = cross(sub(b, a), sub(c, a));
    const outward = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0;
    const l = Math.hypot(...n) || 1;
    const first = this.position.length / 3;
    corners.forEach((p, i) => {
      this.position.push(...p);
      const own = smooth?.[i] ?? (outward ? n : [-n[0], -n[1], -n[2]]).map((v) => v / l);
      this.normal.push(own[0]!, own[1]!, own[2]!);
      this.uv.push(...uvs[i]!);
      this.data.push(...data);
    });
    if (outward) this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    else this.index.push(first, first + 2, first + 1, first, first + 3, first + 2);
  }
}

const sub = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Triple, b: Triple): Triple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Colors of plaster, shutters and awnings, as light they reflect. */
const PLASTER: readonly Triple[] = [[0.62, 0.55, 0.42], [0.64, 0.6, 0.52], [0.6, 0.38, 0.26], [0.58, 0.43, 0.2], [0.62, 0.62, 0.58], [0.42, 0.5, 0.52], [0.62, 0.47, 0.36], [0.5, 0.54, 0.42], [0.55, 0.32, 0.22], [0.64, 0.57, 0.36]];
export const CLOTH: readonly Triple[] = [[0.42, 0.05, 0.04], [0.05, 0.16, 0.3], [0.06, 0.22, 0.13], [0.5, 0.28, 0.05], [0.5, 0.48, 0.42]];
/** The cloth of a shop's awning. */
export const clothOf = (own: number): Triple => CLOTH[Math.floor(own * 97) % CLOTH.length]!;
const STONE: Triple = [0.42, 0.39, 0.33];
const IRON: Triple = [0.02, 0.022, 0.024];
const WHITE: Triple = [0.62, 0.62, 0.6];
const WOOD: Triple = [0.16, 0.105, 0.065];

export interface Piles {
  walls: Pile;
  roofs: Pile;
  /** Everything of a single color. */
  painted: Pile;
  /** Small things that are only worth drawing nearby. */
  detail: Pile;
}

export const createPiles = (): Piles => ({ walls: new Pile(), roofs: new Pile(), painted: new Pile(), detail: new Pile() });

/** Parts that move or shine, for the renderer to add: where they are and which way they face. */
export interface Extra {
  kind: 'rotor' | 'beacon' | 'warning';
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** Builds one place into piles whose origin is `ox`, `oz`. */
export class Mason {
  readonly solid: Obstacle[] = [];
  readonly extras: Extra[] = [];
  private place!: Place;
  private piles!: Piles;
  private sin = 0;
  private cos = 0;
  private ox = 0;
  private oz = 0;
  private roll = 0;

  build(place: Place, piles: Piles, ox: number, oz: number): void {
    Object.assign(this, { place, piles, ox, oz, sin: Math.sin(place.heading), cos: Math.cos(place.heading), roll: place.seed });
    this[place.thing]();
  }

  /** A repeatable number from 0 to 1, a new one each time. */
  private dice(): number {
    this.roll = (this.roll * 9301 + 49297) % 233280;
    return this.roll / 233280;
  }

  /** From the plan of the place, `u` right of its front (looking out) and `w` into it, to the block. */
  private at(u: number, y: number, w: number): Triple {
    const { place, sin, cos } = this;
    return [place.x + cos * u + sin * w - this.ox, place.y + y, place.z - sin * u + cos * w - this.oz];
  }

  private way(u: number, y: number, w: number): Triple {
    return [this.cos * u + this.sin * w, y, -this.sin * u + this.cos * w];
  }

  /** An upright wall from one corner of the plan to another. `out` is the way it faces. */
  private wall([u0, w0]: readonly [number, number], [u1, w1]: readonly [number, number], y0: number, y1: number, shows: number, out: readonly [number, number], seed: number): void {
    const wide = Math.hypot(u1 - u0, w1 - w0);
    this.piles.walls.quad(
      [this.at(u0, y0, w0), this.at(u1, y0, w1), this.at(u1, y1, w1), this.at(u0, y1, w0)],
      this.way(out[0], 0, out[1]),
      [[0, y0], [wide, y0], [wide, y1], [0, y1]],
      [wide, y1, seed, shows + paintOf(seed) * PAINT_STEP],
    );
  }

  /** A solid box in one color, between two corners of the plan. */
  private box([u0, y0, w0]: Triple, [u1, y1, w1]: Triple, color: Triple, rough = 0.8, pile = this.piles.painted): void {
    const data = [...color, rough] as unknown as readonly [number, number, number, number];
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
    const p = (u: number, y: number, w: number) => this.at(u, y, w);
    pile.quad([p(u0, y0, w0), p(u1, y0, w0), p(u1, y1, w0), p(u0, y1, w0)], this.way(0, 0, -1), uvs, data);
    pile.quad([p(u0, y0, w1), p(u1, y0, w1), p(u1, y1, w1), p(u0, y1, w1)], this.way(0, 0, 1), uvs, data);
    pile.quad([p(u0, y0, w0), p(u0, y0, w1), p(u0, y1, w1), p(u0, y1, w0)], this.way(-1, 0, 0), uvs, data);
    pile.quad([p(u1, y0, w0), p(u1, y0, w1), p(u1, y1, w1), p(u1, y1, w0)], this.way(1, 0, 0), uvs, data);
    pile.quad([p(u0, y1, w0), p(u1, y1, w0), p(u1, y1, w1), p(u0, y1, w1)], [0, 1, 0], uvs, data);
    if (y0 > 0.3) pile.quad([p(u0, y0, w0), p(u1, y0, w0), p(u1, y0, w1), p(u0, y0, w1)], [0, -1, 0], uvs, data);
  }

  /** A round thing standing on the plan: rings of height and radius, smooth all around. */
  private turned(u: number, w: number, rings: readonly (readonly [y: number, r: number])[], color: Triple | ((y: number) => Triple), rough = 0.6, sides = 20, pile = this.piles.painted): void {
    for (let k = 0; k < rings.length - 1; k++) {
      const [[y0, r0], [y1, r1]] = [rings[k]!, rings[k + 1]!];
      const c = typeof color === 'function' ? color((y0 + y1) / 2) : color;
      const lean = (r0 - r1) / Math.max(Math.hypot(y1 - y0, r0 - r1), 1e-6);
      const flat = Math.sqrt(Math.max(1 - lean * lean, 0));
      for (let i = 0; i < sides; i++) {
        const [a, b] = [(i / sides) * Math.PI * 2, ((i + 1) / sides) * Math.PI * 2];
        const p = (t: number, y: number, r: number) => this.at(u + Math.cos(t) * r, y, w + Math.sin(t) * r);
        const n = (t: number): Triple => this.way(Math.cos(t) * flat, lean, Math.sin(t) * flat);
        pile.quad([p(a, y0, r0), p(b, y0, r0), p(b, y1, r1), p(a, y1, r1)], n((a + b) / 2), [[0, 0], [1, 0], [1, 1], [0, 1]], [...c, rough] as unknown as readonly [number, number, number, number], [n(a), n(b), n(b), n(a)]);
      }
    }
  }

  /** Walls to run into, around the plan. */
  private block(u0 = -this.place.wide / 2, u1 = this.place.wide / 2, w0 = 0, w1 = this.place.deep, tall = 9): void {
    const { place } = this;
    const corners = [[u0, w0], [u1, w0], [u1, w1], [u0, w1]].map(([u, w]) => this.at(u!, 0, w!));
    corners.forEach(([x, , z], i) => {
      const [nx, , nz] = corners[(i + 1) % 4]!;
      this.solid.push({ kind: 'wall', ax: x + this.ox, az: z + this.oz, bx: nx + this.ox, bz: nz + this.oz, bottom: place.y - 4, top: place.y + tall });
    });
  }

  /** Two slopes with their ridge along the street, or four. Tiles overhang the walls a little. */
  private roof(u0: number, u1: number, w0: number, w1: number, y: number, rise: number, hip: boolean, over = 0.38): void {
    const { roofs, walls } = this.piles;
    const seed = this.dice();
    const [a0, a1, b0, b1] = [u0 - (hip ? over : 0.04), u1 + (hip ? over : 0.04), w0 - over, w1 + over];
    const middle = (w0 + w1) / 2;
    const drop = (rise * over) / ((w1 - w0) / 2);
    const [low, top] = [y - drop, y + rise];
    const inset = hip ? Math.min((b1 - b0) / 2, (a1 - a0) / 2 - 0.2) : 0;
    const slope = Math.hypot((b1 - b0) / 2, top - low);
    const p = (u: number, h: number, w: number) => this.at(u, h, w);
    const wide = a1 - a0;
    const data = [wide, slope, seed, 0] as const;
    roofs.quad([p(a0, low, b0), p(a1, low, b0), p(a1 - inset, top, middle), p(a0 + inset, top, middle)], this.way(0, 1, -0.5), [[0, 0], [wide, 0], [wide - inset, slope], [inset, slope]], data);
    roofs.quad([p(a1, low, b1), p(a0, low, b1), p(a0 + inset, top, middle), p(a1 - inset, top, middle)], this.way(0, 1, 0.5), [[0, 0], [wide, 0], [wide - inset, slope], [inset, slope]], data);
    if (hip) {
      const deep = b1 - b0;
      for (const [u, side] of [[a0, -1], [a1, 1]] as const) {
        const tip = p(u - side * inset, top, middle);
        roofs.quad([p(u, low, b0), p(u, low, b1), tip, tip], this.way(side, 1, 0), [[0, 0], [deep, 0], [deep / 2, slope], [deep / 2, slope]], [deep, slope, seed, 0]);
      }
    } else {
      // The gables carry the wall up to the ridge.
      for (const [u, side] of [[u0, -1], [u1, 1]] as const) {
        const tip = p(u, top - 0.02, middle);
        const deep = w1 - w0;
        const own = (this.place.seed % 1000) / 1000;
        walls.quad([p(u, y - 0.02, w0), p(u, y - 0.02, w1), tip, tip], this.way(side, 0, 0), [[0, 0.2], [deep, 0.2], [deep / 2, rise], [deep / 2, rise]], [deep, 0, own, WALL.blank + paintOf(own) * PAINT_STEP]);
      }
    }
    // The underside of the overhang, dark as it is.
    this.box([a0 + 0.02, low - 0.16, b0 + 0.03], [a1 - 0.02, low - 0.01, b0 + over + 0.1], [0.3, 0.27, 0.22], 0.9);
  }

  private heightOf(floors: number): number {
    return GROUND_FLOOR + (floors - 1) * FLOOR + 0.4;
  }

  private house(front: number): void {
    const { wide, deep, floors, seed } = this.place;
    const own = (seed % 1000) / 1000;
    const [half, tall] = [wide / 2, this.heightOf(floors)];
    const base = -1.6;
    this.wall([-half, 0], [half, 0], base, tall, front, [0, -1], own);
    this.wall([-half, deep], [half, deep], base, tall, WALL.side, [0, 1], own);
    // Where a neighbor stands closer, nobody sees these.
    this.wall([-half, 0], [-half, deep], base, tall, WALL.side, [-1, 0], own);
    this.wall([half, 0], [half, deep], base, tall, WALL.side, [1, 0], own);
    if (this.dice() < 0.76) this.roof(-half, half, 0, deep, tall, deep * (0.17 + 0.07 * this.dice()), false);
    else this.flat(-half, half, 0, deep, tall);
    // Stone along the foot and under the eaves.
    const { detail } = this.piles;
    this.box([-half, tall - 0.3, -0.12], [half, tall - 0.12, 0], STONE, 0.8, detail);
    this.box([-half, GROUND_FLOOR - 0.12, -0.07], [half, GROUND_FLOOR + 0.02, 0], STONE, 0.8, detail);
    if (this.dice() < 0.7) {
      const u = (this.dice() - 0.5) * wide * 0.6;
      this.box([u - 0.35, tall, deep * 0.62], [u + 0.35, tall + deep * 0.2 + 1, deep * 0.62 + 0.6], [0.36, 0.26, 0.2], 0.9);
    }
    this.block(-half, half, 0, deep, tall);
    const bays = Math.max(1, Math.round(wide / 2.75));
    if (front === WALL.shop) this.awning(bays, own);
    for (let floor = 1; floor < floors; floor++) {
      if (this.dice() > (floor === 1 ? 0.55 : 0.3)) continue;
      const first = Math.floor(this.dice() * bays);
      this.balcony(first, Math.min(bays, first + 1 + Math.floor(this.dice() * 2)), wide / bays, GROUND_FLOOR + (floor - 1) * FLOOR);
    }
  }

  /** A roof terrace behind a low wall. */
  private flat(u0: number, u1: number, w0: number, w1: number, y: number): void {
    const cap: Triple = [0.5, 0.47, 0.4];
    this.box([u0, y - 0.05, w0], [u1, y, w1], [0.34, 0.3, 0.26], 0.95);
    for (const [a, b] of [[[u0, y, w0], [u1, y + 0.75, w0 + 0.25]], [[u0, y, w1 - 0.25], [u1, y + 0.75, w1]], [[u0, y, w0], [u0 + 0.25, y + 0.75, w1]], [[u1 - 0.25, y, w0], [u1, y + 0.75, w1]]] as const) this.box(a as unknown as Triple, b as unknown as Triple, cap, 0.9);
  }

  private awning(bays: number, own: number): void {
    const { wide } = this.place;
    const cloth = clothOf(own);
    const { detail } = this.piles;
    const [from, to] = [-wide / 2 + 0.35, wide / 2 - 0.35];
    const stripes = Math.max(4, bays * 5);
    for (let i = 0; i < stripes; i++) {
      const [a, b] = [from + ((to - from) * i) / stripes, from + ((to - from) * (i + 1)) / stripes];
      const c = i % 2 ? WHITE : cloth;
      const data = [...c, 0.92] as unknown as readonly [number, number, number, number];
      const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
      for (const up of [1, -1]) detail.quad([this.at(a, 2.55, -1.45), this.at(b, 2.55, -1.45), this.at(b, 3.15, -0.02), this.at(a, 3.15, -0.02)], this.way(0, up, -0.3 * up), uvs, data);
      detail.quad([this.at(a, 2.3, -1.45), this.at(b, 2.3, -1.45), this.at(b, 2.55, -1.45), this.at(a, 2.55, -1.45)], this.way(0, 0, -1), uvs, data);
    }
  }

  private balcony(first: number, last: number, bay: number, y: number): void {
    const { detail } = this.piles;
    const start = -this.place.wide / 2;
    const [a, b] = [start + first * bay + 0.35, start + last * bay - 0.35];
    this.box([a, y - 0.1, -0.95], [b, y + 0.05, 0], STONE, 0.85, detail);
    this.box([a, y + 1.02, -0.94], [b, y + 1.07, -0.89], IRON, 0.5, detail);
    for (const u of [a, b - 0.04]) this.box([u, y + 1.02, -0.92], [u + 0.04, y + 1.07, 0], IRON, 0.5, detail);
    const bars = Math.round((b - a) / 0.16);
    for (let i = 0; i <= bars; i++) {
      const u = a + ((b - a - 0.02) * i) / bars;
      detail.quad([this.at(u, y + 0.05, -0.92), this.at(u + 0.022, y + 0.05, -0.92), this.at(u + 0.022, y + 1.03, -0.92), this.at(u, y + 1.03, -0.92)], this.way(0, 0, -1), [[0, 0], [1, 0], [1, 1], [0, 1]], [...IRON, 0.5]);
    }
  }

  private townhouse(): void {
    this.house(WALL.front);
  }

  private shop(): void {
    this.house(WALL.shop);
  }

  private villa(): void {
    const { wide, deep, floors, seed } = this.place;
    const own = (seed % 1000) / 1000;
    const [half, tall] = [wide / 2, this.heightOf(floors) - 0.2];
    this.wall([-half, 0], [half, 0], -2.5, tall, WALL.front, [0, -1], own);
    this.wall([-half, deep], [half, deep], -2.5, tall, WALL.side, [0, 1], own);
    this.wall([-half, 0], [-half, deep], -2.5, tall, WALL.side, [-1, 0], own);
    this.wall([half, 0], [half, deep], -2.5, tall, WALL.side, [1, 0], own);
    this.roof(-half, half, 0, deep, tall, deep * 0.2, true, 0.55);
    this.box([half * 0.3, tall, deep * 0.5], [half * 0.3 + 0.7, tall + deep * 0.22 + 0.7, deep * 0.5 + 0.7], PLASTER[Math.floor(own * 53) % PLASTER.length]!, 0.9);
    // A porch along part of the front.
    const { detail } = this.piles;
    if (this.dice() < 0.6) {
      const [a, b] = this.dice() < 0.5 ? [-half, 0.5] : [-0.5, half];
      this.box([a, 2.75, -2.3], [b, 2.93, 0], [0.34, 0.2, 0.13], 0.9);
      this.box([a, -0.6, -2.4], [b, 0.05, 0], STONE, 0.9);
      for (let u = a + 0.15; u < b; u += (b - a - 0.3) / 3) this.box([u - 0.11, 0, -2.25], [u + 0.11, 2.75, -2.03], WHITE, 0.8, detail);
    }
    this.block();
  }

  private farm(): void {
    const { deep } = this.place;
    this.villa();
    // The barn beside it: boards, and a tin roof.
    const [u0, u1] = [this.place.wide / 2 + 5, this.place.wide / 2 + 17];
    const own = 0.93;
    const [tall, back] = [4.4, deep + 5];
    for (const [a, b, out] of [[[u0, 0], [u1, 0], [0, -1]], [[u0, back], [u1, back], [0, 1]], [[u0, 0], [u0, back], [-1, 0]], [[u1, 0], [u1, back], [1, 0]]] as const) this.wall(a, b, -2.5, tall, WALL.metal, out, own);
    this.roof(u0, u1, 0, back, tall, 2.6, false, 0.3);
    this.block(u0, u1, 0, back);
  }

  private warehouse(): void {
    const { wide, deep } = this.place;
    const half = wide / 2;
    for (const [a, b, out] of [[[-half, 0], [half, 0], [0, -1]], [[-half, deep], [half, deep], [0, 1]], [[-half, 0], [-half, deep], [-1, 0]], [[half, 0], [half, deep], [1, 0]]] as const) this.wall(a, b, -1, 8, WALL.metal, out, 0.3);
    this.flat(-half, half, 0, deep, 8);
    this.block();
  }

  /** A round shell of corrugated metal with closed doors. */
  private hangar(): void {
    const { wide, deep } = this.place;
    const [half, tall, steps] = [wide / 2, 13, 18];
    const arc = (i: number): [number, number] => {
      const t = (i / steps) * Math.PI;
      return [-Math.cos(t) * half, Math.sin(t) ** 0.82 * tall];
    };
    let run = 0;
    for (let i = 0; i < steps; i++) {
      const [[u0, y0], [u1, y1]] = [arc(i), arc(i + 1)];
      const long = Math.hypot(u1 - u0, y1 - y0);
      this.piles.walls.quad(
        [this.at(u0, y0, 0), this.at(u0, y0, deep), this.at(u1, y1, deep), this.at(u1, y1, 0)],
        this.way(u0 + u1, y0 + y1, 0),
        [[0, run], [deep, run], [deep, run + long], [0, run + long]],
        [deep, 99, 0.62, WALL.metal],
      );
      for (const [w, side] of [[0.4, -1], [deep, 1]] as const) this.piles.walls.quad([this.at(u0, 0, w), this.at(u1, 0, w), this.at(u1, y1, w), this.at(u0, y0, w)], this.way(0, 0, side), [[u0 + half, 0], [u1 + half, 0], [u1 + half, y1], [u0 + half, y0]], [wide, 99, 0.2, WALL.metal]);
      run += long;
    }
    // Doors on rails, one a little open.
    for (let k = -2; k < 2; k++) this.box([k * 8.4 + 0.1, 0, 0.12 - 0.12 * (k & 1)], [k * 8.4 + 8.3, 8.6, 0.32], [0.17, 0.24, 0.3], 0.55);
    this.block(-half, half, 0, deep, tall);
  }

  private tower(): void {
    const [r, tall] = [this.place.wide / 2, 19];
    this.turned(0, r, [[-1, r * 0.62], [tall, r * 0.55]], [0.55, 0.54, 0.5], 0.85, 8);
    this.turned(0, r, [[tall, r * 0.55], [tall + 0.8, r * 1.05], [tall + 1.6, r * 1.08]], [0.3, 0.3, 0.3], 0.7, 8);
    for (let i = 0; i < 8; i++) {
      const [a, b] = [(i / 8) * Math.PI * 2, ((i + 1) / 8) * Math.PI * 2];
      const p = (t: number, y: number, k: number) => this.at(Math.cos(t) * r * k, y, r + Math.sin(t) * r * k);
      this.piles.walls.quad([p(a, tall + 1.6, 1.02), p(b, tall + 1.6, 1.02), p(b, tall + 4.8, 1.2), p(a, tall + 4.8, 1.2)], this.way(Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)), [[0, 0], [3.4, 0], [3.4, 3.2], [0, 3.2]], [3.4, 3.2, 0.5, WALL.glass]);
    }
    this.turned(0, r, [[tall + 4.8, r * 1.3], [tall + 5.2, r * 1.32], [tall + 5.3, 0.1]], [0.5, 0.5, 0.48], 0.7, 8);
    this.turned(0, r, [[tall + 5.2, 0.07], [tall + 12, 0.03]], IRON, 0.5, 5);
    const [x, y, z] = this.at(0, tall + 12.1, r);
    this.extras.push({ kind: 'warning', x: x + this.ox, y, z: z + this.oz, heading: 0 });
    this.block(-r, r, 0, 2 * r, tall);
  }

  private lighthouse(): void {
    const tall = 25;
    const bands = (y: number): Triple => (Math.floor((y + 1) / 5.2) % 2 ? [0.52, 0.05, 0.035] : WHITE);
    const rings: [number, number][] = Array.from({ length: 21 }, (_, i) => [-1.5 + (i / 20) * (tall + 1.5), 4.1 - (i / 20) * 1.6]);
    this.turned(0, 4, rings, bands, 0.55, 28);
    this.turned(0, 4, [[tall, 2.5], [tall + 0.4, 3.5], [tall + 0.7, 3.5], [tall + 0.7, 0.2]], [0.3, 0.3, 0.3], 0.6, 28);
    this.turned(0, 4, [[tall + 1.7, 3.45], [tall + 1.78, 3.45]], IRON, 0.5, 28);
    for (let i = 0; i < 20; i++) {
      const t = (i / 20) * Math.PI * 2;
      const [u, w] = [Math.cos(t) * 3.42, 4 + Math.sin(t) * 3.42];
      this.box([u - 0.03, tall + 0.7, w - 0.03], [u + 0.03, tall + 1.72, w + 0.03], IRON, 0.5);
    }
    for (let i = 0; i < 10; i++) {
      const [a, b] = [(i / 10) * Math.PI * 2, ((i + 1) / 10) * Math.PI * 2];
      const p = (t: number, y: number) => this.at(Math.cos(t) * 1.7, y, 4 + Math.sin(t) * 1.7);
      this.piles.walls.quad([p(a, tall + 0.7), p(b, tall + 0.7), p(b, tall + 3.3), p(a, tall + 3.3)], this.way(Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)), [[0, 0], [1.05, 0], [1.05, 2.6], [0, 2.6]], [1.05, 2.6, 0.99, WALL.glass]);
    }
    this.turned(0, 4, [[tall + 3.3, 2.1], [tall + 4.7, 0.9], [tall + 5.2, 0.12], [tall + 6.4, 0.03]], [0.45, 0.045, 0.03], 0.5, 20);
    const [x, y, z] = this.at(0, tall + 2, 4);
    this.extras.push({ kind: 'beacon', x: x + this.ox, y, z: z + this.oz, heading: 0 });
    // The keeper's house.
    const keep = { ...this.place };
    const [hx, , hz] = this.at(13, 0, 6);
    this.place = { ...keep, x: hx + this.ox, z: hz + this.oz, wide: 11, deep: 7.5, floors: 1 };
    this.villa();
    this.place = keep;
    this.block(-3.6, 3.6, 0.4, 7.6, tall);
  }

  private turbine(): void {
    const tall = 62;
    this.turned(0, 2, [[-2, 2.1], [0.4, 2.1], [0.5, 1.8], [tall, 1.05]], WHITE, 0.45, 18);
    const [x, y, z] = this.at(0, tall + 1.3, 2);
    this.box([-1.5, tall, -1.8], [1.5, tall + 2.7, 5.4], WHITE, 0.45);
    this.extras.push({ kind: 'rotor', x: x + this.ox - this.sin * 2.6, y, z: z + this.oz - this.cos * 2.6, heading: this.place.heading });
    this.extras.push({ kind: 'warning', x: x + this.ox, y: y + 1.6, z: z + this.oz, heading: 0 });
    this.block(-1.6, 1.6, 0.4, 3.6, tall);
  }

  private church(): void {
    const { wide, deep } = this.place;
    const [half, tall, own] = [wide / 2, 9, 0.12];
    const white = own;
    this.wall([-half, 0], [half, 0], -2, tall, WALL.church, [0, -1], white);
    this.wall([-half, deep], [half, deep], -2, tall, WALL.blank, [0, 1], white);
    this.wall([-half, 0], [-half, deep], -2, tall, WALL.church, [-1, 0], white);
    this.wall([half, 0], [half, deep], -2, tall, WALL.church, [1, 0], white);
    // The ridge runs into the church, so the roof is built turned by a quarter.
    const keep = this.place;
    const [cx, , cz] = this.at(0, 0, deep / 2);
    const turned = { ...keep, x: cx + this.ox, z: cz + this.oz, heading: keep.heading + Math.PI / 2 };
    Object.assign(this, { place: turned, sin: Math.sin(turned.heading), cos: Math.cos(turned.heading) });
    this.roof(-deep / 2, deep / 2, -half, half, tall, 4.6, false, 0.3);
    Object.assign(this, { place: keep, sin: Math.sin(keep.heading), cos: Math.cos(keep.heading) });
    const [t0, t1] = [half - 0.4, half + 4.8];
    for (const [a, b, out] of [[[t0, -0.6], [t1, -0.6], [0, -1]], [[t0, 4.6], [t1, 4.6], [0, 1]], [[t0, -0.6], [t0, 4.6], [-1, 0]], [[t1, -0.6], [t1, 4.6], [1, 0]]] as const) this.wall(a, b, -2, 21, WALL.church, out, white);
    this.box([t0 - 0.25, 20.6, -0.85], [t1 + 0.25, 21.2, 4.85], STONE, 0.8);
    this.turned((t0 + t1) / 2, 2, [[21.2, 3.4], [22.4, 2.7], [29, 0.08], [31, 0.03]], [0.34, 0.15, 0.09], 0.85, 4);
    this.block();
    this.block(t0, t1, -0.6, 4.6);
  }

  private observatory(): void {
    const r = this.place.wide / 2;
    this.turned(0, r, [[-4, r], [4.6, r], [4.9, r + 0.35], [5.2, r + 0.35]], [0.6, 0.6, 0.57], 0.75, 32);
    const dome: [number, number][] = Array.from({ length: 10 }, (_, i) => [5.2 + Math.sin((i / 9) * (Math.PI / 2)) * r * 0.97, Math.max(Math.cos((i / 9) * (Math.PI / 2)) * r * 0.97, 0.02)]);
    this.turned(0, r, dome, [0.66, 0.67, 0.68], 0.32, 32);
    this.box([-1.1, 5.4, -0.15], [1.1, 5.2 + r * 0.93, r * 0.62], [0.05, 0.055, 0.06], 0.6);
    this.box([-1.2, -1, -0.25], [1.2, 2.5, 0.6], WOOD, 0.7);
    this.block(-r * 0.85, r * 0.85, r * 0.15, r * 1.85);
  }

  private mast(): void {
    const tall = 58;
    const wide = (y: number) => 1.5 - (1.25 * y) / tall;
    for (let y = 0; y < tall; y += 4) {
      const [a, b] = [wide(y), wide(y + 4)];
      const c: Triple = (y / 4) % 2 ? WHITE : [0.5, 0.06, 0.04];
      for (const [su, sw] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) this.box([su * a - 0.09, y - (y ? 0 : 2), 1.5 + sw * a - 0.09], [su * b + 0.09, y + 4, 1.5 + sw * b + 0.09], c, 0.5);
      for (const w of [-1, 1]) this.box([-a, y + 1.9, 1.5 + w * a - 0.05], [a, y + 2, 1.5 + w * a + 0.05], c, 0.5);
      for (const u of [-1, 1]) this.box([u * a - 0.05, y + 1.9, 1.5 - a], [u * a + 0.05, y + 2, 1.5 + a], c, 0.5);
    }
    for (const y of [tall * 0.5, tall + 0.5]) {
      const [x, h, z] = this.at(0, y, 1.5);
      this.extras.push({ kind: 'warning', x: x + this.ox, y: h, z: z + this.oz, heading: 0 });
    }
    this.block(-1.6, 1.6, 0, 3.1);
  }

  /** A wooden pier with a few boats tied to it. */
  private pier(): void {
    const { deep, y } = this.place;
    const top = 1.9 - y;
    this.box([-2, top - 0.3, 0], [2, top, deep], [0.3, 0.24, 0.17], 0.9);
    for (let w = 2; w < deep; w += 6) for (const u of [-1.9, 1.9]) this.box([u - 0.16, -9 - y, w - 0.16], [u + 0.16, top + 0.9, w + 0.16], [0.12, 0.09, 0.065], 0.95);
    for (let w = 11; w < deep - 6; w += 12) for (const side of [-1, 1]) if (this.dice() < 0.8) this.boat(side * (4.6 + this.dice()), w, side);
  }

  private boat(u: number, w: number, side: number): void {
    const level = 0.05 - this.place.y;
    const long = 7.5 + 3.5 * this.dice();
    const wide = long * 0.27;
    const hull = this.dice() < 0.6 ? WHITE : CLOTH[Math.floor(this.dice() * 3)]!;
    const { painted } = this.piles;
    const steps = 8;
    const width = (t: number) => (wide / 2) * Math.min(1, 0.78 + 0.5 * t, 1.9 * (1 - t) ** 0.55);
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
    for (let i = 0; i < steps; i++) {
      const [t0, t1] = [i / steps, (i + 1) / steps];
      const [u0, u1] = [u + side * t0 * long, u + side * t1 * long];
      const [a, b] = [width(t0), width(t1)];
      const sheer = (t: number) => level + 0.75 + 0.35 * t * t;
      for (const s of [-1, 1]) {
        painted.quad([this.at(u0, level - 0.4, w + s * a * 0.6), this.at(u1, level - 0.4, w + s * b * 0.6), this.at(u1, sheer(t1), w + s * b), this.at(u0, sheer(t0), w + s * a)], this.way(0, 0.1, s), uvs, [...hull, 0.35]);
      }
      painted.quad([this.at(u0, sheer(t0) - 0.08, w - a), this.at(u1, sheer(t1) - 0.08, w - b), this.at(u1, sheer(t1) - 0.08, w + b), this.at(u0, sheer(t0) - 0.08, w + a)], [0, 1, 0], uvs, [0.36, 0.25, 0.15, 0.6]);
    }
    const mast = u + side * long * 0.45;
    this.box([mast - 1.4, level + 0.75, w - wide * 0.27], [mast + 1.1, level + 1.35, w + wide * 0.27], WHITE, 0.4);
    if (this.dice() < 0.7) {
      this.box([mast - 0.05, level + 0.7, w - 0.05], [mast + 0.05, level + long * 1.25, w + 0.05], [0.5, 0.5, 0.5], 0.4);
      this.box([Math.min(mast, mast - side * long * 0.36), level + 1.75, w - 0.09], [Math.max(mast, mast - side * long * 0.36), level + 1.98, w + 0.09], CLOTH[1]!, 0.8);
    }
  }
}
