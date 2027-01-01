/**
 * Plays the built game with real key presses and clicks, and checks that it does what it is told.
 *
 *     npm run build
 *     node tests/visual/play.mjs [drive|cockpit|controls|garage|map|race|roam|photo|replay|gamepad|benchmark|sound|plainsound ...]
 *
 * Without a graphics card a frame takes a good part of a second, and the game never runs more than a tenth of a second per
 * frame. So the page draws its picture small, and each part still needs about a minute. Two at a time are faster.
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

const step = (text) => console.log(`ok  ${text}`);
const state = (page) => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.state)));
const settings = (page) => page.evaluate(() => JSON.parse(JSON.stringify(drivingSim.settings)));
/** Waits until the car's state satisfies a condition, written as page code. */
const until = (page, condition) =>
  page.waitForFunction(`(() => { const s = drivingSim.state; return ${condition}; })()`, null, { timeout: 60000 });

async function open(page, url) {
  await page.goto(url);
  await page.locator('#drive:not([disabled])').waitFor({ timeout: 90000 });
}

/** Opens a page of the menu, which has to be up. */
const turnTo = (page, tab) => page.locator('#menu').getByText(tab, { exact: true }).first().click();

async function drive(page, url) {
  await open(page, url);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'drive');
  assert.match(await page.locator('#start h1').innerText(), /Vesper Island\s+39\.\d mi of road/);
  assert.equal((await state(page)).running, false);
  step('loads with the engine off, and the start button has the focus');

  await page.keyboard.press('Space');
  await page.locator('#start').waitFor({ state: 'hidden', timeout: 5000 });
  await until(page, 's.running && s.rpm > 600');
  step('Space presses the button, and the engine starts by itself');

  await page.keyboard.press('KeyC');
  assert.equal((await settings(page)).inside, false);
  await page.locator('#hud').waitFor({ state: 'visible' });
  step('C goes outside, and speed and a small map appear');

  await page.keyboard.down('KeyW');
  await until(page, 's.speed > 8');
  assert.ok(Number(await page.locator('#speed').innerText()) > 10);
  step('W drives off, and the display follows');

  const heading = 'Math.atan2(2 * (s.orientation.w * s.orientation.y + s.orientation.x * s.orientation.z), 1 - 2 * (s.orientation.x ** 2 + s.orientation.y ** 2))';
  const before = await page.evaluate(`(() => { const s = drivingSim.state; return ${heading}; })()`);
  await page.keyboard.down('KeyA');
  await until(page, `${heading} > ${before} + 0.12`);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('ArrowRight');
  await until(page, `${heading} < ${before} + 0.06`);
  await page.keyboard.up('ArrowRight');
  step('A turns left, the right arrow turns right');

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await until(page, 's.throttle < 0.05');
  await page.keyboard.up('KeyW');
  step('losing focus with W held lets go of the gas');

  await page.keyboard.down('Space');
  await until(page, 's.handbrake > 0.5');
  await page.keyboard.up('Space');
  await page.keyboard.down('KeyS');
  await until(page, 's.brake > 0.5');
  await until(page, 's.speed < -0.5');
  await page.keyboard.up('KeyS');
  step('Space pulls the handbrake, S brakes to a stop, then reverses');

  await page.keyboard.press('KeyR');
  await until(page, 'Math.abs(s.speed) < 0.02');
  step('R returns the car to the road, stopped');

  await page.keyboard.press('Escape');
  await page.locator('#menu').waitFor({ state: 'visible' });
  const { rpm, position } = await state(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  const later = await state(page);
  assert.deepEqual([later.rpm, later.position], [rpm, position]);
  step('Esc opens the menu, and the world stands still behind it');

  await turnTo(page, 'Picture');
  await page.locator('#full-screen').check();
  await page.waitForFunction(() => document.fullscreenElement !== null);
  await page.locator('#full-screen').uncheck();
  await page.waitForFunction(() => document.fullscreenElement === null);
  await page.locator('#show-readout').check();
  await page.keyboard.press('Escape');
  await page.locator('#menu').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => /fps[\s\S]*Web(GPU|GL2)[\s\S]*mph[\s\S]*rpm/.test(document.querySelector('#figures').textContent), null, { timeout: 60000 });
  assert.equal(await page.locator('#readout').isVisible(), true);
  step('the menu shows the readout, and Esc closes it again');
}

