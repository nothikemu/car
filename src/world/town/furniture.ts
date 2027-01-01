import { CylinderGeometry, IcosahedronGeometry, Matrix4, type BufferGeometry } from 'three/webgpu';
import { Kit, type Finish, type Triple } from '../fair/kit';
import type { Stuff } from '../breakables';

const STEEL: Finish = { color: [0.3, 0.31, 0.32] };
const DARK: Finish = { color: [0.03, 0.032, 0.035] };
const OAK: Finish = { color: [0.27, 0.16, 0.08] };
const PINE: Finish = { color: [0.42, 0.28, 0.15] };
const CREAM: Triple = [0.68, 0.64, 0.55];
const LEAF: Triple = [0.05, 0.13, 0.03];

/** What a piece of furniture looks like, how large and heavy it is, and how firmly it stands. */
export interface Piece {
  shape: () => BufferGeometry;
  size: readonly [number, number, number];
  mass: number;
  holds: number;
  stuff: Stuff;
}

const round = (kit: Kit, radius: number, high: number, y: number, finish: Finish, sides = 16, top = radius) => kit.put(new CylinderGeometry(top, radius, high, sides), new Matrix4().setPosition(0, y, 0), finish);

/** A folding chair with slats. One sits on it looking along -z. */
function chair(color: Triple): BufferGeometry {
  const kit = new Kit();
  const paint = { color };
  for (let k = 0; k < 4; k++) kit.box([0.4, 0.018, 0.085], [0, 0.45, -0.15 + k * 0.1], paint);
  for (const x of [-0.19, 0.19]) {
    kit.bar([x, 0, -0.2], [x, 0.44, 0.14], 0.011, DARK, 5).bar([x, 0, 0.21], [x, 0.44, -0.16], 0.011, DARK, 5);
    kit.bar([x, 0.44, 0.16], [x, 0.88, 0.25], 0.011, DARK, 5);
  }
  for (let k = 0; k < 3; k++) kit.box([0.4, 0.07, 0.014], [0, 0.63 + k * 0.1, 0.2 + k * 0.021], paint, 0, 0.2);
  return kit.build();
}

/** A round table with two cups on it. */
function table(): BufferGeometry {
  const kit = new Kit();
  round(kit, 0.36, 0.028, 0.735, { color: CREAM });
  round(kit, 0.025, 0.7, 0.37, DARK, 8);
  round(kit, 0.2, 0.025, 0.013, DARK, 12);
  for (const [x, z] of [[-0.15, 0.1], [0.17, -0.06]] as const) {
    kit.put(new CylinderGeometry(0.036, 0.026, 0.06, 10), new Matrix4().setPosition(x, 0.782, z), { color: [0.75, 0.75, 0.73] });
    kit.put(new CylinderGeometry(0.06, 0.05, 0.01, 12), new Matrix4().setPosition(x, 0.754, z), { color: [0.75, 0.75, 0.73] });
  }
  return kit.build();
}

/** A large umbrella with eight sides. */
function umbrella(color: Triple, other: Triple): BufferGeometry {
  const kit = new Kit();
  const [radius, eave, peak] = [1.55, 2.22, 2.78];
  kit.bar([0, 0, 0], [0, peak + 0.06, 0], 0.024, OAK, 7);
  round(kit, 0.25, 0.1, 0.05, DARK, 12);
  const at = (k: number, r: number, y: number): Triple => [Math.cos((k / 8) * 2 * Math.PI) * r, y, Math.sin((k / 8) * 2 * Math.PI) * r];
  for (let k = 0; k < 8; k++) {
    const finish = { color: k % 2 ? color : other, glow: 0.12 };
    kit.cloth([at(k + 1, radius, eave), at(k, radius, eave), at(k, 0.02, peak), at(k + 1, 0.02, peak)], finish, [0.05, 0.05, 0, 0], 2);
    kit.cloth([at(k + 1, radius, eave - 0.16), at(k, radius, eave - 0.16), at(k, radius, eave), at(k + 1, radius, eave)], finish, [0.22, 0.22, 0.05, 0.05], 1);
    kit.bar(at(k, 0.05, eave + 0.3), at(k, radius, eave + 0.01), 0.008, OAK, 3);
  }
  return kit.build();
}

