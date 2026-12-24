/**
 * Takes pictures of the built game at fixed spots, on either graphics backend, without a graphics card.
 *
 *     npm run build
 *     node tests/visual/capture.mjs [webgl|webgpu] [shot ...]
 *
 * SIZE=1280x720 changes the size, TAG=-b names a second set.
 *
 * Pictures land in tests/visual/out. Needs Playwright with Chromium; it is not a project dependency because only this
 * check uses it. Software rendering takes a second or more per picture, so this says nothing about frame rate.
 */
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');

const root = resolve(import.meta.dirname, '../../dist');
const out = resolve(import.meta.dirname, 'out');
const [backend = 'webgl', ...wanted] = process.argv.slice(2);
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);

/** Where to put the car (distance, lane, m/s), what to run before the picture, and for how long. */
const SHOTS = {
  start: [0, 2, 0, null, 0],
  straight: [1500, 2, 58, 'auto', 1],
  braking: [2400, 1, 60, { throttle: 0, brake: 1, steer: 0 }, 0.8],
  bend: [3700, 1, 50, 'auto', 4],
  turning: [1000, 1, 12, { throttle: 0.2, brake: 0, steer: 0.7 }, 1.2],
  backroad: [7000, 0, 55, 'auto', 2],
  far: [11000, 3, 55, 'auto', 2],
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.glb': 'model/gltf-binary' };
const server = createServer((request, response) => {
  const path = join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  const file = path.endsWith('/') ? `${path}index.html` : path;
  if (!file.startsWith(root) || !existsSync(file)) return response.writeHead(404).end();
  response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(response);
}).listen(0);

const lavapipe = { VK_ICD_FILENAMES: '/opt/lavapipe/lvp_icd.json', CHROMIUM_WEBGL_RENDERER: 'lavapipe' };
const launch =
  backend === 'webgpu'
    ? {
        channel: 'chromium',
        args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist'],
        env: { ...process.env, ...lavapipe },
      }
    : {};

mkdirSync(out, { recursive: true });
const browser = await chromium.launch(launch);
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type()) || /GPU stall|404/.test(m.text())) return;
    failed ||= m.type() === 'error';
    console.log(`  [${m.type()}] ${m.text().slice(0, 600)}`);
  });
  page.on('pageerror', (e) => {
    failed = true;
    console.log(`  [page error] ${e.stack?.slice(0, 600)}`);
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?hold${backend === 'webgl' ? '&webgl' : ''}`);
  await page.waitForFunction('window.drivingSim', null, { timeout: 60000 });
  console.log(`backend: ${await page.evaluate('drivingSim.backend')}`);
  // For comparing looks, for example SETUP='drivingSim.renderer.toneMappingExposure = 0.5'.
  if (process.env.SETUP) await page.evaluate(process.env.SETUP);

  for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
    const [s, lane, speed, inputs, seconds] = SHOTS[name];
    const started = Date.now();
    const shot = await page.evaluate(
      async ([s, lane, speed, inputs, seconds]) => {
        drivingSim.place(s, lane, speed);
        if (seconds) drivingSim.run(seconds, inputs);
        const { width, height, rows, drawCalls, triangles } = await drivingSim.snapshot();
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const context = canvas.getContext('2d');
        const image = context.createImageData(width, height);
        rows.forEach((row, y) => image.data.set(row, y * width * 4));
        for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
        context.putImageData(image, 0, 0);
        return { url: canvas.toDataURL('image/png'), drawCalls, triangles };
      },
      [s, lane, speed, inputs, seconds],
    );
    const file = join(out, `${backend}-${name}${process.env.TAG ?? ''}.png`);
    writeFileSync(file, Buffer.from(shot.url.split(',')[1], 'base64'));
    console.log(`${name}: ${shot.drawCalls} draw calls, ${shot.triangles} triangles, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
