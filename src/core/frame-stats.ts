export interface FrameSummary {
  frames: number;
  averageFps: number;
  /** Frame rate during the slowest 1% of frames, which is what stutter feels like. */
  lowFps: number;
  medianMs: number;
  worstMs: number;
}

/** Remembers the most recent frame times. */
export class FrameStats {
  private readonly samples: Float64Array;
  private next = 0;
  private count = 0;

  constructor(readonly capacity: number) {
    this.samples = new Float64Array(capacity);
  }

  push(ms: number): void {
    this.samples[this.next] = ms;
    this.next = (this.next + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  clear(): void {
    this.next = 0;
    this.count = 0;
  }

  /** The last `n` frame times, oldest first. */
  recent(n = this.count): number[] {
    const size = Math.min(n, this.count);
    const out: number[] = [];
    for (let i = size; i > 0; i--) {
      out.push(this.samples[(this.next - i + this.capacity) % this.capacity]!);
    }
    return out;
  }

  summary(): FrameSummary {
    const n = this.count;
    if (n === 0) return { frames: 0, averageFps: 0, lowFps: 0, medianMs: 0, worstMs: 0 };

    const sorted = this.recent().sort((a, b) => b - a);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const slowest = sorted.slice(0, Math.ceil(n / 100));

    return {
      frames: n,
      averageFps: (1000 * n) / sum(sorted),
      lowFps: (1000 * slowest.length) / sum(slowest),
      medianMs: sorted[Math.floor(n / 2)]!,
      worstMs: sorted[0]!,
    };
  }
}
