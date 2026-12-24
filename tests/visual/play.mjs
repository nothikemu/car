/**
 * Plays the built game with real key presses and clicks, and checks that it does what it is told.
 *
 *     npm run build
 *     node tests/visual/play.mjs [drive|benchmark]
 *
 * Without a graphics card a frame takes a good part of a second, and the game never runs more than a tenth of a second
 * per frame, so each part needs up to a minute.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

const step = (text) => console.log(`ok  ${text}`);

async function drive(page, url) {
  const state = () => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.state)));
  /** Waits until the car's state satisfies a condition, written as page code. */
  const until = (condition) =>
    page.waitForFunction(`(() => { const s = drivingSim.state; return ${condition}; })()`, null, { timeout: 60000 });

  await page.goto(url);
  await page.locator('#drive:not([disabled])').waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'drive');
  assert.match(await page.locator('#start h1').innerText(), /8\.5 mi/);
  step('loads, and the start button has the focus');

  await page.keyboard.press('Space');
  await page.locator('#start').waitFor({ state: 'hidden', timeout: 5000 });
  assert.match(await page.locator('#figures').innerText(), /fps[\s\S]*mph[\s\S]*Web(GPU|GL2)/);
  step('Space presses the button, and the readout shows fps, speed and backend');

  await page.keyboard.down('KeyW');
  await until('s.speed > 8');
  assert.ok(Math.abs((await state()).orientation.y) < 1e-6);
  step('W drives off in a straight line');

  await page.keyboard.down('KeyA');
  await until('s.orientation.y > 0.05');
  await page.keyboard.up('KeyA');
  await page.keyboard.down('ArrowRight');
  await until('s.orientation.y < 0');
  await page.keyboard.up('ArrowRight');
  step('A turns left, the right arrow turns right');

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await until(`s.speed < ${(await state()).speed - 0.05}`);
  await page.keyboard.up('KeyW');
  step('losing focus with W held lets the car coast');

  await page.keyboard.down('KeyS');
  await until('s.brake > 0.5');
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
}

async function benchmark(page, url) {
  await page.goto(url);
  await page.locator('#measure:not([disabled])').click({ timeout: 60000 });
  await page.waitForFunction(() => /Benchmark \d+%/.test(document.querySelector('#progress').textContent));
  await page.keyboard.press('Escape');
  await page.locator('#start').waitFor({ state: 'visible' });
  step('Esc stops the benchmark and brings the sign back');

  await page.locator('#measure').click();
  await page.locator('#result').waitFor({ state: 'visible', timeout: 90000 });
  const result = await page.locator('#result').innerText();
  assert.match(result, /60 fps[\s\S]*Average[\s\S]*Slowest 1%[\s\S]*Longest frame/);
  step(`the benchmark finishes and reports: ${result.split('\n').slice(0, 3).join(' ')}`);

  await page.keyboard.press('KeyW');
  await page.locator('#result').waitFor({ state: 'hidden' });
  step('a driving key puts the sign away');
}

const parts = { drive, benchmark };
for (const name of process.argv[2] ? [process.argv[2]] : Object.keys(parts)) {
  const { page, url, errors, close } = await openGame({ width: 480, height: 270 });
  try {
    await parts[name](page, url);
    assert.deepEqual(errors, []);
    step(`${name}: no errors along the way`);
  } catch (error) {
    await page.screenshot({ path: join(out, `play-${name}-failed.png`) }).catch(() => {});
    console.error(error, errors);
    process.exitCode = 1;
  } finally {
    await close();
  }
}
