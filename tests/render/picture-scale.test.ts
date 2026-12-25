import { describe, expect, test } from 'vitest';
import { PictureScale } from '../../src/render/picture-scale';

/** A graphics card that needs `full` milliseconds at full size, less at a smaller one, on a 60 Hz screen. */
function run(scale: PictureScale, full: number, seconds: number): void {
  for (let t = 0; t < seconds; ) {
    const need = 2 + (full - 2) * scale.value ** 2 * { high: 1, medium: 0.82, low: 0.66 }[scale.detail];
    const frame = Math.max(1000 / 60, need);
    scale.update(frame);
    t += frame / 1000;
  }
}

describe('fitting the picture to the graphics card', () => {
  test('a fast card keeps every pixel', () => {
    const scale = new PictureScale();
    run(scale, 11, 30);
    expect(scale.value).toBe(1);
  });

  test('a slow card gets a smaller picture, just enough to run smoothly', () => {
    const scale = new PictureScale();
    run(scale, 28, 20);
    expect(scale.value).toBeLessThan(0.92);
    expect(scale.value).toBeGreaterThan(0.55);
    expect(scale.detail).not.toBe('high');
    const settled = scale.value;
    run(scale, 28, 20);
    expect(scale.value).toBe(settled);
  });

  test('never shrinks past half, however slow things are', () => {
    const scale = new PictureScale();
    run(scale, 400, 60);
    expect(scale.value).toBe(PictureScale.SMALLEST);
    expect(scale.detail).toBe('low');
  });

  test('one hiccup changes nothing', () => {
    const scale = new PictureScale();
    run(scale, 11, 3);
    scale.update(400);
    run(scale, 11, 3);
    expect(scale.value).toBe(1);
  });

  test('comes back up when the load goes away, and remembers what was too much', () => {
    const scale = new PictureScale();
    run(scale, 28, 12);
    const richness = () => scale.value * { high: 3, medium: 2, low: 1 }[scale.detail];
    const low = richness();
    run(scale, 10, 60);
    expect(richness()).toBeGreaterThan(low);
    let changes = 0;
    let last = scale.value;
    for (let i = 0; i < 40; i++) {
      run(scale, 17.5, 1);
      if (scale.value !== last) changes++;
      last = scale.value;
    }
    // It must not flip back and forth between two sizes.
    expect(changes).toBeLessThan(5);
  });
});
