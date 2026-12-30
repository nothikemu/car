import { clamp, headingOf } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';
import { byId } from './dom';
import type { MapView, PaperMap } from './paper-map';

/** Something on the map that the player can go to. */
export interface Stop {
  id: string;
  name: string;
  kind: 'place' | 'race' | 'drift' | 'speed';
  x: number;
  z: number;
  about: string;
  /** Short facts below the text, such as a length or a best time. */
  facts: string[];
  /** What the main button says. */
  action: string;
  /** The way of a race. */
  path?: Path2D;
}

const NEAREST = 0.62;

/** The whole island on paper, with everything there is to do. Pick something, then go there. */
export class MapScreen {
  private readonly screen = byId('map');
  private readonly paper = byId<HTMLCanvasElement>('map-paper');
  private readonly pins = byId('map-pins');
  private readonly list = byId('map-list');
  private readonly go = byId<HTMLButtonElement>('map-go');
  private readonly view: MapView = { x: 0, z: 0, scale: 0.1, turn: 0 };
  private readonly marks = new Map<string, { stop: Stop; pin: HTMLButtonElement; row: HTMLButtonElement }>();
  private picked: Stop | null = null;
  private car: VehicleState | null = null;

  constructor(
    private readonly map: PaperMap,
    private readonly actions: { go(stop: Stop): void; close(): void },
  ) {
    byId('map-close').addEventListener('click', actions.close);
    this.go.addEventListener('click', () => this.picked && actions.go(this.picked));
    new ResizeObserver(() => this.visible && this.draw()).observe(this.screen);
    this.listenToMouse();
  }

  get visible(): boolean {
    return !this.screen.hidden;
  }

  open(stops: readonly Stop[], car: VehicleState, credits: number): void {
    this.car = car;
    byId('map-credits').textContent = `${credits.toLocaleString('en-US')} credits`;
    this.screen.hidden = false;
    this.show(stops);
    this.fit();
    this.pick(this.picked ? this.picked.id : stops[0]!.id);
    this.marks.get(this.picked!.id)?.row.focus({ preventScroll: true });
  }

  hide(): void {
    this.screen.hidden = true;
  }

  /** Fills the list and puts a pin on the map for each stop. */
  private show(stops: readonly Stop[]): void {
    this.marks.clear();
    this.pins.replaceChildren();
    this.list.replaceChildren();
    const groups: [string, Stop['kind'][]][] = [['Races', ['race']], ['Drift zones', ['drift']], ['Speed traps', ['speed']], ['Places', ['place']]];
    for (const [title, kinds] of groups) {
      const inside = stops.filter((stop) => kinds.includes(stop.kind));
      if (inside.length === 0) continue;
      if (inside.length < stops.length) this.list.append(Object.assign(document.createElement('h3'), { textContent: title }));
      for (const stop of inside) {
        const row = Object.assign(document.createElement('button'), { textContent: stop.name, className: `stop ${stop.kind}` });
        const pin = Object.assign(document.createElement('button'), { className: `pin ${stop.kind}`, title: stop.name, tabIndex: -1 });
        pin.append(Object.assign(document.createElement('span'), { textContent: stop.name }));
        for (const button of [row, pin]) {
          button.addEventListener('click', () => this.pick(stop.id));
          button.addEventListener('dblclick', () => this.actions.go(stop));
          button.addEventListener('pointerenter', () => pin.classList.add('hint'));
          button.addEventListener('pointerleave', () => pin.classList.remove('hint'));
        }
        this.list.append(row);
        this.pins.append(pin);
        this.marks.set(stop.id, { stop, pin, row });
      }
    }
  }

  private pick(id: string): void {
    const mark = this.marks.get(id) ?? [...this.marks.values()][0]!;
    this.picked = mark.stop;
    for (const { stop, pin, row } of this.marks.values()) {
      const on = stop === mark.stop;
      pin.classList.toggle('picked', on);
      row.setAttribute('aria-pressed', String(on));
    }
    byId('map-name').textContent = mark.stop.name;
    byId('map-about').textContent = mark.stop.about;
    byId('map-facts').replaceChildren(...mark.stop.facts.map((fact) => Object.assign(document.createElement('li'), { textContent: fact })));
    this.go.textContent = mark.stop.action;
    this.draw();
  }

  /** The whole island, beside the panel. */
  private fit(): void {
    const { width, height, left } = this.room();
    this.view.scale = Math.min(width / 7900, height / 5500);
    this.view.x = 0 - left / 2 / this.view.scale;
    this.view.z = -60;
  }

  private room(): { width: number; height: number; left: number } {
    const { clientWidth, clientHeight } = this.screen;
    const panel = byId('map-panel').getBoundingClientRect();
    const beside = panel.width < clientWidth * 0.6 ? panel.right : 0;
    return { width: clientWidth - beside, height: clientHeight, left: beside };
  }

  private draw(): void {
    const { paper, view, car } = this;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const { clientWidth, clientHeight } = this.screen;
    paper.width = clientWidth * ratio;
    paper.height = clientHeight * ratio;
    const pen = paper.getContext('2d')!;
    const sharp = { ...view, scale: view.scale * ratio };
    this.map.draw(pen, sharp);
    if (this.picked?.path) this.map.way(pen, sharp, this.picked.path);
    this.map.label(pen, sharp, 13 * ratio);
    if (car) drawCar(pen, paper.width / 2 + (car.position.x - view.x) * sharp.scale, paper.height / 2 + (car.position.z - view.z) * sharp.scale, headingOf(car.orientation), 13 * ratio);
    for (const { stop, pin } of this.marks.values()) {
      pin.style.translate = `${clientWidth / 2 + (stop.x - view.x) * view.scale}px ${clientHeight / 2 + (stop.z - view.z) * view.scale}px`;
    }
  }

  private listenToMouse(): void {
    const { paper, view } = this;
    paper.addEventListener('pointerdown', (event) => paper.setPointerCapture(event.pointerId));
    paper.addEventListener('pointermove', (event) => {
      if (!paper.hasPointerCapture(event.pointerId)) return;
      view.x = clamp(view.x - event.movementX / view.scale, -4000, 4000);
      view.z = clamp(view.z - event.movementY / view.scale, -3400, 3400);
      this.draw();
    });
    paper.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const { clientWidth, clientHeight } = this.screen;
        const [dx, dy] = [event.clientX - clientWidth / 2, event.clientY - clientHeight / 2];
        const next = clamp(view.scale * Math.exp(-event.deltaY * 0.0015), 0.08, NEAREST);
        // The spot under the pointer stays where it is.
        view.x += dx / view.scale - dx / next;
        view.z += dy / view.scale - dy / next;
        view.scale = next;
        this.draw();
      },
      { passive: false },
    );
  }
}

/** An arrow for the car, pointing the way it does. Zero is up the page. */
export function drawCar(pen: CanvasRenderingContext2D, x: number, y: number, heading: number, size: number, color = '#0b3f87'): void {
  pen.save();
  pen.translate(x, y);
  pen.rotate(-heading);
  pen.beginPath();
  pen.moveTo(0, -size);
  pen.lineTo(size * 0.72, size * 0.8);
  pen.lineTo(0, size * 0.42);
  pen.lineTo(-size * 0.72, size * 0.8);
  pen.closePath();
  pen.lineWidth = size * 0.32;
  pen.lineJoin = 'round';
  pen.strokeStyle = '#ffffff';
  pen.stroke();
  pen.fillStyle = color;
  pen.fill();
  pen.restore();
}
