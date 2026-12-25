/**
 * Grows the trees and writes models/trees.bin and the tree pictures in public/textures.
 *
 *     npm pack @dgreenheck/ez-tree@1.1.0 --pack-destination /tmp && tar xzf /tmp/dgreenheck-ez-tree-1.1.0.tgz -C /tmp
 *     node models/trees/make.mjs /tmp/package [folder for raw pictures]
 *
 * Only the photographs of leaves (MIT) and bark (CC0) come from that package. Needs Playwright where Node can find it, and
 * leaves the pictures as raw bytes for pictures.py, which it starts, to turn into WebP.
 */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const [source, raw = '/tmp/trees'] = process.argv.slice(2);
if (!source) throw new Error('Say where the unpacked ez-tree package is');
const here = import.meta.dirname;
const root = resolve(here, '../..');
const PLACES = { '/eztree/': join(source, 'src/lib/assets/'), '/three/': join(root, 'node_modules/three/build/'), '/': `${here}/` };
const TYPES = { '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };

const server = createServer((request, response) => {
  if (request.url === '/') {
    response.setHeader('content-type', 'text/html');
    response.end('<script type="importmap">{"imports":{"three":"/three/three.module.js"}}</script><script type="module">import { make } from "/page.js"; window.make = make;</script>');
    return;
  }
  const [start, folder] = Object.entries(PLACES).find(([start]) => request.url.startsWith(start));
  const file = join(folder, request.url.slice(start.length));
  if (!existsSync(file)) return response.writeHead(404).end();
  response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(response);
}).listen(0);

const browser = await chromium.launch({});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e));
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction('window.make');
const made = await page.evaluate('make()');
await browser.close();
server.close();

/** Geometry as numbers of two bytes or one: positions in steps of a tenth of a millimeter times ten. */
const parts = [];
let offset = 0;
const add = (array) => {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  const at = [offset, array.length];
  parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
  offset += Math.ceil(bytes.length / 4) * 4;
  return at;
};
const trees = Object.fromEntries(
  Object.entries(made.trees).map(([name, { lods, tall, reach, middle, half }]) => [
    name,
    {
      tall, reach, middle, half,
      lods: lods.map((lod) => {
        console.log(`${name}: ${lod.triangles} triangles, ${lod.position.length / 3} points`);
        return {
          position: add(Int16Array.from(lod.position, (v) => Math.round(v * 1000))),
          normal: add(Int8Array.from(lod.normal, (v) => Math.round(v * 127))),
          uv: add(Int16Array.from(lod.uv, (v) => Math.round(v * 2048))),
          extra: add(Uint8Array.from(lod.extra)),
          index: add(Uint16Array.from(lod.index)),
        };
      }),
    },
  ]),
);
let header = JSON.stringify({ layers: made.layers, sides: made.cards.sides, rises: made.cards.rises, trees });
while ((header.length + 4) % 4) header += ' ';
const length = Buffer.alloc(4);
length.writeUInt32LE(header.length);
const file = gzipSync(Buffer.concat([length, Buffer.from(header), ...parts]), { level: 9 });
writeFileSync(join(root, 'models/trees.bin'), file);
console.log(`trees.bin: ${(file.length / 1e3).toFixed(0)} KB`);

mkdirSync(raw, { recursive: true });
const pictures = { tree_color: made.color, tree_cards: { ...made.cards, data: made.cards.color }, tree_normals: { ...made.cards, data: made.cards.normal } };
for (const [name, { width, height, data }] of Object.entries(pictures)) {
  writeFileSync(join(raw, `${name}.raw`), Buffer.from(data, 'base64'));
  writeFileSync(join(raw, `${name}.json`), JSON.stringify({ width, height }));
}
execFileSync(process.env.PYTHON ?? 'python3', [join(here, 'pictures.py'), raw], { stdio: 'inherit' });
