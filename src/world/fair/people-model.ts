import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import { bytesOf } from '../../render/inline';

export const KINDS = ['a', 'b', 'c'] as const;
export type Kind = (typeof KINDS)[number];
export type Level = 'fine' | 'coarse';

/** Steps per meter in the file. Must match models/people.py. */
const STEPS = 16000;

interface Packed {
  kind: Kind;
  level: Level;
  vertices: number;
  triangles: number;
  shoulders: number;
  tall: number;
  position: number;
  normal: number;
  what: number;
  index: number;
}

/** One kind of person: a shape for close up and one for the crowd, and where the arms turn. */
export interface Body {
  fine: BufferGeometry;
  coarse: BufferGeometry;
  /** Right, up and back of the right shoulder, in meters. The left one is its mirror image. */
  shoulder: readonly [number, number, number];
  /** Height compared to the first kind. */
  tall: number;
}

/** Unpacks what models/people.py made. Each point says what it is: skin, top, legs, shoes or hair, times 4, plus 1 for the left arm and 2 for the right. */
export async function loadPeople(): Promise<Record<Kind, Body>> {
  const { default: address } = await import('../../../models/people.bin?inline');
  const plain = new Blob([bytesOf(address)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(plain).arrayBuffer();
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as { shoulder: [number, number, number]; people: Packed[] };
  const out = {} as Record<Kind, Body>;
  for (const one of header.people) {
    const { kind, level, vertices, triangles, shoulders, tall } = one;
    const geometry = new BufferGeometry();
    const steps = new Int16Array(buffer, start + one.position, vertices * 3);
    geometry.setAttribute('position', new BufferAttribute(Float32Array.from(steps, (v) => v / STEPS), 3));
    const leans = new Int8Array(buffer, start + one.normal, vertices * 3);
    geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(leans, (v) => v / 127), 3));
    geometry.setAttribute('what', new BufferAttribute(Float32Array.from(new Uint8Array(buffer, start + one.what, vertices)), 1));
    geometry.setIndex(new BufferAttribute(new Uint16Array(buffer, start + one.index, triangles * 3).slice(), 1));
    const [x, y, z] = header.shoulder;
    out[kind] = Object.assign(out[kind] ?? { shoulder: [x * shoulders, y * tall, z], tall }, { [level]: geometry }) as Body;
  }
  return out;
}
