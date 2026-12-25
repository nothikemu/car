import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { coupe } from '../../cars/coupe';
import { Drive } from '../../src/core/drive';
import { createDriverInputs } from '../../src/sim/driver-inputs';
import { unpackIsland } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';

test('a full lap of the island at up to 100 mph stays in its lane, hits nothing and stays finite', async () => {
  const land = new Land(await unpackIsland(readFileSync('models/island.bin')));
  const ring = land.road('Ring Road');
  const drive = new Drive(land, coupe);
  drive.place(ring, 100, 1.85, 20);
  drive.autopilot = { road: ring, lateral: 1.85, speed: 45 };
  const idle = createDriverInputs();

  let [s, traveled, seconds, worst, tilt] = [100, 0, 0, 0, 0];
  while (traveled < ring.length && seconds < 1200) {
    drive.advance(0.05, idle);
    seconds += 0.05;
    const { position, hit, pitch, roll } = drive.state;
    const at = ring.project(position.x, position.z, s);
    worst = Math.max(worst, Math.abs(at.lateral - 1.85));
    tilt = Math.max(tilt, Math.abs(pitch), Math.abs(roll));
    expect(hit).toBe(0);
    traveled += ring.wrap(at.s - s + ring.length / 2) - ring.length / 2;
    s = at.s;
  }
  expect(traveled).toBeGreaterThanOrEqual(ring.length);
  expect(worst).toBeLessThan(1.4);
  expect(tilt).toBeLessThan(0.12);
  // An average of about 65 mph around a twisty coast road.
  expect(traveled / seconds).toBeGreaterThan(24);
  expect(JSON.stringify(drive.state)).not.toContain('null'); // JSON writes NaN and Infinity as null
}, 60000);