async function cockpit(page, url) {
  await open(page, url);
  await page.locator('#drive').click();
  assert.equal((await settings(page)).inside, true);
  await until(page, 's.running');
  step('starts in the driver’s seat, and starts the engine');

  await page.mouse.move(400, 60);
  await page.mouse.down();
  await page.mouse.move(280, 60, { steps: 3 });
  await page.waitForFunction('drivingSim.driver.yaw > 0.2', null, { timeout: 60000 });
  await page.mouse.up();
  step('dragging looks around');

  await page.locator('#menu-button').click();
  await turnTo(page, 'World');
  await page.getByText('Night', { exact: true }).click();
  await page.getByText('Rain', { exact: true }).click();
  await page.getByText('Time passes', { exact: true }).click();
  await turnTo(page, 'Driving');
  await page.getByText('Lever', { exact: true }).click();
  await page.getByText('None', { exact: true }).click();
  await page.locator('#seat-height').fill('0.03');
  assert.match(await page.locator('#menu').innerText(), /E shifts up, Q down/);
  assert.match(await page.locator('#menu').innerText(), /Easy on the gas/);
  const wanted = { hour: 22.5, passing: true, sky: 'rain', changing: false, inside: true, gearbox: 'manual', help: 'none', level: 'medium', line: true, names: true, traffic: true, detail: 'auto', seat: { height: 0.03, reach: 0, fov: 0 }, readout: false, blur: true, keys: {}, wheel: null, rumble: 0.8, radio: 'vesper', volume: { all: 0.8, engine: 0.9, music: 0.7, around: 0.9 } };
  assert.deepEqual(await settings(page), wanted);
  assert.deepEqual(await page.evaluate(() => [drivingSim.weather.sky, drivingSim.weather.wet]), ['rain', 1]);
  assert.deepEqual(await page.evaluate(() => ({ ...drivingSim.drive.vehicle.aids })), { antiLock: false, traction: false, stability: false });
  await page.locator('#menu-close').click();
  await page.locator('#menu').waitFor({ state: 'hidden' });
  step('the menu button opens the menu: night, rain, gear lever, help and seat');

  // From outside, where a frame takes far less time here.
  await page.keyboard.press('KeyC');
  await until(page, "s.mode === 'manual'");
  await page.keyboard.press('Digit2');
  await until(page, 's.gear === 2');
  await page.keyboard.press('KeyQ');
  await until(page, 's.gear === 1');
  step('2 and Q shift by hand');

  await page.keyboard.press('KeyT');
  assert.ok(Math.abs((await settings(page)).hour - 8.1) < 0.2);
  step('T brings the next morning');

  await open(page, url);
  // The clock runs on, so it is a little later than that by now.
  const { hour, ...others } = await settings(page);
  assert.ok(hour >= 8.1 && hour < 9, `it is ${hour}`);
  assert.deepEqual(others, (({ hour: _, ...rest }) => ({ ...rest, inside: false }))(wanted));
  step('settings are still there after the page was closed');
}

