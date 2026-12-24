import { describe, expect, test } from 'vitest';
import {
  blendQuat,
  followRamp,
  headingOf,
  moveToward,
  quatFromHeading,
  smoothstep,
  wrapAngle,
  type Quat,
} from '../../src/core/math';

const quat = (heading: number): Quat => quatFromHeading({ x: 0, y: 0, z: 0, w: 1 }, heading);

describe('wrapAngle', () => {
  test('brings any angle into (-pi, pi]', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(2 * Math.PI + 0.25)).toBeCloseTo(0.25, 12);
    expect(wrapAngle(-0.25)).toBeCloseTo(-0.25, 12);
  });
});

describe('moveToward', () => {
  test('moves by at most the given amount and never overshoots', () => {
    expect(moveToward(0, 1, 0.3)).toBeCloseTo(0.3, 12);
    expect(moveToward(0, -1, 0.3)).toBeCloseTo(-0.3, 12);
    expect(moveToward(0.9, 1, 0.3)).toBe(1);
  });
});

describe('smoothstep', () => {
  test('is flat outside the range and one half in the middle', () => {
    expect(smoothstep(2, 4, 1)).toBe(0);
    expect(smoothstep(2, 4, 3)).toBeCloseTo(0.5, 12);
    expect(smoothstep(2, 4, 9)).toBe(1);
  });
});

describe('followRamp', () => {
  test('gives the same answer for one long frame as for ten short ones', () => {
    const rate = 4;
    const [from, to] = [1, 3];
    const once = followRamp(0.2, from, to, rate, 0.1);

    let y = 0.2;
    for (let i = 0; i < 10; i++) {
      const a = from + ((to - from) * i) / 10;
      const b = from + ((to - from) * (i + 1)) / 10;
      y = followRamp(y, a, b, rate, 0.01);
    }

    expect(once).toBeCloseTo(y, 12);
  });

  test('trails a steadily moving target by speed divided by rate', () => {
    let y = 0;
    let x = 0;
    for (let i = 0; i < 1000; i++) {
      const next = x + 0.5 * 0.01; // 0.5 per second
      y = followRamp(y, x, next, 4, 0.01);
      x = next;
    }
    expect(x - y).toBeCloseTo(0.5 / 4, 9);
  });

  test('leaves the value alone when no time passes', () => {
    expect(followRamp(0.7, 1, 1, 4, 0)).toBe(0.7);
  });
});

describe('quaternions', () => {
  test('heading survives a round trip', () => {
    for (const h of [-3, -1, 0, 0.5, 3.1]) expect(headingOf(quat(h))).toBeCloseTo(h, 12);
  });

  test('blending returns its ends exactly', () => {
    const [a, b] = [quat(0.4), quat(1.1)];
    const out = { x: 0, y: 0, z: 0, w: 1 };
    expect(headingOf(blendQuat(out, a, b, 0))).toBeCloseTo(0.4, 12);
    expect(headingOf(blendQuat(out, a, b, 1))).toBeCloseTo(1.1, 12);
  });

  test('blending turns the short way across the half-turn seam', () => {
    const out = { x: 0, y: 0, z: 0, w: 1 };
    const h = headingOf(blendQuat(out, quat(Math.PI - 0.1), quat(-Math.PI + 0.1), 0.5));
    expect(Math.abs(h)).toBeCloseTo(Math.PI, 9);
  });
});
