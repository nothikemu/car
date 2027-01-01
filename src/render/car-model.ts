import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import type { CarId } from '../garage/catalog';
import type { CockpitPart } from './cockpit/model';
import { unpackWheels, type Wheels } from './cockpit/wheels-model';

type Triple = [number, number, number];

/** One material of one piece of a car. */
export interface CarPart {
  /** `hood`, `body` and `tail`, or a wheel that spins (`wheel_FL`), or what only steers with it (`hub_FL`). */
  node: string;
  material: string;
  /** Where the piece has its own middle, in the car's frame. */
  at: Triple;
  geometry: BufferGeometry;
}

export type CarModel = readonly CarPart[];

/** Everything there is to see of a car: its outside, and its steering wheel unless it has the one that came with the cabin. */
export interface CarKit {
  outside: CarModel;
  wheel: readonly CockpitPart[] | null;
}

interface PackedPart {
  node: string;
  material: string;
  at: Triple;
  vertices: number;
  triangles: number;
  wide: boolean;
  low: Triple;
  reach: Triple;
  position: number;
  normal: number;
  sky: number;
  index: number;
}

/** Unpacks what models/cars.py made. */
export async function unpackCar(file: Uint8Array): Promise<CarPart[]> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(plain).arrayBuffer();
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const { parts } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as { parts: PackedPart[] };
  return parts.map(({ node, material, at, vertices, triangles, wide, low, reach, ...from }) => {
    const [places, normals] = [new Uint16Array(buffer, start + from.position, vertices * 3), new Int16Array(buffer, start + from.normal, vertices * 3)];
    const [position, normal, sky] = [new Float32Array(vertices * 3), new Float32Array(vertices * 3), new Float32Array(vertices)];
    const open = new Uint8Array(buffer, start + from.sky, vertices);
    for (let i = 0; i < vertices; i++) {
      for (let k = 0; k < 3; k++) {
        position[i * 3 + k] = low[k]! + (places[k * vertices + i]! / 65535) * reach[k]!;
        normal[i * 3 + k] = normals[k * vertices + i]! / 32767;
      }
      sky[i] = open[i]! / 255;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('normal', new BufferAttribute(normal, 3));
    geometry.setAttribute('sky', new BufferAttribute(sky, 1));
    const index = wide ? new Uint32Array(buffer, start + from.index, triangles * 3) : new Uint16Array(buffer, start + from.index, triangles * 3);
    geometry.setIndex(new BufferAttribute(index, 1));
    if (material === 'plate') geometry.setAttribute('uv', new BufferAttribute(acrossPlate(position, node === 'hood'), 2));
    return { node, material, at, geometry };
  });
}

/** Lays a picture over a number plate, the right way round for whoever stands before it. */
function acrossPlate(position: Float32Array, front: boolean): Float32Array {
  let [left, right, low, high] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) {
    [left, right] = [Math.min(left, position[i]!), Math.max(right, position[i]!)];
    [low, high] = [Math.min(low, position[i + 1]!), Math.max(high, position[i + 1]!)];
  }
  const uv = new Float32Array((position.length / 3) * 2);
  for (let i = 0; i < uv.length / 2; i++) {
    const u = (position[i * 3]! - left) / Math.max(right - left, 1e-6);
    uv[i * 2] = front ? 1 - u : u;
    uv[i * 2 + 1] = (position[i * 3 + 1]! - low) / Math.max(high - low, 1e-6);
  }
  return uv;
}

const FILES: Record<CarId, () => Promise<{ default: string }>> = {
  coupe: () => import('../../models/coupe.car?inline'),
  finch: () => import('../../models/finch.car?inline'),
  kite: () => import('../../models/kite.car?inline'),
  condor: () => import('../../models/condor.car?inline'),
  gheppio: () => import('../../models/gheppio.car?inline'),
  osprey: () => import('../../models/osprey.car?inline'),
};
const known = new Map<CarId, Promise<CarKit>>();
let wheels: Promise<Wheels> | null = null;

const decode = (address: string) => Uint8Array.from(atob(address.slice(address.indexOf(',') + 1)), (character) => character.charCodeAt(0));

async function fetchCar(id: CarId): Promise<CarKit> {
  if (id !== 'coupe') wheels ??= import('../../models/wheels.bin?inline').then(({ default: address }) => unpackWheels(decode(address)));
  const [outside, all] = await Promise.all([FILES[id]().then(({ default: address }) => unpackCar(decode(address))), wheels]);
  return { outside, wheel: all?.[id] ?? null };
}

/** Fetches a car the first time someone wants to see it. */
export function loadCar(id: CarId): Promise<CarKit> {
  let model = known.get(id);
  if (!model) {
    model = fetchCar(id);
    // A failed download must not stand in the way of the next try.
    model.catch(() => {
      known.delete(id);
      wheels = null;
    });
    known.set(id, model);
  }
  return model;
}
