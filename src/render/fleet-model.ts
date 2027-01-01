import type { CarId } from '../garage/catalog';

/** A mesh of the fleet, ready for the graphics card: place, normal, share of open sky and material for each vertex. */
export interface FleetShape {
  /** Eight numbers for each vertex: x, y, z, normal x, y, z, open sky from 0 to 1, material. */
  vertices: Float32Array;
  index: Uint16Array | Uint32Array;
}

export interface FleetModel {
  /** From the finest to the lightest. */
  body: FleetShape[];
  /** One wheel around its own middle, with its outer face to the right. */
  wheel: FleetShape[];
  wheelbase: number;
  /** Between the middles of the tires, front and rear. */
  track: [number, number];
  radius: number;
  /** Half the length, half the width and the height, in meters. */
  size: [number, number, number];
  mass: number;
}

export type ModelName = CarId | 'hatch' | 'sedan' | 'suv' | 'van' | 'pickup' | 'truck';

export interface FleetModels {
  /** Names of the materials, by their numbers. */
  kinds: string[];
  models: Record<ModelName, FleetModel>;
}

type Part = [offset: number, vertices: number, indices: number, wide: 0 | 1];

/** Unpacks what models/fleet.py made. */
export async function unpackFleet(file: Uint8Array): Promise<FleetModels> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(plain).arrayBuffer();
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as {
    kinds: string[];
    models: Record<ModelName, Omit<FleetModel, 'body' | 'wheel'> & { body: Part[]; wheel: Part[] }>;
  };
  const unpack = ([offset, count, indices, wide]: Part): FleetShape => {
    const columns = new Int16Array(buffer, start + offset, count * 8);
    const vertices = new Float32Array(count * 8);
    const scale = [1 / 4000, 1 / 4000, 1 / 4000, 1 / 127, 1 / 127, 1 / 127, 1 / 255, 1];
    for (let c = 0; c < 8; c++) for (let i = 0; i < count; i++) vertices[i * 8 + c] = columns[c * count + i]! * scale[c]!;
    const at = start + offset + count * 16;
    return { vertices, index: wide ? new Uint32Array(buffer, at, indices) : new Uint16Array(buffer, at, indices) };
  };
  const models = Object.fromEntries(Object.entries(header.models).map(([name, model]) => [name, { ...model, body: model.body.map(unpack), wheel: model.wheel.map(unpack) }]));
  return { kinds: header.kinds, models: models as Record<ModelName, FleetModel> };
}
