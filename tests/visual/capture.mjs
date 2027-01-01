/**
 * Takes pictures of the built game at fixed spots, on either graphics backend, without a graphics card.
 *
 *     npm run build
 *     node tests/visual/capture.mjs [webgl|webgpu] [shot ...]
 *
 * CAR=kite takes them with another car than the first one, and CAR=kite,finch,osprey takes the shots with one after the other.
 * Pictures land in tests/visual/out. SIZE=1280x720 changes the size and TAG=-b names a second set. Software rendering
 * takes a second or more per picture, so this says nothing about frame rate.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

/**
 * Where to put the car (road, meters or share of the road, meters right of its middle, m/s, way), what to run before the
 * picture, for how long, where to sit and look, time of day and weather as in `dusk rain` or `7.5 fog`, and what the hands do. A seat given as six numbers is a camera
 * of its own: meters right, up and back from the car, and the spot it looks at in the same way.
 */
const AUTO = 'auto';
const SHOTS = {
  cockpit: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside'],
  right: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside', 'right'],
  left: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside', 'left'],
  // The driver, as seen by the driver: turned by these angles, as with the mouse.
  lap: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside', [0, -0.75]],
  overright: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside', [-1.9, -0.45]],
  overleft: [['Ring Road', 20200, 1.85, 25], AUTO, 1.5, 'inside', [1.9, -0.45]],
  lever: [['Ring Road', 20200, 1.85, 20], { throttle: 0.3 }, 0.8, 'inside', '', '', 'shift'],
  corner: [['Vesper Pass', 0.4, 1.6, 12], AUTO, 1.6, 'inside'],
  night: [['Ring Road', 300, 1.85, 20], AUTO, 1.5, 'inside', '', 'night'],
  dark: [['Vesper Pass', 0.5, 1.6, 14], AUTO, 1.5, 'inside', '', 'night'],
  nightoutside: [['Main Street East', 0.3, 1.7, 9], AUTO, 1.5, '', '', 'night'],
  start: [['Ring Road', 640, 1.85, 0], null, 0],
  town: [['Main Street East', 0.25, 1.7, 9], AUTO, 1.2],
  quay: [['Ring Road', 250, 1.85, 18], AUTO, 1.2],
  coast: [['Ring Road', 2600, 1.85, 30], AUTO, 1.5],
  cliffs: [['Ring Road', 0.545, 1.85, 30], AUTO, 1.5],
  east: [['Ring Road', 0.72, 1.85, 30], AUTO, 1.5],
  pass: [['Vesper Pass', 0.45, 1.6, 14], AUTO, 1.5],
  hairpin: [['Vesper Pass', 0.3, 1.6, 12], AUTO, 1.5],
  summit: [['Vesper Pass', 0.56, 1.6, 14, -1], null, 0],
  highway: [['Valley Highway', 0.4, 5.2, 50], AUTO, 1.5],
  crater: [['Crater Road', 0.9, 1.6, 12], AUTO, 1.2],
  dirt: [['Cinder Track', 0.3, 0, 14], AUTO, 1.2],
  runway: [['Runway', 0.9, 0, 30, -1], { throttle: 0.4 }, 1],
  bridge: [['Lighthouse Road', 60, 1.4, 14], AUTO, 1.5],
  lighthouse: [['Lighthouse Road', 0.85, 1.4, 12], AUTO, 1],
  drift: [['Runway', 0.5, 4, 24], { throttle: 1, steer: 0.5, handbrake: 0 }, 1.2],
  parade: [{ parade: ['Runway', 0.5, 0, 0] }, null, 0, [-3.4, 1.7, -1.5, 2.2, 0.6, -17]],
  traffic: [{ traffic: ['Ring Road', 300, 1.85, 12], after: 6, auto: true }, null, 0],
  grid: [{ race: 'climb', after: -1 }, null, 0],
  race: [{ race: 'east', after: 14 }, null, 0],
  numbers: [{ race: 'climb', after: -1 }, null, 0, [-1.2, 1.5, 1.5, -3.4, 0.6, -9]],
  wheels: [['Ring Road', 640, 1.85, 0], null, 0, [3.2, 0.9, 3.2, 0, 0.4, 0]],
  // From high above.
  island: [['Ring Road', 640, 1.85, 0], null, 0, [900, 900, 3600, 0, 200, -1200]],
};

