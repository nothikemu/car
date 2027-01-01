/** Shared by capture.mjs and play.mjs: serves the build in dist/, or in the folder that DIST names, and opens it in Chromium. */
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

// Playwright is not a project dependency, because only these two checks use it. Install it where Node can find it.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = process.env.DIST ? resolve(process.env.DIST) : resolve(import.meta.dirname, '../../dist');
export const out = resolve(import.meta.dirname, 'out');

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
};

/** Chromium draws WebGL in software without help. For WebGPU it needs a software Vulkan driver, here Mesa's. */
const WEBGPU = {
  channel: 'chromium',
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ignore-gpu-blocklist'],
  env: { ...process.env, VK_ICD_FILENAMES: '/opt/lavapipe/lvp_icd.json', CHROMIUM_WEBGL_RENDERER: 'lavapipe' },
};

/** Returns a page, the game's address, a list that collects errors, and a function that closes everything. */
export async function openGame({ backend = 'webgl', width, height }) {
  if (!existsSync(join(root, 'index.html'))) throw new Error('There is no build. Run "npm run build" first.');
  mkdirSync(out, { recursive: true });

  const server = createServer((request, response) => {
    const path = join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    const file = path.endsWith('/') ? `${path}index.html` : path;
    if (!file.startsWith(root) || !existsSync(file)) return response.writeHead(404).end();
    response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
    createReadStream(file).pipe(response);
  }).listen(0);

  const browser = await chromium.launch(backend === 'webgpu' ? WEBGPU : {});
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack ?? String(e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // The first one right away: whatever comes after may never finish.
    if (errors.length === 0) console.error(m.text().slice(0, 1500));
    errors.push(m.text());
  });

  return {
    page,
    url: `http://127.0.0.1:${server.address().port}/`,
    errors,
    close: async () => {
      await browser.close();
      server.close();
    },
  };
}
