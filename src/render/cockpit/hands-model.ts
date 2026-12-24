import type { Triple } from './model';

/** Part of a sleeve, as it hangs with the hand on the wheel, in the car's frame. */
export interface Cloth {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index: Uint16Array;
  open: Float32Array;
  /** How much each point follows the cuff, the forearm and the upper arm. */
  bones: Float32Array;
}

/** Written by models/cockpit/hands.py: one right-hand glove, its poses, and the jacket's right sleeve. */
export interface HandsModel {
  glove: {
    position: Float32Array;
    normal: Float32Array;
    uv: Float32Array;
    index: Uint16Array;
    /** Four joints and their shares for every point. */
    joint: Uint8Array;
    weight: Float32Array;
  };
  /** Where leather gives way to what it holds, and how open each point is, by pose. */
  fix: Record<'grip' | 'knob', Float32Array>;
  open: Record<PoseName, Float32Array>;
  /** The sleeve's cloth and the thread it is sewn with, and the arm inside it. */
  sleeve: Cloth;
  sewing: Cloth;
  arm: Record<'shoulder' | 'elbow' | 'wrist' | 'thumb' | 'pole', Triple>;
  /** Joints at rest. */
  rest: Triple[];
  poses: Record<PoseName, Pose>;
  gripAt: number;
  /** The hand's place on the rim: axes out from the wheel, along the rim, and toward the driver. */
  gripRoot: Root;
  /** Its place on the gear knob, in the lever's frame. */
  knobRoot: Root;
  rim: { radius: number; flat: number; samples: Triple[] };
  /** Meters across the glove's whole texture. */
  textureScale: number;
  /** Where the metal snap sits on the wrist strap, on the hand at rest. */
  snap: { place: Triple; facing: Triple };
}

export type PoseName = 'grip' | 'knob' | 'loose';
export type Quaternion4 = [number, number, number, number];

export interface Pose {
  /** How far each joint is turned from rest, and where it went. */
  turns: Quaternion4[];
  places: Triple[];
}

export interface Root {
  turn: Quaternion4;
  place: Triple;
}

export async function unpackHands(file: Uint8Array): Promise<HandsModel> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = await new Response(plain).arrayBuffer();
  const length = new DataView(data).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  const kinds = { float32: Float32Array, uint16: Uint16Array, uint8: Uint8Array } as const;
  const read = (name: string) => {
    const { type, at, count } = header.arrays[name] as { type: keyof typeof kinds; at: number; count: number };
    // A copy, since the arrays may not start on a multiple of their own size in the file.
    const size = kinds[type].BYTES_PER_ELEMENT;
    return new kinds[type](data.slice(4 + length + at, 4 + length + at + count * size));
  };
  const floats = (name: string) => read(name) as Float32Array;
  const cloth = (name: string): Cloth => ({
    position: floats(`${name}Position`),
    normal: floats(`${name}Normal`),
    uv: floats(`${name}Uv`),
    index: read(`${name}Index`) as Uint16Array,
    open: floats(`${name}Open`),
    bones: floats(`${name}Bones`),
  });
  const { rest, poses, gripAt, gripRoot, knobRoot, rim, textureScale, snap, arm } = header;
  return {
    glove: {
      position: floats('position'),
      normal: floats('normal'),
      uv: floats('uv'),
      index: read('index') as Uint16Array,
      joint: read('joint') as Uint8Array,
      weight: floats('weight'),
    },
    fix: { grip: floats('gripFix'), knob: floats('knobFix') },
    open: { grip: floats('gripOpen'), knob: floats('knobOpen'), loose: floats('looseOpen') },
    sleeve: cloth('sleeve'),
    sewing: cloth('sewing'),
    arm,
    rest,
    poses,
    gripAt,
    gripRoot,
    knobRoot,
    rim,
    textureScale,
    snap,
  };
}

/** Middle of the rim at an angle from the right, counterclockwise: round, but flattened at the bottom. */
export function rimCenter({ radius, flat }: { radius: number; flat: number }, angle: number): { x: number; y: number } {
  const s = Math.sin(angle);
  const r = s < -0.5 ? (radius ** -14 + (Math.abs(s) / flat) ** 14) ** (-1 / 14) : radius;
  return { x: Math.cos(angle) * r, y: s * r };
}
