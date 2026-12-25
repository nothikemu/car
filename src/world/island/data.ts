import type { Joint, RoadKind, RoadRecord } from './road';

/** Land heights at evenly spaced points. The middle of the map is the origin, x runs east and z south, in meters. */
export interface HeightMap {
  n: number;
  cell: number;
  heights: Float32Array;
}

/** One byte per spot of the map. */
export interface ByteMap {
  n: number;
  cell: number;
  /** The value that stands for 1. */
  full: number;
  bytes: Uint8Array;
}

export type Thing = 'townhouse' | 'shop' | 'villa' | 'farm' | 'warehouse' | 'hangar' | 'tower' | 'lighthouse' | 'turbine' | 'church' | 'observatory' | 'pier' | 'mast';

/** A building's ground plan: the middle of its front edge, the way that front looks, and its size. */
export interface Place {
  thing: Thing;
  x: number;
  z: number;
  y: number;
  heading: number;
  wide: number;
  deep: number;
  floors: number;
  seed: number;
}

export interface Rail {
  road: number;
  side: -1 | 1;
  from: number;
  to: number;
  stone: boolean;
}

/** Everything models/island worked out about the island. */
export interface IslandData {
  land: HeightMap;
  /** Trees, dry to green, and fields: crop in the lower three bits, the way of its rows in the upper five. */
  woods: ByteMap;
  lush: ByteMap;
  fields: ByteMap;
  roads: RoadRecord[];
  rails: Rail[];
  places: Place[];
}

interface Header {
  land: { n: number; cell: number; lowest: number; step: number };
  cover: { n: number; cell: number; levels: number };
  roads: { name: string; kind: RoadKind; closed: boolean; points: number; start: [number, number, number] | null; end: [number, number, number] | null }[];
  rails: [number, -1 | 1, number, number, 0 | 1][];
  places: Thing[];
  parts: Record<string, [offset: number, length: number]>;
}

/** Undoes the packing of a map: each value is stored as its difference from what its neighbors suggest. */
function unfold(bytes: Uint8Array, n: number, wide: boolean): Int32Array {
  const out = new Int32Array(n * n);
  const high = n * n;
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k++) {
      const folded = wide ? bytes[k]! | (bytes[high + k]! << 8) : bytes[k]!;
      const guess = (i ? out[k - 1]! : 0) + (j ? out[k - n]! : 0) - (i && j ? out[k - n - 1]! : 0);
      out[k] = ((folded >>> 1) ^ -(folded & 1)) + guess;
    }
  }
  return out;
}

export async function unpackIsland(file: Uint8Array): Promise<IslandData> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = new Uint8Array(await new Response(plain).arrayBuffer());
  const start = 4 + new DataView(data.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(data.subarray(4, start))) as Header;
  const part = (name: string) => {
    const [offset, length] = header.parts[name]!;
    return data.subarray(start + offset, start + offset + length);
  };
  const floats = (name: string) => {
    const bytes = part(name);
    return new Float32Array(data.buffer, bytes.byteOffset, bytes.length / 4);
  };

  const { n, cell, lowest, step } = header.land;
  const map = (name: string): ByteMap => ({ n: header.cover.n, cell: header.cover.cell, full: header.cover.levels, bytes: Uint8Array.from(unfold(part(name), header.cover.n, false)) });
  const joint = (j: [number, number, number] | null): Joint | null => (j ? { road: j[0], s: j[1], side: j[2] as Joint['side'] } : null);

  const [line, sides, bridge] = [floats('line'), floats('sides'), part('bridge')];
  let first = 0;
  const roads = header.roads.map(({ name, kind, closed, points, start: from, end: to }): RoadRecord => {
    const pick = (source: Float32Array, stride: number, at: number) => Float32Array.from({ length: points }, (_, k) => source[(first + k) * stride + at]!);
    const road: RoadRecord = {
      name, kind, closed, start: joint(from), end: joint(to),
      x: pick(line, 4, 0), z: pick(line, 4, 1), y: pick(line, 4, 2), bank: pick(line, 4, 3),
      half: pick(sides, 6, 0), flat: pick(sides, 6, 1),
      cut: [pick(sides, 6, 2), pick(sides, 6, 3)], fill: [pick(sides, 6, 4), pick(sides, 6, 5)],
      bridge: bridge.slice(first, first + points),
    };
    first += points;
    return road;
  });

  const plans = floats('places');
  return {
    land: { n, cell, heights: Float32Array.from(unfold(part('land'), n, true), (v) => v * step + lowest) },
    woods: map('woods'),
    lush: map('lush'),
    fields: { n, cell, full: 1, bytes: part('fields').slice() },
    roads,
    rails: header.rails.map(([road, side, from, to, stone]) => ({ road, side, from, to, stone: stone === 1 })),
    places: header.places.map((thing, i) => {
      const [x, z, y, heading, wide, deep, floors, seed] = plans.subarray(i * 8, i * 8 + 8) as unknown as [number, number, number, number, number, number, number, number];
      return { thing, x, z, y, heading, wide, deep, floors, seed };
    }),
  };
}

/** Value of a map between its points. */
export function readMap({ n, cell, full, bytes }: ByteMap, x: number, z: number): number {
  const [u, v] = [x / cell + n / 2, z / cell + n / 2];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return 0;
  const [a, b, k] = [u - i, v - j, j * n + i];
  return ((bytes[k]! * (1 - a) + bytes[k + 1]! * a) * (1 - b) + (bytes[k + n]! * (1 - a) + bytes[k + n + 1]! * a) * b) / full;
}
