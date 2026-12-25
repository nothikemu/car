/** The tree models that models/trees/make.mjs writes: a JSON header and plain arrays inside gzip. */
export interface TreeShape {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Layer of the texture, light from the sky, and how far the wind moves it: the last two from 0 to 1. */
  extra: Float32Array;
  index: Uint16Array;
}

export interface TreeModel {
  tall: number;
  /** Middle of the ball that holds the whole tree, and its radius: what its pictures show. */
  middle: number;
  half: number;
  /** For close by, and for a little farther away. */
  lods: [TreeShape, TreeShape];
}

export interface TreeModels {
  sides: number;
  /** Degrees above the horizon that the rows of pictures were taken from. */
  rises: number[];
  trees: Record<string, TreeModel>;
}

type Span = [offset: number, length: number];
interface Header {
  sides: number;
  rises: number[];
  trees: Record<string, { tall: number; middle: number; half: number; lods: Record<'position' | 'normal' | 'uv' | 'extra' | 'index', Span>[] }>;
}

export async function unpackTrees(file: Uint8Array): Promise<TreeModels> {
  const plain = new Blob([file as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = new Uint8Array(await new Response(plain).arrayBuffer());
  const start = 4 + new DataView(data.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(data.subarray(4, start))) as Header;
  const trees = Object.entries(header.trees).map(([name, { tall, middle, half, lods }]): [string, TreeModel] => [
    name,
    {
      tall, middle, half,
      lods: lods.map(({ position, normal, uv, extra, index }) => ({
        position: Float32Array.from(new Int16Array(data.buffer, start + position[0], position[1]), (v) => v / 1000),
        normal: Float32Array.from(new Int8Array(data.buffer, start + normal[0], normal[1]), (v) => v / 127),
        uv: Float32Array.from(new Int16Array(data.buffer, start + uv[0], uv[1]), (v) => v / 2048),
        extra: Float32Array.from(new Uint8Array(data.buffer, start + extra[0], extra[1]), (v, i) => (i % 4 === 0 ? v : v / 255)),
        index: new Uint16Array(data.buffer, start + index[0], index[1]).slice(),
      })) as [TreeShape, TreeShape],
    },
  ]);
  return { sides: header.sides, rises: header.rises, trees: Object.fromEntries(trees) };
}
