import { readFileSync } from 'node:fs';
import { unpackIsland } from '../../src/world/island/data';
import { Land } from '../../src/world/island/land';

/** The island as the game has it, for tests that drive on it. */
export async function loadLand(): Promise<Land> {
  return new Land(await unpackIsland(readFileSync('models/island.bin')));
}
