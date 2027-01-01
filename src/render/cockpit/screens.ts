import { CanvasTexture, SRGBColorSpace, type Texture } from 'three/webgpu';
import { MILE, MPH, headingOf, smoothstep } from '../../core/math';
import type { VehicleState } from '../../sim/vehicle-state';
import type { Land } from '../../world/island/land';
import type { Road } from '../../world/island/road';
import { FONT, blank, drawSymbol, write } from './faces';

type Pen = CanvasRenderingContext2D;

const IVORY = '#f3ead8';
const DIM = '#8d8578';
const AMBER = '#ff8b34';
const RED = '#ff3a1c';
const PANEL = '#0b0c0e';

const MODES: Record<VehicleState['mode'], string> = { automatic: 'AUTO', paddles: 'PADDLES', manual: 'MANUAL', clutch: 'CLUTCH' };

/** What the round display warns about, worst first. */
export function warningFor(state: VehicleState): string | null {
  if (state.health <= 0) return 'ENGINE FAILED';
  if (!state.running && !state.cranking) return 'ENGINE OFF';
  if (state.oilPressure < 0.7 && state.running) return 'OIL PRESSURE';
  if (state.coolant > 118) return 'ENGINE HOT';
  if (state.oil > 145) return 'OIL HOT';
  if (state.health < 0.85) return 'CHECK ENGINE';
  if (state.refused) return 'SHIFT REFUSED';
  if (state.fuel < 0.12) return 'LOW FUEL';
  return null;
}

/** Tire pressure in psi: 33 cold, a little more as the tires warm up with speed. */
export function tirePressures(state: VehicleState): [number, number, number, number] {
  const warm = Math.min(state.trip / 8000, 1) * 3.4;
  return [33 + warm, 33 + warm * 0.94, 31 + warm * 1.1, 31 + warm * 1.06];
}

/** The two live displays. They redraw a few times a second, as real ones do. */
export class Screens {
  readonly main: Texture;
  readonly round: Texture;
  /** Time of day on the clock. */
  hour = 12;
  /** Where the engine's revs end, in rpm. */
  redline = 7500;
  /** What the radio plays, and how far into it, or null. */
  radio: { station: string; dial: string; song: string; share: number } | null = null;
  private readonly mainPen: Pen;
  private readonly roundPen: Pen;
  /** Every road as a line to draw, with the box it fits in. */
  private readonly lines: { road: Road; path: Path2D; box: [number, number, number, number] }[] = [];
  private place = '';
  private mainAge = Infinity;
  private roundAge = Infinity;
  private shownGear = '';

