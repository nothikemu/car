import { CanvasTexture, SRGBColorSpace, type Texture } from 'three/webgpu';
import { MILE, MPH, headingOf, smoothstep } from '../../core/math';
import type { VehicleState } from '../../sim/vehicle-state';
import type { RoadPath } from '../../world/road-path';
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
  private readonly mainPen: Pen;
  private readonly roundPen: Pen;
  private readonly road: { x: number; z: number }[] = [];
  private mainAge = Infinity;
  private roundAge = Infinity;
  private shownGear = '';

  constructor(
    private readonly highway: RoadPath,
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
    for (let s = 0; s < highway.length; s += 25) {
      const { x, z } = highway.pointAt(s);
      this.road.push({ x, z });
    }
  }

  /** `awake` is how long the dash has been on, in seconds. For the first moments the screens greet the driver. */
  update(dt: number, state: VehicleState, awake: number): void {
    if (awake < BOOT) {
      drawBoot(this.mainPen, awake, () => this.drawMain(state));
      drawBoot(this.roundPen, awake, () => drawRound(this.roundPen, state, gearName(state)));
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
      drawRound(this.roundPen, state, gear);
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
    pen.fillStyle = '#10130f';
    pen.fillRect(0, 0, split, height);
    pen.translate(split / 2, height * 0.68);
    const scale = 0.24;
    pen.rotate(headingOf(state.orientation));
    pen.scale(scale, scale);
    pen.translate(-state.position.x, -state.position.z);
    this.drawLand(pen, state, split / scale);
    this.drawRoad(pen, 34, '#3a3d3c');
    this.drawRoad(pen, 22, '#d9d2c3');
    this.drawRoute(pen, state);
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

    // Distance around the loop.
    const { s } = this.highway.project(state.position.x, state.position.z);
    pen.fillStyle = 'rgba(5,6,7,0.78)';
    pen.beginPath();
    pen.roundRect(22, 22, 190, 74, 12);
    pen.fill();
    text(pen, `${((this.highway.length - s) / MILE).toFixed(1)} mi`, 42, 60, 34, IVORY, 'left', 700);
    text(pen, 'to the start', 42, 84, 18, DIM, 'left');

    // Speed, clock and what is playing on the right.
    const left = split + 34;
    text(pen, Math.abs(state.speed / MPH).toFixed(0), left - 4, 130, 132, IVORY, 'left', 600);
    text(pen, 'mph', left + 252, 130, 30, DIM, 'left');
    const now = new Date();
    text(pen, `${((now.getHours() + 11) % 12) + 1}:${String(now.getMinutes()).padStart(2, '0')}`, width - 34, 62, 38, IVORY, 'right', 600);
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
    text(pen, '98.4 FM', left + 186, 218, 24, AMBER, 'left', 700);
    text(pen, 'Last Light', left + 186, 258, 32, IVORY, 'left', 650);
    text(pen, 'The Long Straight', left + 186, 290, 23, DIM, 'left');
    pen.fillStyle = '#2a2925';
    pen.fillRect(left + 186, 316, width - left - 244, 5);
    pen.fillStyle = IVORY;
    pen.fillRect(left + 186, 316, (width - left - 244) * ((now.getTime() / 1000 / 214) % 1), 5);
  }

  /** Faint field edges, so the map has something to move past. */
  private drawLand(pen: Pen, state: VehicleState, reach: number): void {
    const { x, z } = state.position;
    const step = 420;
    pen.strokeStyle = '#1d231b';
    pen.lineWidth = 9;
    pen.beginPath();
    for (let i = Math.floor((x - reach) / step); i <= (x + reach) / step; i++) {
      for (let j = Math.floor((z - reach) / step); j <= (z + reach) / step; j++) {
        const wobble = (a: number, b: number) => (Math.sin(a * 127.1 + b * 311.7) * 43758.5453) % 1;
        const at = (a: number, b: number): [number, number] => [(a + 0.35 * wobble(a, b)) * step, (b + 0.35 * wobble(b, a + 7)) * step];
        if (wobble(i + 3, j) > -0.35) {
          pen.moveTo(...at(i, j));
          pen.lineTo(...at(i + 1, j));
        }
        if (wobble(i, j + 5) > -0.2) {
          pen.moveTo(...at(i, j));
          pen.lineTo(...at(i, j + 1));
        }
      }
    }
    pen.stroke();
  }

  private drawRoad(pen: Pen, width: number, color: string): void {
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.lineJoin = pen.lineCap = 'round';
    pen.beginPath();
    for (const { x, z } of this.road) pen.lineTo(x, z);
    pen.closePath();
    pen.stroke();
  }

  private drawRoute(pen: Pen, state: VehicleState): void {
    const { s } = this.highway.project(state.position.x, state.position.z);
    pen.strokeStyle = AMBER;
    pen.lineWidth = 24;
    pen.beginPath();
    pen.moveTo(state.position.x, state.position.z);
    const first = Math.ceil(s / 25);
    for (let i = first; i < first + 70; i++) {
      const { x, z } = this.road[i % this.road.length]!;
      pen.lineTo(x, z);
    }
    pen.stroke();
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
function drawBoot(pen: Pen, awake: number, reveal: () => void): void {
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
    write(pen, greeting(new Date().getHours()), 0, 142, 44, IVORY, 0.5, 600);
  }
  pen.globalAlpha = 1;
}

export function greeting(hour: number): string {
  return hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon';
}

function drawRound(pen: Pen, state: VehicleState, gear: string): void {
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.fillStyle = '#030303';
  pen.fillRect(0, 0, 512, 512);
  pen.translate(256, 256);

  const warning = warningFor(state);
  const color = warning ? (warning === 'LOW FUEL' || warning === 'CHECK ENGINE' || warning === 'SHIFT REFUSED' ? AMBER : RED) : DIM;
  write(pen, warning ?? MODES[state.mode], 0, -168, warning ? 34 : 30, color, 2.5, 700);

  // The gear, big enough to read without looking.
  const hot = state.rpm > 7000;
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
