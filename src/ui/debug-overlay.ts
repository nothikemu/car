import { FrameStats } from '../core/frame-stats';
import { MPH } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';
import { byId } from './dom';

export interface OverlayFacts {
  car: VehicleState;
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

const MODE_NAMES: Record<VehicleState['mode'], string> = {
  automatic: 'automatic',
  paddles: 'paddles',
  manual: 'manual',
  clutch: 'manual, own clutch',
};

function gearName(gear: number): string {
  return gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
}

function powertrain(car: VehicleState): string {
  const power = (car.torque * car.rpm * Math.PI) / 30 / 745.7;
  const flags = [!car.running && 'engine off', car.limiting && 'limiter', car.traction && 'traction control', car.health < 1 && `engine ${Math.round(car.health * 100)}%`];
  return [
    `${Math.abs(car.speed / MPH).toFixed(0)} mph   ${gearName(car.gear)}   ${car.rpm.toFixed(0)} rpm   ${MODE_NAMES[car.mode]}`,
    `${(car.torque / 1.356).toFixed(0)} lb-ft   ${power.toFixed(0)} hp   boost ${(car.boost * 14.5).toFixed(1)} psi`,
    `water ${car.coolant.toFixed(0)} °C   oil ${car.oil.toFixed(0)} °C   ${car.oilPressure.toFixed(1)} bar   fuel ${(car.fuel * 100).toFixed(0)}%`,
    flags.filter(Boolean).join('   '),
  ].join('\n');
}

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
    // The first frame has none before it, so no length either.
    if (frameMs === 0) return;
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
      `${facts.backend}, ${facts.width} × ${facts.height}, ${facts.stepsPerFrame} physics steps\n` +
      powertrain(facts.car);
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