async function controls(page, url) {
  // A wheel whose pedals rest at 1, and a pad that counts how often it is shaken.
  await page.addInitScript(() => {
    const button = () => ({ pressed: false, value: 0 });
    window.shakes = [];
    window.pad = { id: 'Pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button), vibrationActuator: { playEffect: async (kind, effect) => void window.shakes.push(effect) } };
    window.wheel = { id: 'Test Wheel (Vendor: 1234 Product: 5678)', connected: true, mapping: '', axes: [0, 0, 1, 1], buttons: Array.from({ length: 12 }, button) };
    navigator.getGamepads = () => [window.pad, window.wheel];
  });
  await open(page, url);
  await page.locator('#drive').click();
  await page.keyboard.press('KeyC');
  await page.keyboard.press('Escape');
  await turnTo(page, 'Controls');
  const key = (name) => page.locator('#keys p').filter({ hasText: name }).locator('button');
  assert.equal(await key('Rewind').innerText(), 'B');
  await key('Go').click();
  assert.equal(await key('Go').innerText(), 'Press a key');
  await page.keyboard.press('KeyI');
  assert.equal(await key('Go').innerText(), 'I');
  await key('Rewind').click();
  await page.keyboard.press('KeyC');
  assert.deepEqual([await key('Rewind').innerText(), await key('Inside, outside').innerText()], ['C', 'B']);
  assert.match(await page.locator('#keys-note').innerText(), /Inside, outside is on B now/);
  await key('Map').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#menu').isVisible(), true);
  assert.equal(await key('Map').innerText(), 'M');
  step('keys can be changed, two trade places, and Esc leaves one as it was');

  await page.locator('#menu-close').click();
  await page.keyboard.down('KeyI');
  await until(page, 's.speed > 4');
  await page.keyboard.up('KeyI');
  await page.keyboard.down('KeyW');
  await until(page, 's.throttle < 0.05');
  await page.keyboard.up('KeyW');
  step('the new key drives, and the old one does nothing');

  await page.evaluate(() => Object.assign(pad.buttons[7], { pressed: true, value: 1 }));
  await until(page, 's.speed > 6');
  await page.evaluate(() => Object.assign(pad.buttons[0], { pressed: true, value: 1 }));
  await page.waitForFunction('shakes.some((one) => one.weakMagnitude > 0.05)', null, { timeout: 60000 });
  await page.evaluate(() => [0, 7].forEach((i) => Object.assign(pad.buttons[i], { pressed: false, value: 0 })));
  step('the gamepad shakes when the handbrake locks the wheels');

  await page.locator('#menu-button').click();
  await page.locator('#wheel-set').click();
  const tells = (words) => page.waitForFunction((w) => document.querySelector('#wheel-text').textContent.includes(w), words, { timeout: 60000 });
  await tells('to the left');
  await page.waitForTimeout(1500);
  const turn = (axis, value) => page.evaluate(([a, v]) => (wheel.axes[a] = v), [axis, value]);
  await turn(0, -1);
  await tells('to the right');
  await turn(0, 1);
  await tells('Press the gas');
  await turn(0, 0);
  for (const [axis, next] of [[2, 'brake'], [3, 'next gear']]) {
    await turn(axis, -1);
    await page.waitForTimeout(1200);
    await turn(axis, 1);
    await tells(next);
  }
  for (const [button, next] of [[4, 'gear below'], [5, 'handbrake']]) {
    await page.evaluate((b) => (wheel.buttons[b].pressed = true), button);
    await tells(next);
    await page.evaluate((b) => (wheel.buttons[b].pressed = false), button);
  }
  await page.locator('#wheel-skip').click();
  await tells('Test Wheel');
  assert.deepEqual((await settings(page)).wheel, { id: 'Test Wheel (Vendor: 1234 Product: 5678)', steer: { axis: 0, from: -1, to: 1 }, gas: { axis: 2, from: 1, to: -1 }, brake: { axis: 3, from: 1, to: -1 }, up: 4, down: 5 });
  await page.locator('#menu-close').click();
  await turn(0, 0.5);
  await turn(2, -1);
  await until(page, 's.throttle > 0.9 && s.steeringWheel < -1');
  step('a steering wheel is set up by moving it, and drives the car');

  await open(page, url);
  assert.deepEqual([(await settings(page)).keys, (await settings(page)).wheel.up], [{ go: 'KeyI', rewind: 'KeyC', view: 'KeyB' }, 4]);
  assert.match(await page.locator('#start .keys').innerText(), /I\s*S\s*Go, brake/);
  step('all of it is still there on the next visit, and the first sign shows the new keys');
}

async function garage(page, url) {
  await open(page, url);
  await page.locator('#pick-car').click();
  await page.locator('#garage').waitFor({ state: 'visible' });
  const spec = (code) => page.waitForFunction(`(() => { const c = drivingSim.drive.vehicle.car; return ${code}; })()`, null, { timeout: 60000 });
  const money = () => page.locator('#garage-credits').innerText();
  assert.equal(await money(), '20,000 credits');
  await spec("c.id === 'coupe'");
  step('the garage opens with the first car in it and money to spend');

  await page.locator('#garage [data-id="kite"]').click();
  await spec("c.id === 'kite'");
  assert.equal(await page.locator('#garage-go').isDisabled(), true);
  assert.match(await page.locator('#garage-note').innerText(), /18,000 credits short/);
  step('a car that is too dear can be looked at, not bought');

  await page.locator('#garage [data-id="finch"]').click();
  await spec("c.id === 'finch'");
  await page.locator('#garage-go').click();
  assert.equal(await money(), '2,000 credits');
  assert.equal(await page.evaluate(() => drivingSim.garage.chosen.id), 'finch');
  step('the hatchback costs 18,000 and is ours');

  const tab = (name) => page.locator('#garage-sign').getByText(name, { exact: true }).click();
  await tab('Paint');
  await page.locator('#garage-color [aria-label="Racing blue"]').click();
  await page.locator('#garage-finish').getByText('Pearl', { exact: true }).click();
  const look = await page.evaluate(() => ({ ...drivingSim.garage.chosen.look }));
  assert.equal(look.finish, 'pearl');
  step('it gets another color and finish');

  await tab('Parts');
  await page.locator('#garage [data-slot="exhaust"]').click();
  await page.locator('#garage [data-part="1"]').click();
  assert.match(await page.locator('#garage-change').innerText(), /^\+/);
  await page.locator('#garage-go').click();
  await spec('c.massKg < 1290');
  assert.equal(await money(), '1,300 credits');
  step('a part shows what it would change, costs money, and is in the car');

  await tab('Set-up');
  await page.locator('#garage-dial-gearing').fill('1');
  await spec('c.gearbox.final > 4.4');
  assert.equal(await page.locator('#garage-dial-split').isVisible(), false);
  step('the set-up changes the gearing, and hides what this car does not have');

  await page.locator('#garage-rev').click();
  await until(page, 's.running && s.rpm > 4000');
  await until(page, 's.rpm < 2500');
  assert.ok(Math.abs((await state(page)).speed) < 0.1);
  step('the engine revs in neutral, and the car stays where it is');

  await page.locator('#garage-close').click();
  await page.locator('#garage').waitFor({ state: 'hidden' });
  await page.keyboard.press('KeyC');
  await page.keyboard.down('KeyW');
  await until(page, 's.speed > 6');
  await page.keyboard.up('KeyW');
  step('it drives off in the new car');

  await open(page, url);
  assert.equal(await page.evaluate(() => drivingSim.drive.vehicle.car.id), 'finch');
  assert.ok(await page.evaluate(() => drivingSim.drive.vehicle.car.gearbox.final > 4.4));
  step('the car, its parts and its set-up are still there after the page was closed');

  await page.locator('#pick-car').click();
  const sell = page.locator('#garage-sell');
  assert.match(await sell.innerText(), /Sell for 9,\d00/);
  await sell.click();
  assert.match(await sell.innerText(), /Yes, sell the/);
  await sell.click();
  assert.match(await money(), /^10,\d00 credits/);
  assert.equal(await page.evaluate(() => drivingSim.garage.chosen.id), 'coupe');
  assert.equal(await page.locator('#garage-sell').isVisible(), false);
  step('a car can be sold, after a second click, and the last one cannot');
}

async function map(page, url) {
  await open(page, url);
  await page.locator('#pick-place').click();
  await page.locator('#map').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Lighthouse', exact: true }).first().click();
  assert.match(await page.locator('#map-about').innerText(), /islet/);
  await page.locator('#map-go').click();
  await page.locator('#map').waitFor({ state: 'hidden' });
  const { position } = await state(page);
  const road = await page.evaluate(({ x, z }) => drivingSim.drive.land.nearestRoad(x, z).road.record.name, position);
  assert.equal(road, 'Lighthouse Road');
  step('the map starts the drive at the lighthouse');

  await until(page, 's.running');
  await page.keyboard.press('KeyM');
  await page.locator('#map').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#map').waitFor({ state: 'hidden' });
  step('M opens the map while driving, and Esc closes it');
}

async function race(page, url) {
  await open(page, url);
  await page.locator('#pick-place').click();
  await page.locator('.stop.race').first().click();
  assert.match(await page.locator('#map-card').innerText(), /Harbor Circuit[\s\S]*3\.\d mi[\s\S]*6 cars[\s\S]*4,000 credits/);
  await page.locator('#map-go').click();
  await page.locator('#race').waitFor({ state: 'visible' });
  assert.match(await page.locator('#race').innerText(), /6[\s\S]*of 6[\s\S]*Lap 1 of 3/);
  step('a race from the map: the player stands last on the grid');

  await page.keyboard.press('KeyC');
  await page.keyboard.down('KeyW');
  await until(page, 'drivingSim.festival.race.time < 0 && s.speed === 0 && s.rpm > 2000');
  await until(page, 'drivingSim.festival.race.time > 0.5 && s.speed > 3');
  await page.keyboard.up('KeyW');
  step('held on the grid with the engine up, and off when the light turns green');
  await page.waitForFunction(() => [...document.querySelectorAll('#tags p:not([hidden])')].some((tag) => /^[1-6]\S+/.test(tag.textContent)), null, { timeout: 60000 });
  step(`names hang above the rivals: ${await page.evaluate(() => document.querySelector('#tags p:not([hidden]) span').textContent)}`);

  // The rest of the race in fast motion, with someone else at the wheel.
  const fast = (seconds) => page.evaluate((seconds) => {
    const { drive, festival } = drivingSim;
    const { race } = festival;
    drive.me.pilot = race.racers[0];
    for (let t = 0; t < seconds && !race.runners[0].finished; t += 0.1) drive.advance(0.1, drive.me.inputs);
    return race.runners.map((r) => r.car.mishaps).reduce((a, b) => a + b, 0);
  }, seconds);
  assert.equal(await fast(60), 0);
  await page.waitForFunction(() => /Lap 2 of 3/.test(document.querySelector('#race').textContent), null, { timeout: 30000 });
  step('laps are counted');

  await fast(400);
  await page.locator('#race-result').waitFor({ state: 'visible', timeout: 60000 });
  const result = await page.locator('#race-result').innerText();
  assert.match(result, /(You won|Finished \d(st|nd|rd|th))[\s\S]*Harbor Circuit[\s\S]*You[\s\S]*2:[\s\S]*credits earned/);
  step(`the results are up: ${result.split('\n')[0]}`);

  await page.locator('#race-replay').click();
  await page.locator('#replay').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#race-result').isVisible(), false);
  const cast = await page.evaluate(() => ({ cars: drivingSim.film().replay.cars.length, seconds: drivingSim.film().replay.length, field: drivingSim.festival.race.runners.length }));
  assert.equal(cast.cars, cast.field);
  assert.ok(cast.seconds > 3, `${cast.seconds} s on film`);
  await page.keyboard.press('Escape');
  await page.locator('#race-result').waitFor({ state: 'visible', timeout: 60000 });
  step('the race can be watched again, and its results come back');

  await page.locator('#race-done').click();
  await page.locator('#race-result').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => drivingSim.drive.cars.length), 1);
  await page.keyboard.press('KeyM');
  await page.locator('#map').waitFor({ state: 'visible' });
  assert.doesNotMatch(await page.locator('#map-credits').innerText(), /^0 /);
  step('the others are gone, and the credits are on the map');
}