/** Instead of a place, `{ race: 'climb', after: 20 }` shows a race that many seconds in, and `{ parade: place }` one of every car. */
/** A shot by its name, or one described in the same way as JSON. */
function shotOf(name) {
  if (name.startsWith('[')) return JSON.parse(name);
  if (!SHOTS[name]) throw new Error(`Pick from: ${Object.keys(SHOTS).join(', ')}`);
  return SHOTS[name];
}

let unnamed = 0;
const [backend = 'webgl', ...wanted] = process.argv.slice(2);
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);
const { page, url, errors, close } = await openGame({ backend, width, height });

try {
  await page.goto(`${url}?hold${backend === 'webgl' ? '&webgl' : ''}`);
  await page.waitForFunction('window.drivingSim', null, { timeout: 60000 });
  console.log(`backend: ${await page.evaluate('drivingSim.backend')}`);
  // For comparing looks, for example SETUP='drivingSim.scene.camera.near = 0.02'.
  if (process.env.SETUP) await page.evaluate(process.env.SETUP);

  const cars = (process.env.CAR ?? '').split(',');
  let turn = 0;
  for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
    const started = Date.now();
    // A list of cars takes turns.
    if (cars[turn % cars.length]) await page.evaluate(([id, look]) => drivingSim.car(id, look), [cars[turn % cars.length], JSON.parse(process.env.LOOK ?? '{}')]);
    turn++;
    const shot = await page.evaluate(async ([place, inputs, seconds, seat, look, time, move]) => {
      drivingSim.sit(seat === 'inside');
      drivingSim.moment(time || '');
      Object.assign(drivingSim.look, { left: look === 'left', right: look === 'right' });
      drivingSim.driver.letGo();
      if (Array.isArray(look)) {
        drivingSim.driver.look(0, 0);
        Object.assign(drivingSim.driver.drag, { yaw: look[0], pitch: look[1] });
      }
      if (place.race) drivingSim.race(place.race, place.after);
      else {
        drivingSim.scene.others = [];
        drivingSim.place(...(place.parade ?? place.traffic ?? place));
        if (seconds) drivingSim.run(seconds, inputs);
        if (place.parade) drivingSim.parade();
        if (place.traffic) drivingSim.traffic(place.after ?? 4, place.auto);
      }
      drivingSim.vehicle.setMode(move === 'shift' ? 'manual' : 'automatic');
      if (move === 'shift') {
        // Caught halfway through a shift, with the hand on the lever.
        drivingSim.vehicle.requestShift(1);
        drivingSim.run(0.33, inputs);
      }
      drivingSim.scene.arrive(drivingSim.state);
      if (Array.isArray(seat)) {
        const { position: p, orientation: q } = drivingSim.state;
        const heading = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
        const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
        const at = ([right, up, back]) => ({ x: p.x + cos * right + sin * back, y: p.y + up, z: p.z - sin * right + cos * back });
        Object.assign(drivingSim.view.position, at(seat.slice(0, 3)));
        Object.assign(drivingSim.view.target, at(seat.slice(3)));
        drivingSim.scene.island.settle(drivingSim.view.position);
      }
      const { width, height, rows, drawCalls, triangles } = await drivingSim.snapshot();
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      const image = context.createImageData(width, height);
      rows.forEach((row, y) => image.data.set(row, y * width * 4));
      for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
      context.putImageData(image, 0, 0);
      return { png: canvas.toDataURL('image/png').split(',')[1], drawCalls, triangles };
    }, shotOf(name));
    const label = name.startsWith('[') ? `free${++unnamed}` : name;
    writeFileSync(join(out, `${backend}-${label}${process.env.TAG ?? ''}.png`), Buffer.from(shot.png, 'base64'));
    console.log(`${label}: ${shot.drawCalls} draw calls, ${shot.triangles} triangles, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} finally {
  await close();
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
