import type { Person } from '../fair/site';
import type { Prop, Thing } from '../breakables';
import { CURB, type Land } from '../island/land';
import { PIECES, type PieceName } from './furniture';

/** A piece of furniture with its place in town. */
export interface Placed extends Thing {
  name: PieceName;
}

/** Somebody at a table. Without a chair they stand. */
class Guest implements Person {
  readonly rank: number;

  constructor(
    readonly x: number,
    readonly y: number,
    readonly z: number,
    readonly heading: number,
    private readonly chair: Placed,
    random: () => number,
  ) {
    this.rank = random() * 1.1;
  }

  get mood(): Person['mood'] {
    return (this.chair as Partial<Prop>).body ? 'idle' : 'sit';
  }
}

/** Along the coast road, in meters from its start: a market where every drive begins, and a cafe behind it. */
const MARKET = { from: 668, stalls: 7, apart: 7.6, near: 17, far: 27.4 };
const CAFE = { from: 572, rows: 3, columns: 6, apart: 5, near: 15.5 };
const BENCHES = { from: 88, to: 740, apart: 26, from_water: 2.3 };

/** What stands on the square along the harbor, and who is there. */
export function quay(land: Land): { things: Placed[]; people: Person[] } {
  const ring = land.road('Ring Road');
  const [things, people]: [Placed[], Person[]] = [[], []];
  let state = 4711;
  const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
  /** A spot on the square: along the road, and this far from its middle toward the water. */
  const at = (s: number, out: number) => {
    const { x, y, z, heading } = ring.offsetAt(s, -out);
    return { x, y: y + CURB, z, heading };
  };
  const put = (name: PieceName, s: number, out: number, turned = 0): Placed => {
    const { x, y, z, heading } = at(s, out);
    const { size, mass, holds, stuff } = PIECES[name];
    const placed: Placed = { name, x, y, z, heading: heading + turned, size, mass, holds, stuff };
    things.push(placed);
    return placed;
  };
  const stand = (s: number, out: number, turned: number, mood: Person['mood'] = 'idle') => {
    const { x, y, z, heading } = at(s, out);
    people.push({ x, y, z, heading: heading + turned, mood, rank: random() });
  };

  // Two rows of stalls with an alley between them. The road runs along -z at heading zero, so the water is to the left.
  const kinds: PieceName[] = ['fruitStall', 'flowerStall', 'fishStall', 'fruitStall', 'flowerStall', 'fruitStall', 'fishStall'];
  for (let k = 0; k < MARKET.stalls; k++) {
    for (const [row, out, turned] of [[0, MARKET.near, Math.PI / 2], [1, MARKET.far, -Math.PI / 2]] as const) {
      const s = MARKET.from + (k + row * 0.4) * MARKET.apart;
      put(kinds[(k * 2 + row * 3) % kinds.length]!, s, out, turned);
      const back = row ? 1 : -1;
      // Whoever sells stands behind it, and some crates wait beside it.
      stand(s + 0.3, out + back * 1.7, turned);
      if (random() < 0.7) put(random() < 0.5 ? 'oranges' : 'lemons', s + 2.1, out + back * (0.5 - random()), turned + random() * 0.4);
      if (random() < 0.5) put('oranges', s + 2.15, out - back * 0.7, turned - random() * 0.5);
      // Customers look at what there is.
      for (let n = Math.floor(random() * 3.2); n > 0; n--) stand(s - 1 + random() * 2, out - back * (1.9 + random() * 0.5), turned + Math.PI + (random() - 0.5) * 0.7);
    }
  }
  put('board', MARKET.from - 4.5, 21, 0.3);

  for (let i = 0; i < CAFE.columns; i++) {
    for (let j = 0; j < CAFE.rows; j++) {
      const [s, out] = [CAFE.from + i * CAFE.apart + (random() - 0.5) * 0.5, CAFE.near + j * CAFE.apart + (random() - 0.5) * 0.5];
      put('table', s, out, random() * 3);
      put((i + j) % 2 ? 'creamUmbrella' : 'coralUmbrella', s, out, random());
      const turned = random() * 2;
      const seats = 3 + Math.floor(random() * 2);
      for (let k = 0; k < seats; k++) {
        const angle = turned + (k * 2 * Math.PI) / seats;
        // A chair looks at its table.
        const chair = put((i + j) % 3 ? 'tealChair' : 'oakChair', s + Math.cos(angle) * 0.86, out + Math.sin(angle) * 0.86, Math.atan2(-Math.sin(angle), -Math.cos(angle)) + (random() - 0.5) * 0.25);
        if (random() < 0.56) people.push(new Guest(chair.x, chair.y, chair.z, chair.heading, chair, random));
      }
    }
  }
  for (const s of [CAFE.from - 4, CAFE.from + CAFE.columns * CAFE.apart - 1]) for (const out of [CAFE.near - 1, CAFE.near + 5, CAFE.near + 11]) put('tub', s, out, random() * 6);
  put('board', CAFE.from + 4, CAFE.near - 3.4, Math.PI / 2 + 0.2);
  stand(CAFE.from + 8, CAFE.near + 2.5, 1);

  // Benches look out over the harbor.
  for (let s = BENCHES.from, k = 0; s < BENCHES.to; s += BENCHES.apart, k++) {
    const wide = ring.record.square![Math.round(s / 4)]!;
    const bench = put('bench', s, wide - BENCHES.from_water, Math.PI / 2);
    if (k % 2) put('bin', s + 1.7, wide - BENCHES.from_water, 0);
    if (random() < 0.45) {
      const spot = at(s + 0.45, wide - BENCHES.from_water);
      people.push(new Guest(spot.x, spot.y, spot.z, bench.heading, bench, random));
    }
  }
  return { things, people };
}
