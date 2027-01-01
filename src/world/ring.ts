import type { Vec3 } from '../core/math';
import { smoothstep } from '../core/math';
import type { Place } from './island/data';
import type { Land } from './island/land';
import { clothOf, FLOOR, GROUND_FLOOR, PAINTS, paintOf, WALL } from './island/mason';

type Triple = readonly [number, number, number];

/** Directions around, and the most walls that count at once. */
export const WIDE = 256;
export const WALLS = 64;
/**
 * Rows of the table, each with four numbers for every direction. `near` holds the wall that stands there or -1, and how
 * far away trees are and how high they reach. `far` holds the color of the hills and how steeply they rise. The other
 * rows describe one wall in each column: its plane and where it begins, its heights, its color, and its awning.
 */
export const ROW = { near: 0, far: 1, plane: 2, heights: 3, color: 4, cloth: 5 } as const;
export const ROWS = 6;

/** Houses are found by squares of this size, and count up to this distance, in meters. */
const SQUARE = 64;
const REACH = 78;
/** Distances at which woods and hills are looked for, in meters. */
const IN_WOODS = [6, 9, 13, 19, 28, 40] as const;
const TO_HILLS = [50, 90, 150, 240, 380, 600, 950, 1500, 2300, 3500, 5200, 7600] as const;
/** Hills change slowly: this many directions are looked at again in each round. */
const SLICE = 24;
const TREE = 12.5;
const WOODED = 0.42;

/** The light that falls on things, in the scene's units. */
export interface Falling {
  /** The way to the sun or the moon, and what it puts on a surface that faces it. */
  from: Vec3;
  direct: Triple;
  /** What the sky puts on level ground, and the share of light that air takes away for each meter. */
  sky: number;
  haze: number;
}

/** A building as a mirror sees it: a box with a front. */
interface Block extends Pick<Place, 'x' | 'y' | 'z' | 'heading' | 'wide' | 'deep'> {
  tall: number;
  /** What its front and its other sides show, as in `WALL`. */
  front: number;
  sides: number;
  paint: Triple;
  cloth: Triple;
}

type Flat = { x: number; z: number };
/** One side of a box that faces the car. Everything is measured from there. */
interface Side {
  block: Block;
  a: Flat;
  b: Flat;
  nx: number;
  nz: number;
  plane: number;
  front: boolean;
}

/** The boxes that a building consists of. What is too thin or too far from any road to be mirrored has none. */
function blocksOf(place: Place): Block[] {
  const { x, y, z, heading, wide, deep } = place;
  const own = (place.seed % 1000) / 1000;
  const block = (tall: number, front: number, sides: number, paint: Triple): Block => ({ x, y, z, heading, wide, deep, tall, front, sides, paint, cloth: clothOf(own) });
  const house = GROUND_FLOOR + (place.floors - 1) * FLOOR + 0.4;
  switch (place.thing) {
    case 'shop':
      return [block(house, WALL.shop, WALL.side, PAINTS[paintOf(own)]!)];
    case 'townhouse':
    case 'villa':
    case 'farm':
      return [block(house, WALL.front, WALL.side, PAINTS[paintOf(own)]!)];
    case 'warehouse':
      return [block(8, WALL.metal, WALL.metal, [0.36, 0.38, 0.38])];
    case 'hangar':
      return [block(10, WALL.metal, WALL.metal, [0.3, 0.32, 0.33])];
    case 'church': {
      const white: Triple = [0.56, 0.53, 0.47];
      // Its tower stands beside it.
      const right = wide / 2 + 2.2;
      const tower = { ...block(21, WALL.blank, WALL.blank, white), x: x + Math.cos(heading) * right - Math.sin(heading) * 0.6, z: z - Math.sin(heading) * right - Math.cos(heading) * 0.6, wide: 5.2, deep: 5.2 };
      return [block(11, WALL.blank, WALL.blank, white), tower];
    }
    default:
      return [];
  }
}

/** What there is around the car to be mirrored in its paint and in the puddles beside it. */
export class Ring {
  readonly data = new Float32Array(WIDE * ROWS * 4).fill(-1);
  /** Where it was filled last. Everything in it is measured from there. */
  readonly center: Vec3 = { x: 0, y: 0, z: 0 };
  /** Walls that count right now. */
  count = 0;
  private readonly squares = new Map<number, Block[]>();
  /** For every direction the distance to the nearest wall, and which one that is. */
  private readonly nearest = new Float32Array(WIDE);
  private readonly seen = new Int16Array(WIDE);
  private next = 0;
  private known = false;