async function roam(page, url) {
  await open(page, url);
  await page.locator('#drive').click();
  await page.keyboard.press('KeyC');
  await page.waitForFunction('drivingSim.drive.traffic.cars.length > 4', null, { timeout: 60000 });
  step('there is traffic on the roads');

  await page.locator('#menu-button').click();
  await turnTo(page, 'World');
  await page.locator('#with-traffic').uncheck();
  await page.locator('#menu-close').click();
  await page.waitForFunction('drivingSim.drive.traffic.cars.length === 0', null, { timeout: 60000 });
  step('the menu clears the roads');

  // Through the speed trap on the highway.
  const credits = () => page.evaluate(() => drivingSim.career.progress.credits);
  const before = await credits();
  await page.evaluate(() => {
    const { drive } = drivingSim;
    const road = drive.land.road('Valley Highway');
    drive.place(road, 0.56 * road.length - 60, 5.3, 66);
  });
  await page.locator('#outcome').waitFor({ state: 'visible', timeout: 60000 });
  assert.match(await page.locator('#outcome').innerText(), /Valley straight\s+14\d mph, your best\s+★☆☆/);
  assert.equal(await credits(), before + 500);
  step('the speed trap measures, gives a star and pays for it');

  const far = await state(page);
  await page.keyboard.down('KeyB');
  await until(page, `Math.hypot(s.position.x - ${far.position.x}, s.position.z - ${far.position.z}) > 30`);
  await page.keyboard.up('KeyB');
  const back = await state(page);
  assert.ok(back.speed > 55, `still at full speed: ${back.speed}`);
  await until(page, `Math.hypot(s.position.x - ${back.position.x}, s.position.z - ${back.position.z}) > 20`);
  step('B goes back in time, and letting go drives on from there');

  await page.keyboard.press('KeyM');
  await page.getByRole('button', { name: 'Valley straight', exact: true }).first().click();
  assert.match(await page.locator('#map-facts').innerText(), /Best: 14\d mph\s+1 of 3 stars/);
  await page.getByRole('button', { name: 'South hairpins', exact: true }).first().click();
  assert.match(await page.locator('#map-facts').innerText(), /Not tried yet/);
  step('the map knows the best results');
}