  constructor(
    private readonly land: Land,
    anisotropy: number,
  ) {
    const screen = (width: number, height: number) => {
      const { canvas, pen } = blank(width, height);
      const picture = new CanvasTexture(canvas);
      picture.colorSpace = SRGBColorSpace;
      picture.anisotropy = anisotropy;
      return { picture, pen };
    };
    const main = screen(1152, 384);
    const round = screen(512, 512);
    [this.main, this.mainPen, this.round, this.roundPen] = [main.picture, main.pen, round.picture, round.pen];
    // Tests have no canvas to draw on.
    if (typeof Path2D === 'undefined') return;
    for (const road of land.roads) {
      const path = new Path2D();
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let s = 0; s <= road.length; s += 12) {
        const { x, z } = road.pointAt(s);
        path.lineTo(x, z);
        [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], z), Math.max(box[2], x), Math.max(box[3], z)];
      }
      if (road.record.closed) path.closePath();
      this.lines.push({ road, path, box });
    }
  }

  /** `awake` is how long the dash has been on, in seconds. For the first moments the screens greet the driver. */
  update(dt: number, state: VehicleState, awake: number): void {
    if (awake < BOOT) {
      drawBoot(this.mainPen, awake, this.hour, () => this.drawMain(state));
      drawBoot(this.roundPen, awake, this.hour, () => drawRound(this.roundPen, state, gearName(state), this.redline));
      this.main.needsUpdate = this.round.needsUpdate = true;
      return;
    }
    const gear = gearName(state);
    this.mainAge += dt;
    this.roundAge += dt;
    // Only one of them per frame, so the work never piles up.
    if (this.roundAge > 0.07 || gear !== this.shownGear) {
      this.shownGear = gear;
      this.roundAge = 0;
      drawRound(this.roundPen, state, gear, this.redline);
      this.round.needsUpdate = true;
    } else if (this.mainAge > 0.12) {
      this.mainAge = 0;
      this.drawMain(state);
      this.main.needsUpdate = true;
    }
  }

  private drawMain(state: VehicleState): void {
    const pen = this.mainPen;
    const { width, height } = pen.canvas;
    pen.fillStyle = '#050607';
    pen.fillRect(0, 0, width, height);

    // Map on the left, turned so that ahead is up.
    const split = 660;
    pen.save();
    pen.beginPath();
    pen.rect(0, 0, split, height);
    pen.clip();
    pen.fillStyle = '#0c1a22';
    pen.fillRect(0, 0, split, height);
    pen.translate(split / 2, height * 0.68);
    const scale = 0.32;
    pen.rotate(headingOf(state.orientation));
    pen.scale(scale, scale);
    pen.translate(-state.position.x, -state.position.z);
    this.drawLand(pen, state, split / scale);
    this.drawRoads(pen, state, split / scale);
    pen.restore();

    // The car.
    pen.save();
    pen.translate(split / 2, height * 0.68);
    pen.fillStyle = 'rgba(255,139,52,0.18)';
    pen.beginPath();
    pen.arc(0, 0, 34, 0, Math.PI * 2);
    pen.fill();
    pen.beginPath();
    pen.moveTo(0, -20);
    pen.lineTo(14, 16);
    pen.lineTo(0, 8);
    pen.lineTo(-14, 16);
    pen.closePath();
    pen.fillStyle = AMBER;
    pen.strokeStyle = '#1a0d05';
    pen.lineWidth = 3;
    pen.fill();
    pen.stroke();
    pen.restore();

    const fade = pen.createLinearGradient(split - 60, 0, split, 0);
    fade.addColorStop(0, 'rgba(5,6,7,0)');
    fade.addColorStop(1, '#050607');
    pen.fillStyle = fade;
    pen.fillRect(split - 60, 0, 60, height);

    // The road it is on, and how high up.
    const { x, y, z } = state.position;
    const hit = this.land.nearestRoad(x, z, 12);
    if (hit) this.place = hit.road.record.name;
    pen.fillStyle = 'rgba(5,6,7,0.78)';
    pen.beginPath();
    pen.roundRect(22, 22, 270, 74, 12);
    pen.fill();
    text(pen, this.place, 42, 58, 28, IVORY, 'left', 700);
    text(pen, `${Math.round(y * 3.281).toLocaleString('en-US')} ft`, 42, 84, 18, DIM, 'left');

    // Speed, clock and what is playing on the right.
    const left = split + 34;
    text(pen, Math.abs(state.speed / MPH).toFixed(0), left - 4, 130, 132, IVORY, 'left', 600);
    text(pen, 'mph', left + 252, 130, 30, DIM, 'left');
    const minutes = Math.floor((this.hour % 24) * 60);
    text(pen, `${((Math.floor(minutes / 60) + 11) % 12) + 1}:${String(minutes % 60).padStart(2, '0')}`, width - 34, 62, 38, IVORY, 'right', 600);
    text(pen, '64°F', width - 34, 96, 24, DIM, 'right');

    pen.fillStyle = PANEL;
    pen.beginPath();
    pen.roundRect(left - 10, 168, width - left - 14, 190, 16);
    pen.fill();
    const cover = pen.createLinearGradient(left + 10, 188, left + 150, 338);
    cover.addColorStop(0, '#d8601c');
    cover.addColorStop(0.55, '#6b2436');
    cover.addColorStop(1, '#141a2c');
    pen.fillStyle = cover;
    pen.beginPath();
    pen.roundRect(left + 10, 188, 150, 150, 8);
    pen.fill();
    pen.fillStyle = 'rgba(255,220,170,0.9)';
    pen.beginPath();
    pen.arc(left + 85, 274, 30, Math.PI, 0);
    pen.fill();
    pen.fillRect(left + 24, 280, 122, 3);
    pen.fillRect(left + 40, 292, 90, 3);
    pen.fillRect(left + 58, 304, 54, 3);
    const { radio } = this;
    text(pen, radio ? `${radio.dial} FM` : 'Radio', left + 186, 218, 24, radio ? AMBER : DIM, 'left', 700);
    text(pen, radio?.song ?? 'Off', left + 186, 258, 32, radio ? IVORY : DIM, 'left', 650);
    text(pen, radio?.station ?? '', left + 186, 290, 23, DIM, 'left');
    if (!radio) return;
    pen.fillStyle = '#2a2925';
    pen.fillRect(left + 186, 316, width - left - 244, 5);
    pen.fillStyle = IVORY;
    pen.fillRect(left + 186, 316, (width - left - 244) * radio.share, 5);
  }

  /** Land against sea, darker where it is wooded, in coarse squares. */
  private drawLand(pen: Pen, state: VehicleState, reach: number): void {
    const { x, z } = state.position;
    const step = 64;
    for (let i = Math.floor((x - reach) / step); i <= (x + reach) / step; i++) {
      for (let j = Math.floor((z - reach) / step); j <= (z + reach) / step; j++) {
        const [cx, cz] = [(i + 0.5) * step, (j + 0.5) * step];
        const { n, cell, heights } = this.land.data.land;
        const height = heights[(Math.floor(cz / cell) + n / 2) * n + Math.floor(cx / cell) + n / 2] ?? -1;
        if (height < 0.4) continue;
        const woods = this.land.woodsAt(cx, cz);
        const light = 17 + Math.min(height / 30, 16);
        pen.fillStyle = `rgb(${light - woods * 6},${light + 5 - woods * 3},${light - 3 - woods * 5})`;
        pen.fillRect(i * step - 0.5, j * step - 0.5, step + 1, step + 1);
      }
    }
  }

  private drawRoads(pen: Pen, state: VehicleState, reach: number): void {
    const { x, z } = state.position;
    pen.lineJoin = pen.lineCap = 'round';
    const near = this.lines.filter(({ box }) => box[0] < x + reach && box[2] > x - reach && box[1] < z + reach && box[3] > z - reach);
    const wide: Record<Road['kind'], number> = { highway: 26, coast: 19, pass: 16, lane: 13, street: 12, dirt: 11, runway: 44 };
    for (const [grow, edge] of [[9, true], [0, false]] as const) {
      for (const { road, path } of near) {
        pen.lineWidth = wide[road.kind] + grow;
        pen.strokeStyle = edge ? '#07090a' : road.kind === 'dirt' ? '#94714a' : road.kind === 'highway' ? '#f0c667' : '#d9d2c3';
        pen.stroke(path);
      }
    }
  }
}

