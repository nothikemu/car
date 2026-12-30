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

/**
 * Where the car starts (road, meters or share of the road, meters right of its middle, m/s), where the driver looks (yaw,
 * pitch), and what the player asks for. `eye` puts the camera somewhere else in the car, in meters right, up and back.
 * `outside` films from behind the car.
 */
const QUIET = ['Ring Road', 20200, 1.85];
const SCENES = {
  // A key held to full lock at walking pace, then let go.
  lock: { at: ['Runway', 0.4, 0, 4], look: [0, -0.18], wishes: (t) => ({ steer: t < 1.6 ? -1 : 0, throttle: 0.3 }) },
  // A quick swerve.
  swerve: { at: ['Runway', 0.4, 0, 30], look: [0, -0.18], wishes: (t) => ({ steer: t < 0.45 ? -1 : t > 0.55 && t < 1 ? 1 : 0 }) },
  // The handbrake into a slide, and a held one from there.
  drift: { at: ['Runway', 0.4, 0, 22], outside: true, wishes: (t) => ({ steer: -1, throttle: t > 0.5 ? 1 : 0, handbrake: t < 0.45 ? 1 : 0 }) },
  lever: { at: [...QUIET, 20], look: [-0.35, -0.35], mode: 'manual', wishes: () => ({ throttle: 1 }), shifts: [0.2, 1.2] },
  clutch: { at: [...QUIET, 20], look: [-0.35, -0.35], mode: 'clutch', wishes: (t) => ({ throttle: t < 0.2 || t > 0.9 ? 1 : 0, clutch: t > 0.2 && t < 0.8 ? 1 : 0 }), shifts: [0.45] },
  paddles: { at: [...QUIET, 25], look: [0, -0.2], mode: 'paddles', wishes: () => ({ throttle: 1 }), shifts: [0.2, 0.9] },
  // From under the dash: throttle, brake, and a shift with the clutch.
  feet: { at: [...QUIET, 20], eye: [-0.36, 0.68, -0.1], look: [0.05, -0.45], mode: 'manual', wishes: (t) => ({ throttle: t < 0.35 || t > 0.95 ? 1 : 0, brake: t > 0.4 && t < 0.85 ? 1 : 0 }), shifts: [1.05] },
  knees: { at: [...QUIET, 25], look: [0, -0.75], wishes: (t) => ({ throttle: t < 0.5 ? 1 : 0, brake: t > 0.6 && t < 1.2 ? 1 : 0 }) },
  // The driver's fingers on a paddle, from beside the wheel.
  fingers: { at: [...QUIET, 25], eye: [-0.06, 0.98, 0.0], look: [0.62, -0.42], mode: 'paddles', wishes: () => ({ throttle: 1 }), shifts: [0.1] },
  // The dash asleep, the starter, and the engine catching.
  start: { at: ['Ring Road', 640, 1.85, 0], look: [-0.12, -0.24], asleep: true, starts: 0.2, wishes: () => ({}) },
  around: { at: [...QUIET, 25], look: (t) => [-Math.PI * Math.min(t / 1.6, 1), -0.05], wishes: () => ({}) },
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
  await page.evaluate(([place, mode, eye, asleep, outside]) => {
    if (asleep) {
      drivingSim.vehicle.stopEngine();
      Object.assign(drivingSim.scene.cockpit, { awake: -1, looked: true });
    }
    if (eye) Object.assign(drivingSim.driver.eye, { x: eye[0], y: eye[1], z: eye[2] });
    drivingSim.place(...place);
    drivingSim.sit(!outside);
    drivingSim.vehicle.setMode(mode ?? 'automatic');
    drivingSim.play(0.5, {});
  }, [scene.at, scene.mode, scene.eye, scene.asleep, scene.outside]);

  const shots = [];
  for (let i = 0; i < frames; i++) {
    const t = i / Number(fps);
    const look = typeof scene.look === 'function' ? scene.look(t) : (scene.look ?? [0, 0]);
    const now = (at) => at >= t && at < t + 1 / Number(fps);
    const shift = (scene.shifts ?? []).some(now);
    shots.push(
      await page.evaluate(async ([wishes, step, [yaw, pitch], shift, start]) => {
        const { driver, vehicle } = drivingSim;
        driver.look(0, 0);
        Object.assign(driver.drag, { yaw, pitch });
        if (shift) vehicle.requestShift(1);
        if (start) vehicle.startEngine();
        drivingSim.play(step, wishes);
        const { width, height, rows } = await drivingSim.snapshot();
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const pen = canvas.getContext('2d');
        const image = pen.createImageData(width, height);
        rows.forEach((row, y) => image.data.set(row, y * width * 4));
        for (let p = 3; p < image.data.length; p += 4) image.data[p] = 255;
        pen.putImageData(image, 0, 0);
        return canvas.toDataURL('image/png');
      }, [scene.wishes(t), 1 / Number(fps), look, shift, scene.starts !== undefined && now(scene.starts)]),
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