  constructor(private readonly land: Land) {
    for (const block of land.data.places.flatMap(blocksOf)) {
      const key = this.key(Math.floor(block.x / SQUARE), Math.floor(block.z / SQUARE));
      const list = this.squares.get(key);
      if (list) list.push(block);
      else this.squares.set(key, [block]);
    }
  }

  private key(i: number, j: number): number {
    return i * 65536 + j;
  }

  private put(row: number, column: number, a: number, b: number, c: number, d: number): void {
    const k = (row * WIDE + column) * 4;
    const { data } = this;
    data[k] = a;
    data[k + 1] = b;
    data[k + 2] = c;
    data[k + 3] = d;
  }

  /** Looks around from a place on the ground. `sunny` is the share of the sun that gets there. */
  fill({ x, y, z }: Vec3, light: Falling, sunny: number): void {
    const hopped = Math.hypot(x - this.center.x, z - this.center.z) > 120;
    Object.assign(this.center, { x, y, z });
    this.houses(light, sunny);
    this.woods();
    const rounds = this.known && !hopped ? SLICE : WIDE;
    for (let n = 0; n < rounds; n++) this.hill((this.next = (this.next + 1) % WIDE), light, sunny);
    this.known = true;
  }

  private houses(light: Falling, sunny: number): void {
    const { center, nearest, seen, data } = this;
    nearest.fill(REACH);
    seen.fill(-1);
    for (let i = 0; i < WIDE; i++) this.put(ROW.near, i, -1, 0, 0, 0);
    const sides: Side[] = [];
    for (let i = Math.floor((center.x - REACH) / SQUARE); i <= Math.floor((center.x + REACH) / SQUARE); i++) {
      for (let j = Math.floor((center.z - REACH) / SQUARE); j <= Math.floor((center.z + REACH) / SQUARE); j++) {
        for (const block of this.squares.get(this.key(i, j)) ?? []) {
          const [sin, cos] = [Math.sin(block.heading), Math.cos(block.heading)];
          const at = (u: number, w: number) => ({ x: block.x + cos * u + sin * w - center.x, z: block.z - sin * u + cos * w - center.z });
          const half = block.wide / 2;
          for (const [u0, w0, u1, w1, ou, ow] of [[-half, 0, half, 0, 0, -1], [-half, block.deep, half, block.deep, 0, 1], [-half, 0, -half, block.deep, -1, 0], [half, 0, half, block.deep, 1, 0]] as const) {
            const [a, b] = [at(u0, w0), at(u1, w1)];
            const [nx, nz] = [cos * ou + sin * ow, -sin * ou + cos * ow];
            // Only what faces this way can be seen.
            const plane = a.x * nx + a.z * nz;
            if (plane > -0.3) continue;
            this.hide(sides.length, a, b, nx, nz, plane);
            sides.push({ block, a, b, nx, nz, plane, front: ow === -1 });
          }
        }
      }
    }
    // Those that show somewhere get a column each.
    const columns = new Map<number, number>();
    for (let i = 0; i < WIDE; i++) {
      const k = seen[i]!;
      if (k < 0) continue;
      let n = columns.get(k);
      if (n === undefined && columns.size < WALLS) {
        columns.set(k, (n = columns.size));
        this.wall(n, sides[k]!, light, sunny);
      }
      if (n !== undefined) data[(ROW.near * WIDE + i) * 4] = n;
    }
    this.count = columns.size;
  }

  /** Enters a wall in every direction in which it is the nearest one. */
  private hide(k: number, a: Flat, b: Flat, nx: number, nz: number, plane: number): void {
    const { nearest, seen } = this;
    const first = Math.atan2(a.z, a.x);
    let turn = Math.atan2(b.z, b.x) - first;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const column = (angle: number) => ((angle + Math.PI) / (2 * Math.PI)) * WIDE - 0.5;
    for (let c = Math.ceil(column(Math.min(first, first + turn))); c <= Math.floor(column(Math.max(first, first + turn))); c++) {
      const i = ((c % WIDE) + WIDE) % WIDE;
      const angle = ((c + 0.5) / WIDE) * 2 * Math.PI - Math.PI;
      const into = Math.cos(angle) * nx + Math.sin(angle) * nz;
      if (into > -0.01) continue;
      const away = plane / into;
      if (away >= nearest[i]!) continue;
      nearest[i] = away;
      seen[i] = k;
    }
  }