async function photo(page, url) {
  // Claude's pages save files only through the page around them, which asks the player first.
  await page.addInitScript(() => {
    window.claude = { use: async (what) => (what === 'downloads' ? { save: async (file) => ((window.saved = file), { status: 'saved' }) } : null) };
  });
  await open(page, url);
  await page.locator('#drive').click();
  await page.keyboard.press('KeyC');
  await until(page, 's.running');
  await page.keyboard.press('KeyP');
  await page.locator('#photo').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#hud').isVisible(), false);
  const trip = (await state(page)).trip;
  // A few exposures of a small picture will do here.
  await page.evaluate(() => {
    drivingSim.scene.darkroom.exposures = 4;
    drivingSim.shot.pixels = 320 * 180;
  });
  await page.waitForFunction('drivingSim.scene.darkroom.taken >= 2', null, { timeout: 90000 });
  step('P stops the world and starts a photo');

  await page.locator('#photo-lens').fill('4.44');
  assert.equal(await page.locator('output[for="photo-lens"]').innerText(), '85 mm');
  await page.locator('#photo-aperture').fill('0.49');
  assert.equal(await page.locator('output[for="photo-aperture"]').innerText(), 'f/1.4');
  await page.locator('#photo-film').getByText('Silver', { exact: true }).click();
  await page.waitForFunction('drivingSim.scene.darkroom.done', null, { timeout: 120000 });
  step('lens, aperture and film can be set, and the picture starts over');

  await page.keyboard.press('KeyH');
  assert.equal(await page.locator('#photo').isVisible(), false);
  await page.keyboard.press('KeyH');
  await page.locator('#photo-take').click();
  await page.locator('#print').waitFor({ state: 'visible', timeout: 120000 });
  const size = await page.evaluate(async () => {
    const image = document.querySelector('#print-picture');
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let [low, high, colored] = [255, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      low = Math.min(low, data[i]);
      high = Math.max(high, data[i]);
      colored = Math.max(colored, Math.abs(data[i] - data[i + 2]));
    }
    return { width: canvas.width, low, high, colored };
  });
  assert.ok(size.width >= 300 && size.high - size.low > 100, `a picture with something on it: ${JSON.stringify(size)}`);
  assert.ok(size.colored < 12, `in black and white: ${size.colored}`);
  step('the print is a real picture, in black and white');

  await page.locator('#print-save').click();
  await page.waitForFunction(() => document.querySelector('#print-note').textContent === 'Saved.');
  const saved = await page.evaluate(() => ({ name: saved.filename, type: saved.data.type, size: saved.data.size }));
  assert.deepEqual([saved.name, saved.type], ['vesper.png', 'image/png']);
  assert.ok(saved.size > 5000, `${saved.size} bytes`);
  step('and can be saved through the page around the game');

  await page.locator('#print-close').click();
  await page.locator('#print').waitFor({ state: 'hidden' });
  assert.equal((await state(page)).trip, trip);
  await page.keyboard.down('KeyW');
  await until(page, 's.speed > 1');
  await page.keyboard.up('KeyW');
  step('and the drive goes on where it stopped');
}

