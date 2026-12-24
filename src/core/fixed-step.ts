/**
 * Runs the simulation in equal steps whatever the frame rate.
 *
 * Each frame adds its time to an account and spends it in whole steps. What is left over is returned as a blend
 * factor, so the renderer can draw between the last two states instead of jumping from step to step.
 */
export class FixedStepClock {
  /** Steps run by the last `advance`. */
  stepsLastFrame = 0;
  /** Time thrown away because frames took longer than `maxFrame`. */
  droppedSeconds = 0;

  private pending = 0;

  constructor(
    readonly dt: number,
    /** A longer frame is cut to this, so a stall slows time down instead of replaying it in one burst. */
    readonly maxFrame = 0.1,
  ) {}

  /** Returns how far the picture lies between the previous state (0) and the current one (1). */
  advance(frameSeconds: number, step: (dt: number) => void): number {
    this.stepsLastFrame = 0;

    if (frameSeconds > 0) {
      const used = Math.min(frameSeconds, this.maxFrame);
      this.droppedSeconds += frameSeconds - used;
      this.pending += used;
    }

    // The tiny allowance keeps rounding from turning 100 steps into 99.
    while (this.pending >= this.dt * (1 - 1e-9)) {
      step(this.dt);
      this.pending -= this.dt;
      this.stepsLastFrame++;
    }

    if (this.pending < 0) this.pending = 0;
    return this.pending / this.dt;
  }
}
