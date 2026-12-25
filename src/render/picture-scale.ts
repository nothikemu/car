export type Detail = 'high' | 'medium' | 'low';

/**
 * What each level of detail draws: share of the grass, how far trees stay models and how far they are seen at all as
 * shares of the full distances, and frames per mirror picture.
 */
export const DETAILS: Record<Detail, { grass: number; trees: number; forest: number; mirrors: number }> = {
  high: { grass: 1, trees: 1, forest: 1, mirrors: 1 },
  medium: { grass: 0.55, trees: 0.72, forest: 0.8, mirrors: 2 },
  low: { grass: 0.2, trees: 0.45, forest: 0.55, mirrors: 3 },
};

/** From the full picture down: size as a share of the full width and height, and detail. */
const STEPS: readonly (readonly [size: number, detail: Detail])[] = [
  [1, 'high'],
  [0.9, 'high'],
  [0.9, 'medium'],
  [0.8, 'medium'],
  [0.72, 'medium'],
  [0.72, 'low'],
  [0.62, 'low'],
  [0.5, 'low'],
];
/** Judged on the typical frame of this many, so a single hiccup means nothing. */
const FRAMES = 40;
/** Longer than this and a 60 Hz screen is missing frames. */
const TOO_SLOW = 18.6;
/** Way beyond: go down two sizes at once. */
const FAR_TOO_SLOW = 30;
const SMOOTH = 17.4;
/** Seconds of smooth running before a larger size is tried, and how much longer after each failed try. */
const PATIENCE = 8;
const LONGER = 3;
/** A larger size that fails within this many seconds was too much. */
const TRIAL = 4;

/**
 * Finds the largest and richest picture the graphics card can draw smoothly. A browser only tells how long frames took, not how much
 * time was left, so the only way to know whether a larger size would do is to try it now and then.
 */
export class PictureScale {
  static readonly SMALLEST = STEPS.at(-1)![0];

  private step = 0;
  private readonly times: number[] = [];
  private smoothFor = 0;
  private patience = PATIENCE;
  /** Seconds since a larger size was tried, or null when not on trial. */
  private trial: number | null = null;

  get value(): number {
    return STEPS[this.step]![0];
  }

  get detail(): Detail {
    return STEPS[this.step]![1];
  }

  /** Call once per frame with its length. Returns whether the size changed. */
  update(frameMs: number): boolean {
    if (this.trial !== null && (this.trial += frameMs / 1000) > TRIAL) this.trial = null;
    this.times.push(frameMs);
    if (this.times.length < FRAMES) return false;
    const seconds = this.times.reduce((a, b) => a + b, 0) / 1000;
    const typical = this.times.sort((a, b) => a - b)[FRAMES / 2]!;
    this.times.length = 0;

    if (typical > TOO_SLOW) {
      this.smoothFor = 0;
      if (this.trial !== null) {
        // The larger size did not work out. Go back and wait much longer before the next try.
        this.patience *= LONGER;
        this.trial = null;
        return this.go(this.step + 1);
      }
      return this.go(this.step + (typical > FAR_TOO_SLOW ? 2 : 1));
    }
    this.smoothFor = typical < SMOOTH ? this.smoothFor + seconds : 0;
    if (this.smoothFor > this.patience && this.step > 0) {
      this.smoothFor = 0;
      this.trial = 0;
      return this.go(this.step - 1);
    }
    return false;
  }

  private go(step: number): boolean {
    const next = Math.min(Math.max(step, 0), STEPS.length - 1);
    const changed = next !== this.step;
    this.step = next;
    return changed;
  }
}