/** A market stall with a striped roof, and crates of fruit that lean toward the customers, who stand at -z. */
function stall(stripe: Triple, goods: readonly Triple[]): BufferGeometry {
  const kit = new Kit();
  const [w, d] = [1.35, 1.1];
  for (const x of [-w, w]) for (const z of [-d, d]) kit.bar([x, 0, z], [x, z < 0 ? 2.15 : 2.55, z], 0.026, STEEL, 6);
  for (let k = 0; k < 9; k++) {
    const [a, b] = [-1.5 + (k * 3) / 9, -1.5 + ((k + 1) * 3) / 9];
    const finish = { color: k % 2 ? CREAM : stripe, glow: 0.16 };
    kit.cloth([[b, 2.1, -d - 0.35], [a, 2.1, -d - 0.35], [a, 2.62, d + 0.1], [b, 2.62, d + 0.1]], finish, [0.03, 0.03, 0, 0], 2);
    kit.cloth([[b, 1.86, -d - 0.35], [a, 1.86, -d - 0.35], [a, 2.1, -d - 0.35], [b, 2.1, -d - 0.35]], finish, [0.3, 0.3, 0.03, 0.03], 1);
  }
  // A table under a cloth, and on it crates in two rows.
  kit.box([2.6, 0.72, 0.95], [0, 0.37, -0.45], { color: stripe });
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 5; k++) {
      const [x, y, z] = [-1.04 + k * 0.52, 0.86 + row * 0.17, -0.7 + row * 0.44];
      kit.box([0.48, 0.14, 0.38], [x, y, z], PINE, 0, 0.3);
      const color = goods[(k + row * 2) % goods.length]!;
      for (let n = 0; n < 8; n++) {
        const [u, v] = [(n % 4) * 0.108 - 0.162, Math.floor(n / 4) * 0.15 - 0.075];
        kit.put(new IcosahedronGeometry(0.066, 0), new Matrix4().makeRotationY(n * 1.3).setPosition(x + u, y + 0.1 - v * 0.3, z + v), { color: [color[0] * (0.8 + ((n * 7) % 5) * 0.08), color[1] * (0.8 + ((n * 3) % 5) * 0.08), color[2]] });
      }
    }
  }
  kit.box([0.5, 0.05, 0.12], [0, 2.2, 0.1], { color: [1, 0.74, 0.44], glow: 12 });
  return kit.build();
}

function crate(goods: Triple): BufferGeometry {
  const kit = new Kit();
  kit.box([0.52, 0.03, 0.38], [0, 0.02, 0], PINE);
  for (const z of [-0.185, 0.185]) for (const y of [0.08, 0.2]) kit.box([0.52, 0.085, 0.014], [0, y, z], PINE);
  for (const x of [-0.255, 0.255]) for (const y of [0.08, 0.2]) kit.box([0.014, 0.085, 0.38], [x, y, 0], PINE);
  for (let n = 0; n < 12; n++) kit.put(new IcosahedronGeometry(0.064, 0), new Matrix4().makeRotationY(n).setPosition((n % 4) * 0.12 - 0.18, 0.23, Math.floor(n / 4) * 0.12 - 0.12), { color: goods });
  return kit.build();
}

/** A bench. One looks along -z from it. */
function bench(): BufferGeometry {
  const kit = new Kit();
  for (let k = 0; k < 4; k++) kit.box([1.75, 0.035, 0.095], [0, 0.45, -0.17 + k * 0.112], OAK);
  for (let k = 0; k < 3; k++) kit.box([1.75, 0.095, 0.03], [0, 0.6 + k * 0.118, 0.215 + k * 0.03], OAK, 0, 0.25);
  for (const x of [-0.72, 0.72]) kit.box([0.055, 0.44, 0.44], [x, 0.22, 0], DARK).bar([x, 0.44, 0.2], [x, 0.9, 0.3], 0.026, DARK, 6);
  return kit.build();
}

function bin(): BufferGeometry {
  const kit = new Kit();
  round(kit, 0.2, 0.78, 0.45, { color: [0.03, 0.12, 0.1] }, 14, 0.235);
  round(kit, 0.245, 0.05, 0.865, STEEL, 14);
  round(kit, 0.045, 0.1, 0.05, DARK, 8);
  return kit.build();
}

