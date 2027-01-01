import type { CarId } from '../../garage/catalog';
import type { CockpitPart, Triple } from './model';

interface PackedPart {
  material: string;
  vertices: number;
  triangles: number;
  wide: boolean;
  low: Triple;
  reach: Triple;
  uvLow: [number, number];
  uvReach: [number, number];
  position: number;
  normal: number;
  uv: number;
  shade: number;
  index: number;
}

/** The steering wheels of every car but the first, whose own is part of the cabin. */
export type Wheels = Partial<Record<CarId, CockpitPart[]>>;

/** Unpacks what models/cockpit/wheels.py made. */
export async function unpackWheels(file: Uint8Array): Promise<Wheels> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(plain).arrayBuffer();
  const start = 4 + new DataView(buffer).getUint32(0, true);
  const { wheels } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, start - 4))) as { wheels: Record<string, PackedPart[]> };
  const unpack = ({ material, vertices: n, triangles, wide, low, reach, uvLow, uvReach, ...from }: PackedPart): CockpitPart => {
    const [places, normals, spots] = [new Uint16Array(buffer, start + from.position, n * 3), new Int16Array(buffer, start + from.normal, n * 3), new Uint16Array(buffer, start + from.uv, n * 2)];
    const open = new Uint8Array(buffer, start + from.shade, n);
    const [position, normal, uv, light] = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 2), new Uint8Array(n * 16).fill(128)];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        position[i * 3 + k] = low[k]! + (places[k * n + i]! / 65535) * reach[k]!;
        normal[i * 3 + k] = normals[k * n + i]! / 32767;
      }
      for (let k = 0; k < 2; k++) uv[i * 2 + k] = uvLow[k]! + (spots[k * n + i]! / 65535) * uvReach[k]!;
      // Things that turn carry nothing but their own shade, in the place of each kind of light. See model.ts.
      const shade = Math.round(Math.sqrt(open[i]! / 255) * 255);
      light.set([shade, shade, shade, open[i]!], i * 16);
      light[i * 16 + 7] = 0;
      light.set([shade, shade, shade, 0], i * 16 + 8);
      light[i * 16 + 15] = 0;
    }
    const corners = wide ? new Uint32Array(buffer, start + from.index, triangles * 3) : new Uint16Array(buffer, start + from.index, triangles * 3);
    return { material, zone: 'front', position, normal, uv, index: Uint32Array.from(corners), light };
  };
  return Object.fromEntries(Object.entries(wheels).map(([id, parts]) => [id, parts.map(unpack)]));
}
