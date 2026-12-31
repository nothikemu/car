/**
 * Records what a player would hear in the built game, faster than life and without speakers.
 *
 *     npm run build
 *     node tests/visual/listen.mjs [scene ...]
 *
 * Recordings land in tests/visual/out as WAV files, with their loudness printed second by second.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, out } from './browser.mjs';

const RATE = 48_000;
const FULL = { throttle: 1 };
/** Where to start, what to do until when, and what else there is. */
const SCENES = {
  launch: [['Runway', 0.95, 0, 0, -1], [[2, {}], [3.2, { throttle: 1, brake: 1 }], [13, FULL], [15.5, {}], [18, { throttle: 0.4 }], [21, { brake: 0.7 }]], {}],
  inside: [['Runway', 0.95, 0, 0, -1], [[2, {}], [3.2, { throttle: 1, brake: 1 }], [13, FULL], [15.5, {}], [18, { throttle: 0.4 }], [21, { brake: 0.7 }]], { inside: true }],
  cruise: [['Ring Road', 6300, 1.85, 27], [[8, 'auto']], {}],
  drift: [['Runway', 0.5, 4, 22], [[0.5, { steer: 0.7 }], [0.9, { steer: 0.7, handbrake: 1 }], [5, { steer: 0.25, throttle: 0.9 }], [7, { brake: 1 }]], {}],
  gravel: [['Cinder Track', 0.3, 0, 14], [[6, 'auto']], {}],
  beach: [['Ring Road', 6300, 1.85, 0], [[14, {}]], { off: true }],
  woods: [['Vesper Pass', 0.2, 1.6, 0], [[14, {}]], { off: true }],
  nightwoods: [['Vesper Pass', 0.2, 1.6, 0], [[14, {}]], { off: true, night: true }],
  town: [['Main Street East', 0.3, 1.7, 9], [[6, 'auto'], [8, FULL]], {}],
  traffic: [['Ring Road', 300, 1.85, 14], [[14, 'auto']], { others: true }],
};

const wanted = process.argv.slice(2);
const { page, url, errors, close } = await openGame({ backend: 'webgl', width: 320, height: 180 });
await page.goto(`${url}?hold&webgl`);
await page.waitForFunction('window.drivingSim', null, { timeout: 90_000 });
for (const name of wanted.length ? wanted : Object.keys(SCENES)) {
  const [place, plan, { off, ...options }] = SCENES[name];
  const coded = await page.evaluate(
    async ([place, plan, off, options]) => {
      const { drivingSim: game } = window;
      game.place(...place);
      if (off) game.vehicle.stopEngine();
      else game.vehicle.startEngine();
      return game.listen(plan, options);
    },
    [place, plan, off, options],
  );
  const bytes = Buffer.from(coded, 'base64');
  const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const n = all.length / 2;
  const wav = Buffer.alloc(44 + n * 4);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + n * 4, 4);
  wav.write('WAVEfmt ', 8);
  [16, 1 | (2 << 16), RATE, RATE * 4, 4 | (16 << 16)].forEach((v, i) => wav.writeUInt32LE(v, 16 + i * 4));
  wav.write('data', 36);
  wav.writeUInt32LE(n * 4, 40);
  const seconds = [];
  let peak = 0;
  for (let i = 0; i < n; i++) {
    for (const c of [0, 1]) {
      const v = Math.max(-1, Math.min(1, all[c * n + i]));
      peak = Math.max(peak, Math.abs(all[c * n + i]));
      wav.writeInt16LE(Math.round(v * 32767), 44 + i * 4 + c * 2);
      seconds[Math.floor(i / RATE)] = (seconds[Math.floor(i / RATE)] ?? 0) + (v * v) / (2 * RATE);
    }
  }
  writeFileSync(join(out, `${name}.wav`), wav);
  console.log(`${name.padEnd(11)} peak ${peak.toFixed(2)}, dB each second: ${seconds.map((v) => (10 * Math.log10(v + 1e-12)).toFixed(0)).join(' ')}`);
}
console.log(errors.length ? errors.slice(0, 3) : 'no errors');
await close();
