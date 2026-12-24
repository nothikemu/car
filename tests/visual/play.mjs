/**
 * Plays the built game with real key presses and clicks, and checks that it does what it is told.
 *
 *     npm run build
 *     node tests/visual/play.mjs [drive|cockpit|benchmark]
 *
 * Without a graphics card a frame takes a good part of a second, or several from the driver's seat, and the game never
 * runs more than a tenth of a second per frame, so each part needs a minute or two.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

const step = (text) => console.log(`ok  ${text}`);

/** Average brightness, 0 to 255, of a part of the page as it looks right now. */
async function brightness(page, x, y, width, height) {
  const picture = (await page.screenshot({ timeout: 100000 })).toString('base64');
  return page.evaluate(
    async ([picture, ...box]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(...box);
      return data.reduce((sum, value, i) => (i % 4 < 3 ? sum + value : sum), 0) / (data.length * 0.75);
    },
    [picture, x, y, width, height],
  );
}

async function drive(page, url) {
  const state = () => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.state)));
  /** Waits until the car's state satisfies a condition, written as page code. */
  const until = (condition) =>
    page.waitForFunction(`(() => { const s = drivingSim.state; return ${condition}; })()`, null, { timeout: 60000 });

  await page.goto(url);
  await page.locator('#drive:not([disabled])').waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'drive');
  assert.match(await page.locator('#start h1').innerText(), /8\.5 mi/);
  assert.equal((await state()).running, false);
  step('loads with the engine off, and the start button has the focus');

  await page.keyboard.press('Space');
  await page.locator('#start').waitFor({ state: 'hidden', timeout: 5000 });
  await until('s.running && s.rpm > 600');
  step('Space presses the button, and the engine starts by itself');

  await page.keyboard.press('KeyC');
  assert.equal(await page.evaluate(() => drivingSim.settings.inside), false);
  step('C goes outside');

  await page.waitForTimeout(3000);
  // Just above the horizon, right of the road: far hills, nearly as light as the sky behind them. Without haze about 60.
  const hills = await brightness(page, 340, 105, 130, 9);
  assert.ok(hills > 110, `the distance is too dark: ${hills.toFixed(0)}`);
  step(`distant hills fade into the haze (${hills.toFixed(0)} of 255)`);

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
  // The body leans a hair with the road under it, so it is never exactly level.
  await until('Math.abs(s.speed) < 0.01 && Math.abs(s.orientation.y) < 1e-4');
  step('R returns the car to its lane, stopped');

  await page.keyboard.press('Escape');
  await page.locator('#menu').waitFor({ state: 'visible' });
  const { rpm, position } = await state();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3000);
  await page.keyboard.up('KeyW');
  const later = await state();
  assert.deepEqual([later.rpm, later.position], [rpm, position]);
  step('Esc opens the menu, and the world stands still behind it');

  await page.locator('#show-readout').check();
  await page.keyboard.press('Escape');
  await page.locator('#menu').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => /fps[\s\S]*Web(GPU|GL2)[\s\S]*mph[\s\S]*rpm/.test(document.querySelector('#figures').textContent), null, { timeout: 60000 });
  assert.equal(await page.locator('#readout').isVisible(), true);
  step('the menu shows the readout, and Esc closes it again');
}

async function cockpit(page, url) {
  const settings = () => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.settings)));
  const until = (condition) => page.waitForFunction(condition, null, { timeout: 100000 });
  await page.goto(url);
  await page.locator('#drive:not([disabled])').click({ timeout: 100000 });
  assert.equal((await settings()).inside, true);
  await until('drivingSim.state.running');
  step('starts in the driver’s seat, and starts the engine');

  await page.mouse.move(240, 60);
  await page.mouse.down();
  await page.mouse.move(120, 60, { steps: 3 });
  await until('drivingSim.driver.yaw > 0.2');
  await page.mouse.up();
  step('dragging looks around');

  await page.locator('#menu-button').click();
  await page.getByText('Night', { exact: true }).click();
  await page.getByText('Lever', { exact: true }).click();
  await page.locator('#seat-height').fill('0.03');
  assert.match(await page.locator('#menu').innerText(), /E shifts up, Q down/);
  assert.deepEqual(await settings(), { night: true, inside: true, gearbox: 'manual', seat: { height: 0.03, reach: 0, fov: 0 }, readout: false });
  await page.getByText('Drive on').click();
  await page.locator('#menu').waitFor({ state: 'hidden' });
  step('the menu button opens the menu: night, gear lever and seat');

  await until("drivingSim.state.mode === 'manual'");
  await page.keyboard.press('Digit2');
  await until('drivingSim.state.gear === 2 || drivingSim.state.shift.to === 2');
  await until('drivingSim.state.gear === 2');
  await page.keyboard.press('KeyQ');
  await until('drivingSim.state.gear === 1');
  step('2 and Q shift by hand');

  await page.keyboard.press('KeyT');
  assert.equal((await settings()).night, false);
  step('T brings back the day');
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

const parts = { drive, cockpit, benchmark };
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
