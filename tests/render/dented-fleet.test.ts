import type { Data3DTexture } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { DentedFleet, LAMPS_FROM, WHOLE } from '../../src/render/dents';
import type { Blow } from '../../src/sim/damage';

const SIZE = [2.3, 0.92, 1.45] as const;
const blow = (x: number, y: number, z: number, nx: number, nz: number, deep = 0.25, id = 1): Blow => ({ x, y, z, nx, ny: 0, nz, deep, wide: 0.5, scratch: 0.6, id });
const netOf = (fleet: DentedFleet) => (fleet as unknown as { map: Data3DTexture }).map.image.data as Uint16Array;
const share = (data: Uint16Array, slot: number) => data.slice(((slot - 1) * data.length) / 16, (slot * data.length) / 16);

describe('dents of other cars', () => {
  test('cost nothing for a car without a scratch', () => {
    const fleet = new DentedFleet();
    fleet.begin();
    expect(fleet.of(undefined, SIZE)).toBe(WHOLE);
    expect(fleet.of({ blows: [], count: 0 }, SIZE)).toBe(WHOLE);
    expect(netOf(fleet).some((v) => v !== 0)).toBe(false);
  });

  test('are kept apart, each in a net of its own', () => {
    const fleet = new DentedFleet();
    fleet.begin();
    const [a, b] = [{ blows: [blow(-0.7, 0.6, -2.2, 0, 1)], count: 1 }, { blows: [blow(0.9, 0.6, 0, -1, 0)], count: 1 }];
    const [one, two] = [fleet.of(a, SIZE), fleet.of(b, SIZE)];
    expect([one[3]! % LAMPS_FROM, two[3]! % LAMPS_FROM]).toEqual([1, 2]);
    const data = netOf(fleet);
    const before = share(data, 2);
    expect(share(data, 1).some((v) => v !== 0)).toBe(true);
    expect(before.some((v) => v !== 0)).toBe(true);
    a.blows.push(blow(0.7, 0.6, -2.2, 0, 1, 0.3, 2));
    a.count = 2;
    fleet.of(a, SIZE);
    expect(share(netOf(fleet), 2)).toEqual(before);
    // The same car keeps its place.
    expect(fleet.of(a, SIZE)[3]! % LAMPS_FROM).toBe(1);
  });

  test('tell which lamps are broken', () => {
    const fleet = new DentedFleet();
    fleet.begin();
    const lamps = (...at: [number, number][]) => Math.floor(fleet.of({ blows: at.map(([x, z], i) => blow(x, 0.7, z, 0, -Math.sign(z), 0.3, i + 1)), count: at.length }, SIZE)[3]! / LAMPS_FROM);
    expect(lamps([-0.66, -2.2])).toBe(1);
    expect(lamps([0.66, -2.2])).toBe(2);
    expect(lamps([-0.66, 2.2], [0.66, 2.2])).toBe(12);
    expect(lamps([0.9, 0])).toBe(0);
  });

  test('make room for a new one when all places are taken, but not in the same picture', () => {
    const fleet = new DentedFleet();
    fleet.begin();
    const all = Array.from({ length: 17 }, (_, i) => ({ blows: [blow(-0.7, 0.6, -2.2, 0, 1, 0.2, i + 1)], count: 1 }));
    const places = all.map((one) => fleet.of(one, SIZE)[3]! % LAMPS_FROM);
    expect(places.slice(0, 16)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(fleet.of(all[16]!, SIZE)).toBe(WHOLE);
    fleet.begin();
    for (const one of all.slice(1, 16)) fleet.of(one, SIZE);
    fleet.begin();
    expect(fleet.of(all[16]!, SIZE)[3]! % LAMPS_FROM).toBe(1);
  });
});
