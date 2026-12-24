import { describe, expect, test } from 'vitest';
import { leverPlace } from '../../src/render/cockpit/cockpit-view';

describe('the gear lever', () => {
  test('goes through neutral and never cuts a corner of the gate', () => {
    for (const [from, to] of [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3], [2, -1], [0, 1]] as const) {
      for (let p = 0; p <= 1; p += 0.01) {
        const [plane, throwing] = leverPlace(from, to, p);
        const inSlot = Math.abs(plane - Math.round(plane)) < 1e-6;
        expect(inSlot || Math.abs(throwing) < 1e-6).toBe(true);
      }
      expect(leverPlace(from, to, 1)).toEqual(leverPlace(to, to, 1));
    }
  });
});
