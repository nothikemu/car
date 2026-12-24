import { describe, expect, test } from 'vitest';
import { FrameStats } from '../../src/core/frame-stats';

describe('FrameStats', () => {
  test('one slow frame in a hundred sets the 1% low', () => {
    const stats = new FrameStats(200);
    for (let i = 0; i < 99; i++) stats.push(10);
    stats.push(50);

    const s = stats.summary();
    expect(s.frames).toBe(100);
    expect(s.averageFps).toBeCloseTo(100000 / 1040, 6);
    expect(s.lowFps).toBeCloseTo(20, 9);
    expect(s.worstMs).toBe(50);
    expect(s.medianMs).toBe(10);
  });

  test('forgets the oldest frames once full', () => {
    const stats = new FrameStats(3);
    for (const ms of [100, 10, 20, 30]) stats.push(ms);
    const s = stats.summary();
    expect(s.frames).toBe(3);
    expect(s.worstMs).toBe(30);
    expect(stats.recent(2)).toEqual([20, 30]);
  });

  test('an empty record reports zeros instead of infinities', () => {
    expect(new FrameStats(10).summary()).toEqual({
      frames: 0,
      averageFps: 0,
      lowFps: 0,
      medianMs: 0,
      worstMs: 0,
    });
  });

  test('clear starts over', () => {
    const stats = new FrameStats(10);
    stats.push(10);
    stats.clear();
    expect(stats.summary().frames).toBe(0);
  });
});
