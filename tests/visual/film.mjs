/**
 * Films a movement in the built game as a strip of pictures, for judging animation without a graphics card.
 *
 *     npm run build
 *     node tests/visual/film.mjs scene [frames per second] [seconds]
 *
 * The strip lands in tests/visual/out/film-<scene>.png, read left to right and top to bottom. SIZE=480x270 sets the size
 * of one picture, and COLUMNS how many go in a row.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

const coast = { throttle: 0, brake: 0, steer: 0, clutch: 0 };
/**
 * Where the car starts (distance, lane, m/s), where the driver looks (yaw, pitch), and what happens. `eye` puts the camera
 * somewhere else in the car, in meters right, up and back.
 */
const SCENES = {
  // A key held to full lock at walking pace, then let go.
  lock: { at: [1000, 1, 4], look: [0, -0.18], keys: (t) => ({ left: t < 1.6, forward: true }) },
  // A quick swerve on the highway.
  swerve: { at: [1500, 2, 30], look: [0, -0.18], keys: (t) => ({ left: t < 0.45, right: t > 0.55 && t < 1 }) },
  lever: { at: [1500, 2, 20], look: [-0.35, -0.35], mode: 'manual', keys: () => ({ forward: true }), shifts: [0.2, 1.2] },
  clutch: { at: [1500, 2, 20], look: [-0.35, -0.35], mode: 'clutch', keys: (t) => ({ forward: t < 0.2 || t > 0.9, clutch: t > 0.2 && t < 0.8 }), shifts: [0.45] },
  paddles: { at: [1500, 2, 25], look: [0, -0.2], mode: 'paddles', keys: () => ({ forward: true }), shifts: [0.2, 0.9] },
  // From under the dash: throttle, brake, and a shift with the clutch.
  feet: { at: [1500, 2, 20], eye: [-0.36, 0.68, -0.1], look: [0.05, -0.45], mode: 'manual', keys: (t) => ({ forward: t < 0.35 || t > 0.95, back: t > 0.4 && t < 0.85 }), shifts: [1.05] },
  knees: { at: [1500, 2, 25], look: [0, -0.75], keys: (t) => ({ forward: t < 0.5, back: t > 0.6 && t < 1.2 }) },
  // The driver's fingers on a paddle, from beside the wheel.
  fingers: { at: [1500, 2, 25], eye: [-0.06, 0.98, 0.0], look: [0.62, -0.42], mode: 'paddles', keys: () => ({ forward: true }), shifts: [0.1] },
  // The dash asleep, the starter, and the engine catching.
  start: { at: [0, 2, 0], look: [-0.12, -0.24], asleep: true, starts: 0.2, keys: () => ({}) },
  around: { at: [1500, 2, 25], look: (t) => [-Math.PI * Math.min(t / 1.6, 1), -0.05], keys: () => ({}) },
};

const [name = 'lock', fps = '10', length = '2'] = process.argv.slice(2);
const scene = SCENES[name];
if (!scene) throw new Error(`Pick one of: ${Object.keys(SCENES).join(', ')}`);
const [width, height] = (process.env.SIZE ?? '400x225').split('x').map(Number);
const columns = Number(process.env.COLUMNS ?? 4);
const frames = Math.round(Number(fps) * Number(length));

const { page, url, errors, close } = await openGame({ backend: 'webgl', width, height });
try {
  await page.goto(`${url}?hold&webgl`);
  await page.waitForFunction('window.drivingSim', null, { timeout: 90000 });
  await page.evaluate(([[s, lane, speed], mode, eye, asleep]) => {
    if (asleep) {
      drivingSim.vehicle.stopEngine();
      Object.assign(drivingSim.scene.cockpit, { awake: -1, looked: true });
    }
    if (eye) Object.assign(drivingSim.driver.eye, { x: eye[0], y: eye[1], z: eye[2] });
    drivingSim.place(s, lane, speed);
    drivingSim.vehicle.setMode(mode ?? 'automatic');
    drivingSim.play(0.5, {});
  }, [scene.at, scene.mode, scene.eye, scene.asleep]);

  const shots = [];
  for (let i = 0; i < frames; i++) {
    const t = i / Number(fps);
    const look = typeof scene.look === 'function' ? scene.look(t) : scene.look;
    const now = (at) => at >= t && at < t + 1 / Number(fps);
    const shift = (scene.shifts ?? []).some(now);
    shots.push(
      await page.evaluate(async ([keys, step, [yaw, pitch], shift, start]) => {
        const { driver, vehicle } = drivingSim;
        driver.look(0, 0);
        Object.assign(driver.drag, { yaw, pitch });
        if (shift) vehicle.requestShift(1);
        if (start) vehicle.startEngine();
        drivingSim.play(step, keys);
        const { width, height, rows } = await drivingSim.snapshot();
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const pen = canvas.getContext('2d');
        const image = pen.createImageData(width, height);
        rows.forEach((row, y) => image.data.set(row, y * width * 4));
        for (let p = 3; p < image.data.length; p += 4) image.data[p] = 255;
        pen.putImageData(image, 0, 0);
        return canvas.toDataURL('image/png');
      }, [scene.keys(t), 1 / Number(fps), look, shift, scene.starts !== undefined && now(scene.starts)]),
    );
  }

  const strip = await page.evaluate(async ([shots, columns, width, height, step]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: columns * (width + 4), height: Math.ceil(shots.length / columns) * (height + 4) });
    const pen = canvas.getContext('2d');
    pen.font = '14px sans-serif';
    for (const [i, shot] of shots.entries()) {
      const [x, y] = [(i % columns) * (width + 4), Math.floor(i / columns) * (height + 4)];
      pen.drawImage(await createImageBitmap(await (await fetch(shot)).blob()), x, y);
      pen.fillStyle = 'white';
      pen.fillText(`${(i * step).toFixed(2)} s`, x + 6, y + 16);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, [shots, columns, width, height, 1 / Number(fps)]);
  writeFileSync(join(out, `film-${name}.png`), Buffer.from(strip, 'base64'));
} finally {
  await close();
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
