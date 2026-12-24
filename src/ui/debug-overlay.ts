import { FrameStats } from '../core/frame-stats';
import { MPH } from '../core/math';
import { byId } from './dom';

export interface OverlayFacts {
  speed: number;
  stepsPerFrame: number;
  backend: string;
  width: number;
  height: number;
}

const BARS = 240;
/** Frame time at the top of the graph. */
const GRAPH_MS = 40;
const SIXTY_FPS_MS = 1000 / 60;
const TEXT_EVERY_MS = 250;

/** Frame rate, speed and a graph of recent frame times, for tuning. Each bar is one frame. */
export class DebugOverlay {
  private readonly panel = byId('readout');
  private readonly figures = byId('figures');
  private readonly graph = byId<HTMLCanvasElement>('graph');
  private readonly recent = new FrameStats(BARS);
  private readonly lately = new FrameStats(600);
  private gpuMs: number | null = null;
  private sinceText = Infinity;

  get visible(): boolean {
    return !this.panel.hidden;
  }

  toggle(show = !this.visible): void {
    this.panel.hidden = !show;
  }

  addGpuTime(ms: number): void {
    this.gpuMs = this.gpuMs === null ? ms : this.gpuMs + (ms - this.gpuMs) * 0.1;
  }

  update(frameMs: number, facts: OverlayFacts): void {
    this.recent.push(frameMs);
    this.lately.push(frameMs);
    this.sinceText += frameMs;
    if (!this.visible || this.sinceText < TEXT_EVERY_MS) return;
    this.sinceText = 0;

    const { averageFps } = this.recent.summary();
    const { lowFps } = this.lately.summary();
    const gpu = this.gpuMs === null ? '' : `   GPU ${this.gpuMs.toFixed(1)} ms`;
    this.figures.textContent =
      `${averageFps.toFixed(0)} fps   1% low ${lowFps.toFixed(0)}${gpu}\n` +
      `${Math.abs(facts.speed / MPH).toFixed(0)} mph   ${facts.stepsPerFrame} physics steps\n` +
      `${facts.backend}, ${facts.width} × ${facts.height}`;
    this.draw();
  }

  private draw(): void {
    const { width, height } = this.graph;
    const context = this.graph.getContext('2d')!;
    context.clearRect(0, 0, width, height);

    const frames = this.recent.recent();
    frames.forEach((ms, i) => {
      const bar = Math.max(1, Math.min(ms / GRAPH_MS, 1) * height);
      context.fillStyle = ms > SIXTY_FPS_MS * 1.9 ? '#ff5a3c' : ms > SIXTY_FPS_MS * 1.2 ? '#ffcc00' : '#ffffff';
      context.fillRect(width - frames.length + i, height - bar, 1, bar);
    });

    // Everything under this line is 60 fps or better.
    context.fillStyle = 'rgb(255 255 255 / 0.45)';
    context.fillRect(0, height - (SIXTY_FPS_MS / GRAPH_MS) * height, width, 1);
  }
}
