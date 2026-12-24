/**
 * Plays the built game with real key presses and clicks, and checks that the car does what it is told.
 *
 *     npm run build
 *     node tests/visual/play.mjs
 *
 * Needs Playwright with Chromium, like capture.mjs. Without a graphics card a frame takes a good part of a second,
 * and the game never runs more than a tenth of a second per frame, so waits here are long.
 */
import assert from 'node:assert/strict';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(import.meta.dirname, '../../dist');
const out = resolve(import.meta.dirname, 'out');
mkdirSync(out, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((request, response) => {
  const path = join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  const file = path.endsWith('/') ? `${path}index.html` : path;
  if (!file.startsWith(root) || !existsSync(file)) return response.writeHead(404).end();
  response.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(response);
}).listen(0);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const problems = [];
page.on('pageerror', (e) => problems.push(String(e)));
page.on('console', (m) => m.type() === 'error' && !/GPU stall/.test(m.text()) && problems.push(m.text()));

const state = () => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.state)));
const heading = (s) => 2 * Math.atan2(s.orientation.y, s.orientation.w);
/** Waits until the car's state satisfies a condition, written as page code. */
const until = (condition) => page.waitForFunction(`(() => { const s = drivingSim.state; return ${condition}; })()`, null, { timeout: 90000 });
const step = (text) => console.log(`ok  ${text}`);

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole('button', { name: 'Start driving' }).waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'drive');
  step('loads, and the start button has the focus');

  await page.getByRole('button', { name: 'Start driving' }).click();
  assert.equal(await page.locator('#start').isVisible(), false);
  assert.match(await page.locator('#figures').innerText(), /fps[\s\S]*mph[\s\S]*Web(GPU|GL2)/);
  step('the sign goes away and the readout shows fps, speed and backend');

  await page.keyboard.down('KeyW');
  await until('s.speed > 8');
  const straight = await state();
  assert.ok(Math.abs(heading(straight)) < 1e-6);
  step('W drives off in a straight line');

  await page.keyboard.down('KeyA');
  await until('s.orientation.y > 0.05');
  await page.keyboard.up('KeyA');
  step('A turns left');

  await page.keyboard.down('KeyD');
  await until('s.orientation.y < 0');
  await page.keyboard.up('KeyD');
  step('D turns right');

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const coasting = (await state()).speed;
  await until(`s.speed < ${coasting - 0.05}`);
  await page.keyboard.up('KeyW');
  step('losing focus with W held lets the car coast');

  await page.keyboard.down('KeyS');
  await until('s.brake > 0.5');
  await until('s.speed === 0');
  await until('s.speed < -0.5');
  await page.keyboard.up('KeyS');
  step('S brakes to a stop, then reverses');

  await page.keyboard.press('KeyR');
  await until('s.speed === 0 && Math.abs(s.orientation.y) < 1e-9');
  step('R returns the car to its lane, stopped');

  await page.keyboard.press('Backquote');
  assert.equal(await page.locator('#readout').isVisible(), false);
  await page.keyboard.press('Backquote');
  assert.equal(await page.locator('#readout').isVisible(), true);
  step('the backquote key hides and shows the readout');

  await page.reload();
  await page.getByRole('button', { name: 'Run benchmark' }).click({ timeout: 60000 });
  await page.waitForFunction(() => /Benchmark \d+%/.test(document.querySelector('#progress').textContent));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run benchmark' }).waitFor();
  step('Esc stops the benchmark and brings the sign back');

  await page.getByRole('button', { name: 'Run benchmark' }).click();
  await page.locator('#result').waitFor({ state: 'visible', timeout: 90000 });
  const result = await page.locator('#result').innerText();
  assert.match(result, /60 fps[\s\S]*Average[\s\S]*Slowest 1%[\s\S]*Longest frame/);
  step(`the benchmark finishes and reports: ${result.split('\n').slice(0, 3).join(' ')}`);
  await page.screenshot({ path: join(out, 'play-result.png') });

  assert.deepEqual(problems, []);
  step('no errors along the way');
} catch (error) {
  await page.screenshot({ path: join(out, 'play-failed.png') }).catch(() => {});
  console.error(error, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
