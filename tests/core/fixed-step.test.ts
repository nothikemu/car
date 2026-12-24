import { describe, expect, test } from 'vitest';
import { FixedStepClock } from '../../src/core/fixed-step';

/** Frame times that add up to `total` seconds. */
function framesOf(total: number, next: () => number): number[] {
  const frames: number[] = [];
  let sum = 0;
  while (sum < total) {
    const f = Math.min(next(), total - sum);
    frames.push(f);
    sum += f;
  }
  return frames;
}

let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const patterns: [string, () => number][] = [
  ['60 Hz', () => 1 / 60],
  ['144 Hz', () => 1 / 144],
  ['uneven frames', () => 0.002 + random() * 0.05],
];

describe('FixedStepClock', () => {
  test.each(patterns)('runs 1,000 steps for one second of %s', (_name, next) => {
    const clock = new FixedStepClock(0.001);
    let steps = 0;
    for (const f of framesOf(1, next)) clock.advance(f, () => steps++);
    expect(Math.abs(steps - 1000)).toBeLessThanOrEqual(1);
  });

  test.each(patterns)('blended motion covers exactly speed x frame time for %s', (_name, next) => {
    const speed = 90;
    const clock = new FixedStepClock(0.001);
    let [before, now] = [0, 0];
    let shown: number | undefined;

    for (const f of framesOf(2, next)) {
      const blend = clock.advance(f, (dt) => {
        before = now;
        now += speed * dt;
      });
      const position = before + (now - before) * blend;
      if (shown !== undefined) expect(position - shown).toBeCloseTo(speed * f, 9);
      shown = position;
    }
  });

  test('a five second stall runs a tenth of a second and drops the rest', () => {
    const clock = new FixedStepClock(0.001, 0.1);
    let steps = 0;
    clock.advance(5, () => steps++);
    expect(steps).toBe(100);
    expect(clock.stepsLastFrame).toBe(100);
    expect(clock.droppedSeconds).toBeCloseTo(4.9, 9);
  });

  test('ignores a frame time that is negative or not a number', () => {
    const clock = new FixedStepClock(0.001);
    let steps = 0;
    expect(clock.advance(-1, () => steps++)).toBe(0);
    expect(clock.advance(NaN, () => steps++)).toBe(0);
    expect(steps).toBe(0);
  });
});