async function replay(page, url) {
  await open(page, url);
  await page.locator('#drive').click();
  await page.keyboard.press('KeyC');
  await page.keyboard.down('KeyW');
  await until(page, 's.speed > 9');
  await page.keyboard.up('KeyW');
  await page.waitForFunction('drivingSim.recorder.length > 3', null, { timeout: 90000 });
  await page.locator('#menu-button').click();
  await page.locator('#menu-replay').click();
  await page.locator('#replay').waitFor({ state: 'visible' });
  const there = await state(page);
  await page.waitForFunction('drivingSim.film().replay.time > 0.5 && drivingSim.film().replay.me.state.speed > 1', null, { timeout: 90000 });
  assert.equal((await state(page)).trip, there.trip);
  step('the menu plays back the last minute, while the real car waits');

  for (const camera of ['Behind', 'Inside', 'Around']) {
    await page.locator('#replay').getByText(camera, { exact: true }).click();
    await page.waitForFunction(`drivingSim.tape.camera === '${camera.toLowerCase()}'`);
  }
  await page.locator('#replay').getByText('Slow', { exact: true }).click();
  assert.equal(await page.evaluate(() => drivingSim.tape.speed), 0.2);
  await page.locator('#replay-play').click();
  const time = () => page.evaluate(() => drivingSim.film().replay.time);
  const paused = await time();
  await page.waitForTimeout(1500);
  assert.equal(await time(), paused);
  await page.locator('#replay-time').fill('1');
  assert.ok(Math.abs((await time()) - 1) < 0.02);
  step('cameras, slow motion, pause and jumps work');

  await page.locator('#replay-photo').click();
  await page.locator('#photo').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#replay').isVisible(), false);
  await page.locator('#photo-close').click();
  await page.locator('#replay').waitFor({ state: 'visible' });
  step('a photo out of the replay, and back');

  await page.keyboard.press('Escape');
  await page.locator('#replay').waitFor({ state: 'hidden' });
  await page.locator('#menu-button').waitFor({ state: 'visible' });
  const back = await state(page);
  assert.ok(Math.hypot(back.position.x - there.position.x, back.position.z - there.position.z) < 30);
  step('Esc leads back to the road');
}

