import type { Vec3 } from '../../core/math';

/**
 * The cockpit's file: a JSON header and plain arrays inside gzip, written by models/bake. Numbers are stored as steps
 * from the one before, high bytes apart from low bytes.
 */
export interface CockpitModel {
  /** Where the driver's eyes are, in the car's frame. */
  eye: Vec3;
  objects: CockpitObject[];
  mirrors: Record<MirrorName, MirrorPane>;
  /** What the brightest value of each kind of stored light stands for. Stored values are square roots of a share. */
  brightest: { sky: number; bounce: number; glow: number };
  /** Average bounced light in view, and how it changes as the sun moves around the car. */
  bounce: { color: Triple; toward: Triple };
  /** Light at points in the air, for things that move. Four layers of RGBA bytes, laid out like `light` below. */
  grid: { min: Triple; step: Triple; size: Triple; layers: Uint8Array[] };
  /** The cabin all around `center`, for reflections. One picture per entry of `roughness`, stacked. */
  panorama: { width: number; height: number; roughness: number[]; center: Triple; pixels: Uint8Array };
}

export type MirrorName = 'mirror_center' | 'mirror_left' | 'mirror_right';

/** A flat piece of mirror in the car's frame. Its axes point right and up as the driver sees it, and out of its face. */
export interface MirrorPane {
  center: Triple;
  axes: [Triple, Triple, Triple];
  size: [number, number];
}

export interface CockpitObject {
  name: string;
  /** Where the object's own axes start and point, in the car's frame. */
  origin: Triple;
  axes: [Triple, Triple, Triple];
  /** Turns with the steering wheel. Its light bytes hold only the shade of its own parts. */
  moving: boolean;
  parts: CockpitPart[];
}

export interface CockpitPart {
  material: string;
  /** Rear parts are only ever seen in the mirrors, or by looking far to the side. */
  zone: 'front' | 'rear';
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  /**
   * Sixteen bytes per point:
   * light from outside (RGB) and openness nearby, the direction it comes from (XYZ) and glow of the dials,
   * bounced light (RGB) and glow of the screen, how that changes with the sun's direction (XYZ) and glow of the strips.
   */
  light: Uint8Array;
}

export type Triple = [number, number, number];

interface PackedPart {
  material: string;
  zone: 'front' | 'rear';
  vertices: number;
  triangles: number;
  min: Triple;
  span: Triple;
  uvMin: [number, number];
  uvSpan: [number, number];
  position: number;
  normal: number;
  uv: number;
  light: number;
  index: number;
}

export async function unpackCockpit(file: Uint8Array): Promise<CockpitModel> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = new Uint8Array(await new Response(plain).arrayBuffer());
  const headerLength = new DataView(data.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + headerLength)));
  const blob = data.subarray(4 + headerLength);

  const objects = (header.objects as (Omit<CockpitObject, 'parts'> & { parts: PackedPart[] })[]).map((object) => ({
    ...object,
    parts: object.parts.map((part) => unpackPart(blob, part)),
  }));
  const [x, y, z] = header.eye as Triple;
  const { grid, panorama } = header;
  const cells = grid.size[0] * grid.size[1] * grid.size[2];
  const pixels = panorama.width * panorama.height * panorama.roughness.length;
  return {
    eye: { x, y, z },
    objects,
    mirrors: header.mirrors,
    brightest: header.brightest,
    bounce: header.bounce,
    grid: { ...grid, layers: grid.layers.map((at: number) => readBytes(blob, at, cells, 4)) },
    panorama: { ...panorama, pixels: readBytes(blob, panorama.pixels, pixels, 4) },
  };
}

function unpackPart(blob: Uint8Array, part: PackedPart): CockpitPart {
  const { material, zone, vertices } = part;
  const position = readShorts(blob, part.position, vertices, 3, (value, k) => part.min[k]! + (value / 65535) * part.span[k]!);
  const normal = readShorts(blob, part.normal, vertices, 3, (value) => (value > 32767 ? value - 65536 : value) / 32767);
  const uv = readShorts(blob, part.uv, vertices, 2, (value, k) => part.uvMin[k]! + (value / 65535) * part.uvSpan[k]!);
  return { material, zone, position, normal, uv, index: readCorners(blob, part.index, part.triangles * 3), light: readBytes(blob, part.light, vertices, 16) };
}

function readShorts(blob: Uint8Array, at: number, count: number, columns: number, scale: (value: number, column: number) => number): Float32Array {
  const out = new Float32Array(count * columns);
  for (let k = 0; k < columns; k++) {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const step = (blob[at + i]! << 8) | blob[at + count + i]!;
      value = (value + ((step >>> 1) ^ -(step & 1))) & 0xffff;
      out[i * columns + k] = scale(value, k);
    }
    at += count * 2;
  }
  return out;
}

function readBytes(blob: Uint8Array, at: number, count: number, columns: number): Uint8Array {
  const out = new Uint8Array(count * columns);
  for (let k = 0; k < columns; k++) {
    let value = 0;
    for (let i = 0; i < count; i++) {
      value = (value + blob[at + i]!) & 0xff;
      out[i * columns + k] = value;
    }
    at += count;
  }
  return out;
}

function readCorners(blob: Uint8Array, at: number, count: number): Uint32Array {
  const out = new Uint32Array(count);
  let value = 0;
  for (let i = 0; i < count; i++) {
    let step = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = blob[at++]!;
      step |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    value += (step >>> 1) ^ -(step & 1);
    out[i] = value;
  }
  return out;
}
