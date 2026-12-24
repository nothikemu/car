import { FrameStats, type FrameSummary } from '../core/frame-stats';

export interface BenchmarkResult extends FrameSummary {
  held60: boolean;
  /** Median time the graphics card spent on a frame, or null where the browser cannot measure it. */
  gpuMs: number | null;
}

const WARM_UP_MS = 2000;
const MEASURED_MS = 20000;
/** Room for a full run at 500 fps. */
const CAPACITY = 10000;

/** Times a fixed stretch of driving. The first two seconds are left out: shaders are still compiling. */
export class Benchmark {
  running = false;

  private elapsed = 0;
  private readonly frames = new FrameStats(CAPACITY);
  private readonly gpu = new FrameStats(CAPACITY);

  /** Share of the run that is done, from 0 to 1. */
  get progress(): number {
    return Math.min(this.elapsed / (WARM_UP_MS + MEASURED_MS), 1);
  }

  start(): void {
    this.running = true;
    this.elapsed = 0;
    this.frames.clear();
    this.gpu.clear();
  }

  cancel(): void {
    this.running = false;
  }

  /** Records what the graphics card needed for one frame. Results arrive a few frames late, which is fine. */
  addGpuTime(ms: number): void {
    if (this.running && this.elapsed >= WARM_UP_MS) this.gpu.push(ms);
  }

  /** Call once per frame. Returns the result on the last frame of the run, and null before that. */
  update(frameMs: number): BenchmarkResult | null {
    if (!this.running) return null;
    // Rounding must not cost or add a frame when frame times add up to exactly the length of a phase.
    const measured = this.elapsed >= WARM_UP_MS - 1e-6;
    this.elapsed += frameMs;
    if (measured) this.frames.push(frameMs);
    if (this.elapsed < WARM_UP_MS + MEASURED_MS - 1e-6) return null;

    this.running = false;
    const summary = this.frames.summary();
    const gpu = this.gpu.summary();
    return {
      ...summary,
      held60: summary.averageFps >= 59 && summary.lowFps >= 50,
      gpuMs: gpu.frames > 0 ? gpu.medianMs : null,
    };
  }
}