async function gamepad(page, url) {
  // A pad of the standard kind that this test pushes around.
  await page.addInitScript(() => {
    const button = () => ({ pressed: false, value: 0 });
    window.pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button) };
    navigator.getGamepads = () => [window.pad];
    window.push = (i, value) => Object.assign(window.pad.buttons[i], { pressed: value > 0.5, value });
  });
  const push = (button, value) => page.evaluate(([b, v]) => push(b, v), [button, value]);
  const tap = async (button) => {
    await push(button, 1);
    await page.waitForTimeout(700);
    await push(button, 0);
    await page.waitForTimeout(700);
  };
  await open(page, url);
  await push(7, 1);
  await page.locator('#start').waitFor({ state: 'hidden', timeout: 30000 });
  await until(page, 's.speed > 5');
  step('the right trigger puts the sign away and drives off');

  await page.evaluate(() => (pad.axes[0] = 0.9));
  await until(page, 'Math.abs(s.steeringWheel) > 0.3');
  await page.evaluate(() => (pad.axes[0] = 0));
  await push(7, 0);
  await push(6, 1);
  await until(page, 's.brake > 0.5');
  await push(6, 0);
  step('the left stick steers and the left trigger brakes');

  await page.evaluate(() => (pad.axes[2] = 1));
  await page.waitForFunction('Math.abs(drivingSim.driver.yaw) > 0.3', null, { timeout: 60000 });
  await page.evaluate(() => (pad.axes[2] = 0));
  await tap(3);
  assert.equal((await settings(page)).inside, false);
  step('the right stick looks around and Y goes outside');

  await tap(9);
  await page.locator('#menu').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-close');
  await tap(0);
  await page.locator('#menu').waitFor({ state: 'hidden' });
  await tap(8);
  await page.locator('#map').waitFor({ state: 'visible' });
  const first = await page.evaluate(() => document.activeElement.textContent);
  await tap(13);
  assert.notEqual(await page.evaluate(() => document.activeElement.textContent), first);
  await tap(1);
  await page.locator('#map').waitFor({ state: 'hidden' });
  step('menu and map open with their buttons, the cross moves, A presses and B goes back');
}