  /** Writes down what one wall looks like. */
  private wall(n: number, { block: { y, tall, paint, cloth, front: shop, sides }, a, b, nx, nz, plane, front }: Side, light: Falling, sunny: number): void {
    const wide = Math.hypot(b.x - a.x, b.z - a.z);
    const [tx, tz] = [(b.x - a.x) / wide, (b.z - a.z) / wide];
    const foot = y - this.center.y;
    const { from, direct, sky } = light;
    const sun = Math.max(from.x * nx + from.z * nz, 0) * sunny;
    // A wall sees half of the sky, and some light from the street.
    const lit = (share: number, k: number) => (share * (direct[k]! * sun + sky * 0.62)) / Math.PI;
    this.put(ROW.plane, n, nx, nz, plane, -(a.x * tx + a.z * tz));
    this.put(ROW.heights, n, foot + tall, foot, front ? shop : sides, tz * nx - tx * nz);
    this.put(ROW.color, n, lit(paint[0], 0), lit(paint[1], 1), lit(paint[2], 2), wide);
    this.put(ROW.cloth, n, lit(cloth[0], 0), lit(cloth[1], 1), lit(cloth[2], 2), lit(1, 1));
  }

  /** Trees stand as a wall of leaves where the woods begin, unless a house is closer. */
  private woods(): void {
    const { land, center, nearest, data } = this;
    for (let i = 0; i < WIDE; i += 2) {
      const angle = ((i + 1) / WIDE) * 2 * Math.PI - Math.PI;
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      let [away, top] = [0, 0];
      for (const far of IN_WOODS) {
        if (far > nearest[i]!) break;
        if (land.woodsAt(center.x + dx * far, center.z + dz * far) < WOODED) continue;
        [away, top] = [far, land.height(center.x + dx * far, center.z + dz * far) - center.y + TREE];
        break;
      }
      for (const k of [i, i + 1]) {
        data[(ROW.near * WIDE + k) * 4 + 1] = away;
        data[(ROW.near * WIDE + k) * 4 + 2] = top;
      }
    }
  }

  /** How high the land rises in one direction, and its color through the air. */
  private hill(i: number, { from, direct, sky, haze }: Falling, sunny: number): void {
    const { land, center } = this;
    const angle = ((i + 0.5) / WIDE) * 2 * Math.PI - Math.PI;
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const eye = center.y + 1;
    let [steepest, at] = [-1, 0];
    for (const far of TO_HILLS) {
      const [x, z] = [center.x + dx * far, center.z + dz * far];
      const wooded = far < 2500 && land.woodsAt(x, z) > WOODED ? TREE * 0.8 : 0;
      const slope = (Math.max(land.stored(x, z), 0) + wooded - eye) / far;
      if (slope > steepest) [steepest, at] = [slope, far];
    }
    const [x, z] = [center.x + dx * at, center.z + dz * at];
    const height = land.stored(x, z);
    const woods = smoothstep(0.1, 0.5, land.woodsAt(x, z));
    const bare = smoothstep(430, 620, height);
    // Grass, forest, and rock. Water only mirrors the sky.
    const grass = [0.085, 0.1, 0.035] as const;
    const color = (k: number) => (grass[k]! * (1 - woods) + [0.03, 0.045, 0.018][k]! * woods) * (1 - bare) + [0.19, 0.16, 0.13][k]! * bare;
    // The side one sees faces this way.
    const sun = Math.max(-from.x * dx * 0.6 - from.z * dz * 0.6 + from.y * 0.6, 0) * sunny;
    const clear = Math.exp(-at * haze);
    const air = (sky / Math.PI) * (1 - clear);
    const seen = (k: number) => ((color(k) * (direct[k]! * sun + sky * 0.8)) / Math.PI) * clear + air * [0.82, 0.95, 1.15][k]!;
    const k = (ROW.far * WIDE + i) * 4;
    this.data.set(height < 0.3 ? [0, 0, 0, -1] : [seen(0), seen(1), seen(2), steepest], k);
  }
}
