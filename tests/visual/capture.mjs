/**
 * Takes pictures of the built game at fixed spots, on either graphics backend, without a graphics card.
 *
 *     npm run build
 *     node tests/visual/capture.mjs [webgl|webgpu] [shot ...]
 *
 * Pictures land in tests/visual/out. SIZE=1280x720 changes the size and TAG=-b names a second set. Software rendering
 * takes a second or more per picture, so this says nothing about frame rate.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

/** Where to put the car (distance, lane, m/s), what to run before the picture, for how long, where to sit and look, time of day, and what the hands do. */
const SHOTS = {
  cockpit: [1500, 2, 40, 'auto', 1.5, 'inside'],
  shade: [6200, 1, 40, 'auto', 1.5, 'inside'],
  right: [1500, 2, 40, 'auto', 1.5, 'inside', 'right'],
  left: [1500, 2, 40, 'auto', 1.5, 'inside', 'left'],
  // The driver, as seen by the driver: turned by these angles, as with the mouse.
  lap: [1500, 2, 40, 'auto', 1.5, 'inside', [0, -0.75]],
  overright: [1500, 2, 40, 'auto', 1.5, 'inside', [-1.9, -0.45]],
  overleft: [1500, 2, 40, 'auto', 1.5, 'inside', [1.9, -0.45]],
  sun: [4215, 1, 40, 'auto', 1.2, 'inside'],
  night: [1457, 2, 40, 'auto', 1.5, 'inside', '', 'night'],
  dark: [6500, 1, 40, 'auto', 1.5, 'inside', '', 'night'],
  nightright: [1457, 2, 40, 'auto', 1.5, 'inside', 'right', 'night'],
  nightoutside: [1457, 2, 40, 'auto', 1.5, '', '', 'night'],
  lever: [1500, 2, 24, { throttle: 0.3, brake: 0, steer: 0, clutch: 0 }, 0.8, 'inside', '', '', 'shift'],
  corner: [1000, 1, 12, { throttle: 0.2, brake: 0, steer: 0.55, clutch: 0 }, 1.6, 'inside'],
  start: [0, 2, 0, null, 0],
  straight: [1500, 2, 58, 'auto', 1],
  braking: [2400, 1, 60, { throttle: 0, brake: 1, steer: 0, clutch: 0 }, 0.8],
  bend: [3700, 1, 50, 'auto', 4],
  turning: [1000, 1, 12, { throttle: 0.2, brake: 0, steer: 0.7, clutch: 0 }, 1.2],
  backroad: [7000, 0, 55, 'auto', 2],
  far: [11000, 3, 55, 'auto', 2],
};

const [backend = 'webgl', ...wanted] = process.argv.slice(2);
const [width, height] = (process.env.SIZE ?? '960x540').split('x').map(Number);
const { page, url, errors, close } = await openGame({ backend, width, height });

try {
  await page.goto(`${url}?hold${backend === 'webgl' ? '&webgl' : ''}`);
  await page.waitForFunction('window.drivingSim', null, { timeout: 60000 });
  console.log(`backend: ${await page.evaluate('drivingSim.backend')}`);
  // For comparing looks, for example SETUP='drivingSim.scene.camera.near = 0.02'.
  if (process.env.SETUP) await page.evaluate(process.env.SETUP);

  for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
    const started = Date.now();
    const shot = await page.evaluate(async ([s, lane, speed, inputs, seconds, seat, look, time, move]) => {
      drivingSim.sit(seat === 'inside');
      drivingSim.night(time === 'night');
      Object.assign(drivingSim.look, { left: look === 'left', right: look === 'right' });
      drivingSim.driver.letGo();
      if (Array.isArray(look)) {
        drivingSim.driver.look(0, 0);
        Object.assign(drivingSim.driver.drag, { yaw: look[0], pitch: look[1] });
      }
      drivingSim.place(s, lane, speed);
      if (seconds) drivingSim.run(seconds, inputs);
      drivingSim.vehicle.setMode(move === 'shift' ? 'manual' : 'automatic');
      if (move === 'shift') {
        // Caught halfway through a shift, with the hand on the lever.
        drivingSim.vehicle.requestShift(1);
        drivingSim.run(0.33, inputs);
      }
      const { width, height, rows, drawCalls, triangles } = await drivingSim.snapshot();
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      const image = context.createImageData(width, height);
      rows.forEach((row, y) => image.data.set(row, y * width * 4));
      for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
      context.putImageData(image, 0, 0);
      return { png: canvas.toDataURL('image/png').split(',')[1], drawCalls, triangles };
    }, SHOTS[name]);
    writeFileSync(join(out, `${backend}-${name}${process.env.TAG ?? ''}.png`), Buffer.from(shot.png, 'base64'));
    console.log(`${name}: ${shot.drawCalls} draw calls, ${shot.triangles} triangles, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
} finally {
  await close();
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