async function benchmark(page, url) {
  await open(page, url);
  await page.locator('#measure').click();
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

/** For checks that only listen: a tiny and simple picture leaves the machine time for the rest. */
const squint = (page) => page.addInitScript(() => {
  if (!localStorage.getItem('vesper-settings')) localStorage.setItem('vesper-settings', JSON.stringify({ inside: false, detail: 'low', traffic: false }));
  document.addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>#view{width:64px!important;height:36px!important}</style>'));
});

async function sound(page, url) {
  await squint(page);
  await open(page, url);
  assert.equal(await page.evaluate(() => drivingSim.sound.playing), false);
  step('silent before the player does anything');
  await page.locator('#drive').click();
  await page.waitForFunction('drivingSim.sound.playing', null, { timeout: 60000 });
  step('the first click wakes it');

  /** How loud the game is right now, measured where it leaves for the speakers. */
  const loud = () => page.evaluate(async () => {
    const { mixer } = drivingSim.sound;
    const meter = mixer.context.createAnalyser();
    meter.fftSize = 32768;
    mixer.all.connect(meter);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const data = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(data);
    mixer.all.disconnect(meter);
    return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
  });
  // First the radio. The engine is turned down, so that there is nothing else.
  const radio = () => page.evaluate(() => drivingSim.sound.radio && `${drivingSim.sound.radio.station.name}: ${drivingSim.sound.radio.song.name}`);
  await page.evaluate(() => Object.assign(drivingSim.settings.volume, { engine: 0, around: 0, music: 1 }));
  await page.keyboard.press('KeyN');
  await page.waitForFunction("drivingSim.sound.radio?.station.id === 'undertow' && drivingSim.sound.music.car.song === 'cinder'", null, { timeout: 60000 });
  await page.waitForFunction(() => /Cinder[\s\S]*Undertow 101\.7/.test(document.querySelector('#radio').innerText), null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  const music = await loud();
  assert.ok(music > 0.01, `music can be heard: ${music}`);
  for (let i = 0; i < 3; i++) await page.keyboard.press('KeyN');
  assert.equal(await page.evaluate(() => drivingSim.settings.radio), 'off');
  await page.waitForTimeout(1500);
  const off = await loud();
  assert.ok(off < music * 0.02, `silent without it: ${off} after ${music}`);
  assert.equal(await radio(), null);
  await page.evaluate(() => Object.assign(drivingSim.settings.volume, { engine: 0, around: 0.9, music: 0.7 }));
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(1000);
  const street = await loud();
  await page.keyboard.down('KeyH');
  const horn = await loud();
  await page.keyboard.up('KeyH');
  assert.ok(horn > street * 1.5 && horn > 0.01, `H is the horn: ${horn} in a street of ${street}`);
  await page.evaluate(() => Object.assign(drivingSim.settings.volume, { engine: 0.9 }));
  await page.keyboard.press('KeyT');
  step('N turns the dial, the sign names the song, after the last station comes silence, and H is the horn');

  await page.keyboard.down('KeyW');
  await until(page, 's.speed > 6');
  const driving = await loud();
  assert.ok(driving > 0.02, `driving can be heard: ${driving}`);
  await page.keyboard.up('KeyW');
  step('the engine can be heard');

  await page.locator('#menu-button').click();
  await page.waitForTimeout(2500);
  const reading = await loud();
  assert.ok(reading < driving * 0.05, `quiet behind the menu: ${reading} after ${driving}`);
  await turnTo(page, 'Sound');
  await page.locator('#volume-all').fill('0');
  await page.locator('#menu-close').click();
  await page.waitForTimeout(2500);
  assert.ok((await loud()) < 0.001, 'silent when turned down');
  assert.equal(await page.evaluate(() => drivingSim.settings.volume.all), 0);
  step('the menu quiets it, and the slider turns it off');
}

/** A browser or a page that keeps sound off its own thread. */
async function plainsound(page, url) {
  await squint(page);
  await page.addInitScript(() => void (window.AudioWorkletNode = class { constructor() { throw new Error('not here'); } }));
  await open(page, url);
  await page.locator('#drive').click();
  await page.waitForFunction('drivingSim.sound.playing', null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  step('plays without a thread of its own too');
}

const parts = { drive, cockpit, controls, garage, map, race, roam, photo, replay, gamepad, benchmark, sound, plainsound };
const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(parts)) {
  const { page, url, errors, close } = await openGame({ width: 1100, height: 620 });
  // Only the picture shrinks. Signs and menus keep their size.
  await page.addInitScript(() => {
    const shrink = () => document.head.append(Object.assign(document.createElement('style'), { textContent: '#view{width:220px!important;height:124px!important;transform:scale(5);transform-origin:0 0}' }));
    if (document.head) shrink();
    else document.addEventListener('DOMContentLoaded', shrink);
  });
  try {
    await parts[name](page, url);
    assert.deepEqual(errors, []);
    step(`${name}: no errors along the way`);
  } catch (error) {
    await page.screenshot({ path: join(out, `play-${name}-failed.png`), timeout: 60000 }).catch(() => {});
    console.error(error, errors);
    process.exitCode = 1;
  } finally {
    await close();
  }
}
