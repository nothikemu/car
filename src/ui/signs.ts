import { MILE } from '../core/math';
import type { BenchmarkResult } from './benchmark';
import { byId } from './dom';

/** The green sign shown before driving. Its buttons wake up once everything has loaded. */
export class StartSign {
  private readonly sign = byId('start');
  private readonly drive = byId<HTMLButtonElement>('drive');
  private readonly map = byId<HTMLButtonElement>('pick-place');
  private readonly garage = byId<HTMLButtonElement>('pick-car');
  private readonly measure = byId<HTMLButtonElement>('measure');

  constructor(onDrive: () => void, onMap: () => void, onGarage: () => void, onBenchmark: () => void) {
    this.drive.addEventListener('click', onDrive);
    this.map.addEventListener('click', onMap);
    this.garage.addEventListener('click', onGarage);
    this.measure.addEventListener('click', onBenchmark);
  }

  get visible(): boolean {
    return !this.sign.hidden;
  }

  loading(share: number): void {
    this.drive.textContent = `Loading ${Math.round(share * 100)}%`;
  }

  /** Everything has loaded. `roadLength` is in meters. */
  ready(roadLength: number): void {
    byId('distance').textContent = `${(roadLength / MILE).toFixed(1)} mi of road`;
    this.drive.textContent = 'Start driving';
    this.drive.disabled = this.map.disabled = this.garage.disabled = this.measure.disabled = false;
    // A page embedded in another one may not take the focus before it has been clicked.
    if (window.self === window.top) this.drive.focus({ preventScroll: true });
  }

  show(): void {
    this.sign.hidden = false;
  }

  hide(): void {
    this.sign.hidden = true;
  }
}

export interface Machine {
  backend: string;
  width: number;
  height: number;
  graphicsCard: string;
}

/** The blue sign with benchmark results. */
export class ResultSign {
  private readonly sign = byId('result');
  private readonly copy = byId<HTMLButtonElement>('copy');
  private text = '';

  constructor(onDrive: () => void, onAgain: () => void) {
    byId('resume').addEventListener('click', onDrive);
    byId('again').addEventListener('click', onAgain);
    this.copy.addEventListener('click', () => void this.copyText());
  }

  get visible(): boolean {
    return !this.sign.hidden;
  }

  show(result: BenchmarkResult, machine: Machine): void {
    const rows: [string, string][] = [
      ['Average', `${result.averageFps.toFixed(1)} fps`],
      ['Slowest 1% of frames', `${result.lowFps.toFixed(1)} fps`],
      ['Longest frame', `${result.worstMs.toFixed(1)} ms`],
    ];
    if (result.gpuMs !== null) rows.push(['Graphics card, per frame', `${result.gpuMs.toFixed(1)} ms`]);
    const where = `${machine.backend}, ${machine.width} × ${machine.height}, ${machine.graphicsCard}`;

    const title = result.held60 ? 'Held 60 fps' : 'Did not hold 60 fps';
    byId('result-title').textContent = title;
    const figures = byId('result-figures');
    figures.replaceChildren(
      ...rows.flatMap(([name, value]) => [element('dt', name), element('dd', value)]),
      Object.assign(element('dd', where), { className: 'wide' }),
    );

    this.text = [`Driving sim benchmark, from the driver's seat: ${title}`, ...rows.map(([name, value]) => `${name}: ${value}`), where].join('\n');
    this.copy.textContent = 'Copy result';
    this.sign.hidden = false;
    byId('resume').focus({ preventScroll: true });
  }

  hide(): void {
    this.sign.hidden = true;
  }

  private async copyText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.text);
      this.copy.textContent = 'Copied';
    } catch {
      // Some embedded pages may not touch the clipboard. Select the figures so the keyboard shortcut works.
      getSelection()?.selectAllChildren(byId('result-figures'));
      this.copy.textContent = 'Press Ctrl+C to copy';
    }
  }
}

/** The yellow sign for problems the player can do something about. */
export function showTrouble(title: string, text: string): void {
  for (const id of ['start', 'result', 'readout', 'progress', 'hud', 'map']) byId(id).hidden = true;
  byId('trouble-title').textContent = title;
  byId('trouble-text').textContent = text;
  byId('trouble').hidden = false;
  byId('reload').addEventListener('click', () => location.reload(), { once: true });
  byId('reload').focus({ preventScroll: true });
}

function element(tag: string, text: string): HTMLElement {
  return Object.assign(document.createElement(tag), { textContent: text });
}