/** A tub with a clipped shrub. */
function tub(): BufferGeometry {
  const kit = new Kit();
  round(kit, 0.42, 0.56, 0.28, { color: [0.34, 0.15, 0.09] }, 18, 0.54);
  round(kit, 0.56, 0.06, 0.55, { color: [0.3, 0.13, 0.08] }, 18, 0.57);
  for (const [x, y, z, r] of [[0, 1.02, 0, 0.5], [0.24, 0.84, 0.16, 0.34], [-0.22, 0.86, -0.16, 0.36], [0.06, 1.34, -0.04, 0.33], [-0.18, 0.9, 0.24, 0.3]] as const) {
    kit.put(new IcosahedronGeometry(r, 1), new Matrix4().makeRotationY(x * 9).setPosition(x, y, z), { color: [LEAF[0] * (1 + x), LEAF[1] * (1 + z), LEAF[2]] });
  }
  return kit.build();
}

/** A board that says what there is today. Nobody can read it from a car. */
function board(): BufferGeometry {
  const kit = new Kit();
  for (const side of [-1, 1]) {
    kit.box([0.6, 0.98, 0.022], [0, 0.49, side * 0.14], OAK, 0, side * 0.24).box([0.5, 0.78, 0.01], [0, 0.52, side * 0.147], { color: [0.018, 0.024, 0.02] }, 0, side * 0.24);
    for (let k = 0; k < 5; k++) kit.box([0.36 - ((k * 3) % 4) * 0.05, 0.03, 0.006], [0, 0.76 - k * 0.115, side * (0.1 + k * 0.028)], { color: [0.5, 0.5, 0.46] }, 0, side * 0.24);
  }
  return kit.build();
}

const ORANGE: Triple = [0.72, 0.26, 0.02];
const APPLE: Triple = [0.42, 0.04, 0.03];
const LIME: Triple = [0.22, 0.38, 0.04];
const LEMON: Triple = [0.74, 0.56, 0.06];
const PLUM: Triple = [0.1, 0.02, 0.09];
const CORAL: Triple = [0.56, 0.1, 0.07];
const TEAL: Triple = [0.03, 0.22, 0.23];

export const PIECES = {
  tealChair: { shape: () => chair(TEAL), size: [0.44, 0.88, 0.5], mass: 5, holds: 0, stuff: 'wood' },
  oakChair: { shape: () => chair([0.33, 0.2, 0.1]), size: [0.44, 0.88, 0.5], mass: 5, holds: 0, stuff: 'wood' },
  table: { shape: table, size: [0.72, 0.78, 0.72], mass: 14, holds: 0, stuff: 'steel' },
  creamUmbrella: { shape: () => umbrella(CREAM, [0.6, 0.55, 0.46]), size: [1.5, 2.8, 1.5], mass: 24, holds: 0, stuff: 'cloth' },
  coralUmbrella: { shape: () => umbrella(CORAL, CREAM), size: [1.5, 2.8, 1.5], mass: 24, holds: 0, stuff: 'cloth' },
  fruitStall: { shape: () => stall([0.05, 0.25, 0.1], [ORANGE, APPLE, LIME, LEMON, PLUM]), size: [2.7, 2.5, 2.2], mass: 150, holds: 0, stuff: 'wood' },
  flowerStall: { shape: () => stall(CORAL, [[0.7, 0.2, 0.3], LEMON, [0.5, 0.1, 0.45], [0.7, 0.68, 0.6], APPLE]), size: [2.7, 2.5, 2.2], mass: 150, holds: 0, stuff: 'wood' },
  fishStall: { shape: () => stall([0.04, 0.13, 0.33], [[0.4, 0.42, 0.44], [0.55, 0.3, 0.24], [0.3, 0.33, 0.37]]), size: [2.7, 2.5, 2.2], mass: 150, holds: 0, stuff: 'wood' },
  oranges: { shape: () => crate(ORANGE), size: [0.53, 0.28, 0.4], mass: 11, holds: 0, stuff: 'wood' },
  lemons: { shape: () => crate(LEMON), size: [0.53, 0.28, 0.4], mass: 11, holds: 0, stuff: 'wood' },
  bench: { shape: bench, size: [1.78, 0.9, 0.6], mass: 70, holds: 5, stuff: 'wood' },
  bin: { shape: bin, size: [0.48, 0.9, 0.48], mass: 24, holds: 1, stuff: 'steel' },
  tub: { shape: tub, size: [1.05, 1.5, 1.05], mass: 230, holds: 0, stuff: 'wood' },
  board: { shape: board, size: [0.6, 0.98, 0.4], mass: 9, holds: 0, stuff: 'wood' },
} as const satisfies Record<string, Piece>;
export type PieceName = keyof typeof PIECES;