export function gearName({ gear, mode, shift }: VehicleState): string {
  const shown = shift.active ? shift.to : gear;
  if (shown < 0) return 'R';
  if (shown === 0) return 'N';
  return mode === 'automatic' ? `D${shown}` : String(shown);
}

/** Seconds until the screens show what they are there for, and when they start to. */
const BOOT = 1.8;
const REVEAL = 1.35;

/** The maker's sign draws itself, says hello on the big screen, and gives way to `reveal`. */
function drawBoot(pen: Pen, awake: number, hour: number, reveal: () => void): void {
  const { width, height } = pen.canvas;
  pen.setTransform(1, 0, 0, 1, 0, 0);
  if (awake > REVEAL) {
    reveal();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = `rgba(5,6,7,${1 - smoothstep(REVEAL, BOOT, awake)})`;
    pen.fillRect(0, 0, width, height);
    return;
  }
  pen.fillStyle = '#050607';
  pen.fillRect(0, 0, width, height);
  if (awake < 0) return;

  const wide = width > height;
  pen.translate(width / 2, wide ? 150 : height / 2);
  pen.globalAlpha = 1 - smoothstep(REVEAL - 0.2, REVEAL, awake);
  pen.strokeStyle = pen.fillStyle = IVORY;
  pen.lineWidth = 8;
  const around = smoothstep(0.1, 0.65, awake) * Math.PI * 2;
  pen.beginPath();
  pen.arc(0, 0, 74, -Math.PI / 2, -Math.PI / 2 + around);
  pen.stroke();
  const bar = 84 * smoothstep(0.45, 0.75, awake);
  pen.fillRect(-bar / 2, -5, bar, 10);
  if (wide) {
    pen.globalAlpha *= smoothstep(0.6, 0.85, awake);
    write(pen, greeting(Math.floor(hour)), 0, 142, 44, IVORY, 0.5, 600);
  }
  pen.globalAlpha = 1;
}

export function greeting(hour: number): string {
  return hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon';
}

function drawRound(pen: Pen, state: VehicleState, gear: string, redline: number): void {
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.fillStyle = '#030303';
  pen.fillRect(0, 0, 512, 512);
  pen.translate(256, 256);

  const warning = warningFor(state);
  const color = warning ? (warning === 'LOW FUEL' || warning === 'CHECK ENGINE' || warning === 'SHIFT REFUSED' ? AMBER : RED) : DIM;
  write(pen, warning ?? MODES[state.mode], 0, -168, warning ? 34 : 30, color, 2.5, 700);

  // The gear, big enough to read without looking.
  const hot = state.rpm > redline - 500;
  write(pen, gear, 0, -48, gear.length > 1 ? 172 : 200, hot ? RED : IVORY, 0, 600);
  write(pen, `${Math.abs(state.speed / MPH).toFixed(0)}`, -16, 74, 74, IVORY, 0, 600);
  text(pen, 'mph', 38 + 10 * String(Math.round(Math.abs(state.speed / MPH))).length, 98, 26, DIM, 'left');

  const [fl, fr, rl, rr] = tirePressures(state).map((p) => p.toFixed(0));
  for (const [value, x, y] of [[fl, -196, -34], [rl, -196, 30], [fr, 196, -34], [rr, 196, 30]] as const) write(pen, value!, x, y, 36, IVORY, 0, 600);
  drawSymbol(pen, 'tire', -196, 84, 34, DIM);
  drawSymbol(pen, 'tire', 196, 84, 34, DIM);

  pen.strokeStyle = '#2b2824';
  pen.lineWidth = 3;
  pen.beginPath();
  pen.moveTo(-120, 126);
  pen.lineTo(120, 126);
  pen.stroke();
  write(pen, `${(state.trip / MILE).toFixed(1)} mi`, 0, 164, 40, IVORY, 0, 600);
  write(pen, 'TRIP', 0, 204, 24, DIM, 2, 600);
}

function text(pen: Pen, value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign, weight = 500): void {
  pen.font = `${weight} ${size}px ${FONT}`;
  pen.letterSpacing = '0px';
  pen.textAlign = align;
  pen.textBaseline = 'alphabetic';
  pen.fillStyle = color;
  pen.fillText(value, x, y);
}
