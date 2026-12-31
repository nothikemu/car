import { clamp, smoothstep } from '../core/math';
import type { Land } from '../world/island/land';
import type { PlaceMoment } from './place-voice';

/** Side of the squares in which the island is remembered, in meters. */
const CELL = 64;
/** The sea is heard from so far away, in meters, and not much above it. */
const SHORE = 420;
/** So many houses in the squares around make a town. */
const TOWN = 14;
/** To each side the ground is looked at here, in meters, for walls of rock that throw sound back. */
const BESIDE = [9, 14];

/** What throws the car's own noise back at it, 0 to 1. */
export interface Echoes {
  street: number;
  woods: number;
  rock: number;
}

/** Knows for every place on the island what can be heard there. */
export class Surroundings {
  private readonly n: number;
  private readonly half: number;
  private readonly shore: Float32Array;
  private readonly houses: Float32Array;

  constructor(private readonly land: Land) {
    const { n, cell } = land.data.land;
    this.half = (n * cell) / 2;
    this.n = Math.round((2 * this.half) / CELL);
    this.shore = this.distances();
    this.houses = new Float32Array(this.n ** 2);
    for (const { x, z, floors } of land.data.places) {
      const [i, j] = [Math.floor((x + this.half) / CELL), Math.floor((z + this.half) / CELL)];
      if (i >= 0 && j >= 0 && i < this.n && j < this.n) this.houses[j * this.n + i]! += floors > 0 ? 1 : 0;
    }
  }

  /** Meters from the middle of each square to the nearest water. */
  private distances(): Float32Array {
    const { n, half, land } = this;
    const out = Float32Array.from({ length: n * n }, (_, k) => (land.stored(((k % n) + 0.5) * CELL - half, (Math.floor(k / n) + 0.5) * CELL - half) < 0 ? 0 : Infinity));
    const relax = (i: number, j: number, di: number, dj: number, long: number) => {
      const [a, b] = [i + di, j + dj];
      if (a < 0 || b < 0 || a >= n || b >= n) return;
      out[j * n + i] = Math.min(out[j * n + i]!, out[b * n + a]! + long * CELL);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < n * n; k++) {
        const at = pass ? n * n - 1 - k : k;
        const [i, j] = [at % n, Math.floor(at / n)];
        const d = pass ? 1 : -1;
        relax(i, j, d, 0, 1);
        relax(i, j, 0, d, 1);
        relax(i, j, d, d, 1.414);
        relax(i, j, -d, d, 1.414);
      }
    }
    return out;
  }

  /** A value between the squares. */
  private read(map: Float32Array, x: number, z: number): number {
    const [u, v] = [clamp((x + this.half) / CELL - 0.5, 0, this.n - 1.001), clamp((z + this.half) / CELL - 0.5, 0, this.n - 1.001)];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [u - i, v - j];
    const k = j * this.n + i;
    return (map[k]! * (1 - a) + map[k + 1]! * a) * (1 - b) + (map[k + this.n]! * (1 - a) + map[k + this.n + 1]! * a) * b;
  }

  /** What is around a car at a place, facing along `heading`. */
  at(x: number, y: number, z: number, heading: number, place: PlaceMoment, echoes: Echoes): void {
    const { land } = this;
    place.town = clamp((this.read(this.houses, x, z) * 9) / TOWN, 0, 1);
    place.sea = smoothstep(SHORE, 20, this.read(this.shore, x, z)) * (1 - clamp((y - 25) / 160, 0, 0.85));
    place.woods = clamp(land.woodsAt(x, z) * 1.3, 0, 1) * (1 - place.town);
    place.open = clamp(1 - place.woods - place.town - place.sea, 0, 1) * smoothstep(520, 300, y);

    let rise = 0;
    for (const side of [-1, 1]) {
      const [rx, rz] = [Math.cos(heading) * side, -Math.sin(heading) * side];
      rise += Math.max(...BESIDE.map((d) => land.height(x + rx * d, z + rz * d) - y), 0);
    }
    echoes.rock = smoothstep(2, 9, rise) * (1 - place.town);
    echoes.street = place.town;
    echoes.woods = place.woods;
  }
}
