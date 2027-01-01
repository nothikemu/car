import { CanvasTexture, SRGBColorSpace, type Texture } from 'three/webgpu';
import type { DialStyle } from '../../garage/trim';
import { angleOf, type Dials, type Scale } from './gauges';

type Pen = CanvasRenderingContext2D;

export const FONT = '"Overpass Variable", sans-serif';

type DialName = 'speed' | 'tach' | 'boost' | 'oil' | 'pressure' | 'water';

/** The instrument faces, and a way to paint them anew when the player changes cars. */
export interface Faces {
  textures: Record<DialName, Texture>;
  paint(dials: Dials, style: DialStyle): void;
}

/** Sizes below are shares of the face's radius. */
export function paintDials(anisotropy: number): Faces {
  const sheets = Object.fromEntries((['speed', 'tach', 'boost', 'oil', 'pressure', 'water'] as const).map((name) => {
    const { canvas, pen } = blank(['speed', 'tach', 'boost'].includes(name) ? 1024 : 512, 0);
    canvas.height = canvas.width;
    return [name, { pen, texture: finish(canvas, anisotropy) }];
  })) as Record<DialName, { pen: Pen; texture: Texture }>;

  const face = (name: DialName, ground: string, paint: (pen: Pen) => void) => {
    const { pen, texture } = sheets[name];
    const { width } = pen.canvas;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = ground;
    pen.fillRect(0, 0, width, width);
    pen.translate(width / 2, width / 2);
    pen.scale(width / 2, width / 2);
    paint(pen);
    texture.needsUpdate = true;
  };

  return {
    textures: Object.fromEntries(Object.entries(sheets).map(([name, { texture }]) => [name, texture])) as Record<DialName, Texture>,
    paint({ scales, redline, turbo }, style) {
      const { ground, ink, faint, hot } = style;
      const revs = { ground, ink, faint, ...style.tach };
      const red = (v: number, usual: string) => (v >= redline ? hot : usual);
      face('tach', revs.ground, (pen) => {
        band(pen, scales.tach, redline, scales.tach.to, 0.925, 0.975, hot);
        ticks(pen, scales.tach, 1000, 0.975, 0.83, 0.017, (v) => red(v, revs.ink));
        ticks(pen, scales.tach, 500, 0.975, 0.88, 0.01, (v) => red(v, revs.ink));
        ticks(pen, scales.tach, 100, 0.975, 0.93, 0.0055, (v) => red(v, revs.faint));
        numbers(pen, scales.tach, 1000, 0.7, 0.15, (v) => String(v / 1000), (v) => red(v, revs.ink));
        write(pen, 'RPM × 1000', 0, 0.86, 0.056, revs.faint, 0.06);
      });
      face('speed', ground, (pen) => {
        ticks(pen, scales.speed, 20, 0.97, 0.83, 0.017, () => ink);
        ticks(pen, scales.speed, 10, 0.97, 0.87, 0.011, () => ink);
        ticks(pen, scales.speed, 2, 0.97, 0.925, 0.0055, () => faint);
        numbers(pen, scales.speed, 20, 0.67, 0.125, String, () => ink);
        write(pen, 'MPH', 0, 0.42, 0.075, faint, 0.1);
      });
      face('boost', ground, (pen) => {
        // Two gauges share this face. Their pivots sit where models/cockpit/cluster.py puts the needles.
        const { boost, fuel } = scales;
        const high = (v: number) => (turbo && v >= boost.to - 5 ? hot : ink);
        const first = turbo && boost.to % 10 === 5 ? 5 : 0;
        const big = turbo ? 10 : 5;
        pen.save();
        pen.translate(0, -0.0045 / 0.0516);
        ticks(pen, boost, big, 0.8, 0.68, 0.015, high, first);
        ticks(pen, boost, turbo ? 5 : 1, 0.8, 0.72, 0.01, high);
        ticks(pen, boost, turbo ? 1 : 0.5, 0.8, 0.755, 0.005, () => faint);
        numbers(pen, boost, big, 0.53, 0.115, String, high, first);
        write(pen, turbo ? 'BOOST  PSI' : 'VACUUM  PSI', 0, -0.27, 0.062, faint, 0.08);
        pen.restore();
        pen.save();
        pen.translate(0, 0.0275 / 0.0516);
        band(pen, fuel, 0, 0.12, 0.375, 0.405, hot);
        ticks(pen, fuel, 0.5, 0.42, 0.33, 0.014, () => ink);
        ticks(pen, fuel, 0.25, 0.42, 0.36, 0.009, () => ink);
        write(pen, 'E', ...along(fuel, 0, 0.51), 0.1, hot);
        write(pen, 'F', ...along(fuel, 1, 0.51), 0.1, ink);
        pump(pen, 0, 0.2, 0.075, faint);
        pen.restore();
      });
      face('oil', ground, small(style, scales.oil, 50, 10, 'OIL', '°F', 280, 320));
      face('pressure', ground, small(style, scales.pressure, 30, 10, 'OIL', 'PSI', 0, 12));
      face('water', ground, small(style, scales.water, 45, 15, 'WATER', '°F', 245, 280));
    },
  };
}

function small({ ink, faint, hot }: DialStyle, scale: Scale, major: number, minor: number, title: string, unit: string, badFrom: number, badTo: number) {
  return (pen: Pen) => {
    const color = (v: number) => (v >= badFrom && v <= badTo ? hot : ink);
    band(pen, scale, badFrom, badTo, 0.9, 0.96, hot);
    ticks(pen, scale, major, 0.95, 0.74, 0.03, color, scale.from);
    ticks(pen, scale, minor, 0.95, 0.84, 0.014, color, scale.from);
    numbers(pen, scale, major, 0.52, 0.2, String, color, scale.from);
    write(pen, title, 0, 0.5, 0.14, ink, 0.05);
    write(pen, unit, 0, 0.7, 0.12, faint, 0.03);
  };
}

function along(scale: Scale, reading: number, radius: number): [number, number] {
  const angle = (angleOf(scale, reading, 0) * Math.PI) / 180;
  return [Math.sin(angle) * radius, -Math.cos(angle) * radius];
}

function* readings({ from, to }: Scale, step: number, first: number): Generator<number> {
  for (let v = first; v >= from - 1e-6; v -= step) if (v <= to + 1e-6) yield v;
  for (let v = first + step; v <= to + 1e-6; v += step) yield v;
}

function ticks(pen: Pen, scale: Scale, step: number, outer: number, inner: number, width: number, color: (v: number) => string, first = 0): void {
  pen.lineWidth = width;
  pen.lineCap = 'butt';
  for (const v of readings(scale, step, first)) {
    pen.strokeStyle = color(v);
    pen.beginPath();
    pen.moveTo(...along(scale, v, inner));
    pen.lineTo(...along(scale, v, outer));
    pen.stroke();
  }
}

function band(pen: Pen, scale: Scale, from: number, to: number, inner: number, outer: number, color: string): void {
  const turn = (v: number) => ((angleOf(scale, v, 0) - 90) * Math.PI) / 180;
  pen.strokeStyle = color;
  pen.lineCap = 'butt';
  pen.lineWidth = outer - inner;
  pen.beginPath();
  pen.arc(0, 0, (inner + outer) / 2, turn(from), turn(to));
  pen.stroke();
}

function numbers(pen: Pen, scale: Scale, step: number, radius: number, size: number, text: (v: number) => string, color: (v: number) => string, first = 0): void {
  for (const v of readings(scale, step, first)) write(pen, text(v).replace('-', '−'), ...along(scale, v, radius), size, color(v));
}

/** Centered text. The font is set far larger than drawn, since canvas rounds tiny sizes. */
export function write(pen: Pen, text: string, x: number, y: number, size: number, color: string, spacing = 0, weight = 600): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 100, size / 100);
  pen.font = `${weight} 100px ${FONT}`;
  pen.letterSpacing = `${(spacing / size) * 100}px`;
  pen.textAlign = 'center';
  pen.textBaseline = 'alphabetic';
  pen.fillStyle = color;
  pen.fillText(text, 0, 35);
  pen.restore();
}

function pump(pen: Pen, x: number, y: number, size: number, color: string): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(size, size);
  symbols.fuel!(pen, color);
  pen.restore();
}

/** Symbols on a 2 x 2 field around the origin. */
type Symbol = (pen: Pen, color: string) => void;

const stroke = (width: number, draw: (pen: Pen) => void): Symbol => (pen, color) => {
  pen.strokeStyle = pen.fillStyle = color;
  pen.lineWidth = width;
  pen.lineCap = pen.lineJoin = 'round';
  pen.beginPath();
  draw(pen);
  pen.stroke();
};
const lines = (pen: Pen, ...paths: number[][]) => {
  for (const path of paths) {
    pen.moveTo(path[0]!, path[1]!);
    for (let i = 2; i < path.length; i += 2) pen.lineTo(path[i]!, path[i + 1]!);
  }
};
const both = (...parts: Symbol[]): Symbol => (pen, color) => parts.forEach((part) => part(pen, color));
const words = (text: string, size: number, y = 0, spacing = 0): Symbol => (pen, color) => write(pen, text, 0, y, size, color, spacing, 700);

const symbols: Record<string, Symbol> = {
  fuel: both(
    stroke(0.16, (pen) => {
      pen.roundRect(-0.72, -0.8, 0.95, 1.6, 0.12);
      lines(pen, [-0.5, -0.45, 0, -0.45], [0.25, -0.1, 0.5, -0.1, 0.5, 0.5, 0.75, 0.5, 0.75, -0.35, 0.42, -0.68]);
    }),
  ),
  phone: stroke(0.2, (pen) => {
    pen.moveTo(-0.62, -0.6);
    pen.bezierCurveTo(-0.7, 0.3, 0, 0.8, 0.62, 0.62);
    pen.lineTo(0.62, 0.22);
    pen.lineTo(0.22, 0.12);
    pen.lineTo(0.02, 0.28);
    pen.bezierCurveTo(-0.18, 0.18, -0.26, 0.05, -0.3, -0.08);
    pen.lineTo(-0.1, -0.3);
    pen.lineTo(-0.24, -0.68);
    pen.closePath();
  }),
  voice: stroke(0.18, (pen) => {
    pen.roundRect(-0.22, -0.78, 0.44, 0.9, 0.22);
    pen.moveTo(-0.5, -0.1);
    pen.arc(0, -0.1, 0.5, Math.PI, 0, true);
    lines(pen, [0, 0.4, 0, 0.72], [-0.3, 0.74, 0.3, 0.74]);
  }),
  plus: stroke(0.24, (pen) => lines(pen, [-0.55, 0, 0.55, 0], [0, -0.55, 0, 0.55])),
  minus: stroke(0.24, (pen) => lines(pen, [-0.55, 0, 0.55, 0])),
  cruise: both(
    stroke(0.16, (pen) => {
      pen.arc(0, 0.2, 0.72, Math.PI * 0.95, Math.PI * 2.05);
      lines(pen, [0, 0.2, 0.36, -0.2]);
    }),
    stroke(0.14, (pen) => lines(pen, [0.55, -0.75, 0.8, -0.5, 0.5, -0.4])),
  ),
  menu: stroke(0.2, (pen) => lines(pen, [-0.6, -0.42, 0.6, -0.42], [-0.6, 0, 0.6, 0], [-0.6, 0.42, 0.6, 0.42])),
  next: both(
    stroke(0.12, (pen) => {
      lines(pen, [-0.6, -0.5, 0.0, 0, -0.6, 0.5, -0.6, -0.5], [0, -0.5, 0.55, 0, 0, 0.5, 0, -0.5]);
      pen.fill();
    }),
    stroke(0.16, (pen) => lines(pen, [0.68, -0.5, 0.68, 0.5])),
  ),
  previous: (pen, color) => {
    pen.save();
    pen.scale(-1, 1);
    symbols.next!(pen, color);
    pen.restore();
  },
  traction: both(
    stroke(0.14, (pen) => {
      pen.roundRect(-0.42, -0.72, 0.84, 0.5, 0.18);
      lines(pen, [-0.6, -0.12, 0.6, -0.12], [-0.42, -0.12, -0.42, 0.06], [0.42, -0.12, 0.42, 0.06]);
      pen.moveTo(-0.45, 0.3);
      pen.bezierCurveTo(-0.1, 0.4, -0.75, 0.6, -0.4, 0.8);
      pen.moveTo(0.45, 0.3);
      pen.bezierCurveTo(0.8, 0.4, 0.15, 0.6, 0.5, 0.8);
    }),
  ),
  damper: stroke(0.15, (pen) => lines(pen, [0, -0.85, 0, -0.55], [-0.4, -0.55, 0.4, -0.4, -0.4, -0.2, 0.4, 0, -0.4, 0.2, 0.4, 0.4, 0.4, 0.55, -0.4, 0.55], [0, 0.55, 0, 0.85])),
  exhaust: stroke(0.15, (pen) => {
    pen.roundRect(-0.85, -0.2, 0.75, 0.55, 0.2);
    lines(pen, [-0.1, 0.08, 0.2, 0.08], [0.35, -0.3, 0.8, -0.45], [0.35, 0.08, 0.85, 0.08], [0.35, 0.45, 0.8, 0.6]);
  }),
  lift: stroke(0.15, (pen) => {
    lines(pen, [-0.85, 0.3, 0.85, 0.3], [-0.7, 0.05, -0.35, -0.25, 0.3, -0.3, 0.75, 0.0], [-0.6, -0.8, -0.6, -0.4], [-0.78, -0.62, -0.6, -0.82, -0.42, -0.62]);
    pen.moveTo(0.62, 0.52);
    pen.arc(0.42, 0.52, 0.2, 0, Math.PI * 2);
  }),
  wing: stroke(0.15, (pen) => lines(pen, [-0.8, -0.5, 0.8, -0.25], [-0.35, -0.38, -0.35, 0.1], [0.4, -0.3, 0.4, 0.1], [-0.85, 0.15, 0.85, 0.15, 0.6, 0.6, -0.85, 0.6])),
  lamp: stroke(0.15, (pen) => {
    pen.moveTo(0.05, -0.55);
    pen.bezierCurveTo(-0.95, -0.5, -0.95, 0.5, 0.05, 0.55);
    pen.closePath();
    lines(pen, [0.3, -0.45, 0.85, -0.45], [0.3, -0.15, 0.85, -0.15], [0.3, 0.15, 0.85, 0.15], [0.3, 0.45, 0.85, 0.45]);
  }),
  hazard: stroke(0.18, (pen) => lines(pen, [0, -0.72, 0.82, 0.65, -0.82, 0.65, 0, -0.72], [0, -0.2, 0.38, 0.4, -0.38, 0.4, 0, -0.2])),
  snow: stroke(0.13, (pen) => {
    for (let k = 0; k < 6; k++) {
      const [s, c] = [Math.sin((k * Math.PI) / 3), Math.cos((k * Math.PI) / 3)];
      const at = (x: number, y: number) => [x * c - y * s, x * s + y * c];
      lines(pen, [0, 0, ...at(0, -0.82)], [...at(-0.2, -0.72), ...at(0, -0.5), ...at(0.2, -0.72)]);
    }
  }),
  recirculate: stroke(0.15, (pen) => {
    lines(pen, [-0.85, 0.35, -0.6, -0.1, -0.2, -0.45, 0.35, -0.45, 0.6, -0.1, 0.85, 0.0, 0.85, 0.35, -0.85, 0.35]);
    lines(pen, [-0.2, 0.1, 0.3, 0.1, 0.3, -0.18], [-0.05, 0.24, -0.22, 0.1, -0.05, -0.04]);
  }),
  frontDefrost: stroke(0.14, (pen) => {
    pen.moveTo(-0.8, -0.35);
    pen.quadraticCurveTo(0, -0.75, 0.8, -0.35);
    pen.lineTo(0.55, 0.25);
    pen.quadraticCurveTo(0, 0, -0.55, 0.25);
    pen.closePath();
    for (const x of [-0.35, 0, 0.35]) lines(pen, [x, 0.8, x + 0.1, 0.6, x - 0.1, 0.4, x, 0.1, x, -0.2]);
  }),
  rearDefrost: stroke(0.14, (pen) => {
    pen.roundRect(-0.75, -0.6, 1.5, 0.85, 0.1);
    for (const x of [-0.35, 0, 0.35]) lines(pen, [x, 0.8, x + 0.1, 0.6, x - 0.1, 0.4, x, 0.1, x, -0.3]);
  }),
  engine: stroke(0.15, (pen) =>
    lines(pen, [-0.55, -0.25, -0.3, -0.25, -0.15, -0.42, 0.4, -0.42, 0.55, -0.2, 0.55, 0.0, 0.7, 0.0, 0.7, -0.2, 0.88, -0.2, 0.88, 0.5, 0.7, 0.5, 0.7, 0.3, 0.55, 0.3, 0.4, 0.55, -0.2, 0.55, -0.4, 0.35, -0.55, 0.35, -0.55, -0.25], [-0.55, 0.05, -0.8, 0.05], [-0.82, -0.25, -0.82, 0.35], [0.1, -0.42, 0.1, -0.68], [-0.15, -0.68, 0.35, -0.68]),
  ),
  oilCan: stroke(0.15, (pen) => {
    lines(pen, [-0.55, -0.1, 0.25, -0.1, 0.8, -0.38, 0.35, 0.4, -0.55, 0.4, -0.55, -0.1], [-0.55, 0.0, -0.85, -0.18], [-0.2, -0.1, -0.2, -0.35], [-0.42, -0.35, 0.02, -0.35]);
    pen.moveTo(0.92, 0.12);
    pen.arc(0.84, 0.14, 0.08, 0, Math.PI * 2);
  }),
  battery: stroke(0.15, (pen) => {
    pen.roundRect(-0.78, -0.42, 1.56, 0.95, 0.06);
    lines(pen, [-0.5, -0.42, -0.5, -0.62, -0.25, -0.62, -0.25, -0.42], [0.5, -0.42, 0.5, -0.62, 0.25, -0.62, 0.25, -0.42], [-0.52, 0.05, -0.22, 0.05], [0.22, 0.05, 0.52, 0.05], [0.37, -0.1, 0.37, 0.2]);
  }),
  abs: both(
    stroke(0.13, (pen) => {
      pen.arc(0, 0, 0.62, 0, Math.PI * 2);
      pen.moveTo(-0.62, -0.68);
      pen.arc(0, 0, 0.92, Math.PI * 1.27, Math.PI * 0.73, true);
      pen.moveTo(0.62, -0.68);
      pen.arc(0, 0, 0.92, -Math.PI * 0.27, Math.PI * 0.27);
    }),
    words('ABS', 0.5),
  ),
  stability: stroke(0.15, (pen) => {
    pen.roundRect(-0.36, -0.8, 0.72, 0.5, 0.16);
    lines(pen, [-0.5, -0.2, 0.5, -0.2, 0.5, 0.0, -0.5, 0.0, -0.5, -0.2]);
    pen.moveTo(-0.55, 0.3);
    pen.quadraticCurveTo(-0.1, 0.5, -0.5, 0.8);
    pen.moveTo(0.5, 0.3);
    pen.quadraticCurveTo(0.9, 0.55, 0.5, 0.8);
  }),
  tire: stroke(0.15, (pen) => {
    pen.moveTo(-0.45, -0.7);
    pen.bezierCurveTo(-0.95, -0.1, -0.8, 0.4, -0.5, 0.62);
    pen.lineTo(0.5, 0.62);
    pen.bezierCurveTo(0.8, 0.4, 0.95, -0.1, 0.45, -0.7);
    lines(pen, [-0.25, 0.62, -0.25, 0.75], [0, 0.62, 0, 0.75], [0.25, 0.62, 0.25, 0.75], [0, -0.45, 0, 0.1], [0, 0.32, 0, 0.34]);
  }),
  coolant: stroke(0.15, (pen) => {
    lines(pen, [0, -0.8, 0, 0.1], [0, -0.62, 0.32, -0.62], [0, -0.35, 0.32, -0.35], [0, -0.08, 0.32, -0.08]);
    pen.moveTo(0.16, 0.25);
    pen.arc(0, 0.25, 0.16, 0, Math.PI * 2);
    for (const y of [0.35, 0.68]) {
      pen.moveTo(-0.85, y);
      for (const x of [-0.85, -0.28, 0.29]) pen.bezierCurveTo(x + 0.19, y - 0.2, x + 0.38, y + 0.2, x + 0.57, y);
    }
  }),
  belt: both(
    stroke(0.15, (pen) => {
      pen.arc(0, -0.6, 0.22, 0, Math.PI * 2);
      lines(pen, [-0.5, 0.75, -0.42, 0.05, -0.2, -0.22, 0.2, -0.22, 0.42, 0.05, 0.5, 0.75], [0.3, -0.15, -0.4, 0.7]);
    }),
  ),
  brake: both(
    stroke(0.13, (pen) => {
      pen.arc(0, 0, 0.6, 0, Math.PI * 2);
      pen.moveTo(-0.66, -0.64);
      pen.arc(0, 0, 0.92, Math.PI * 1.25, Math.PI * 0.75, true);
      pen.moveTo(0.66, -0.64);
      pen.arc(0, 0, 0.92, -Math.PI * 0.25, Math.PI * 0.25);
    }),
    stroke(0.16, (pen) => lines(pen, [0, -0.32, 0, 0.06], [0, 0.3, 0, 0.31])),
  ),
  up: stroke(0.18, (pen) => lines(pen, [-0.6, 0.6, 0.6, 0.6], [0, 0.35, 0, -0.6], [-0.35, -0.28, 0, -0.62, 0.35, -0.28])),
  fan: stroke(0.13, (pen) => {
    pen.arc(0, 0, 0.13, 0, Math.PI * 2);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const at = (r: number, d: number): [number, number] => [Math.cos(a + d) * r, Math.sin(a + d) * r];
      pen.moveTo(...at(0.16, 0));
      pen.bezierCurveTo(...at(0.55, -0.35), ...at(0.95, -0.1), ...at(0.8, 0.55));
      pen.bezierCurveTo(...at(0.6, 0.75), ...at(0.35, 0.6), ...at(0.16, 0));
    }
  }),
  pattern: both(
    stroke(0.075, (pen) => lines(pen, [-0.42, -0.36, -0.42, 0.36], [-0.05, -0.36, -0.05, 0.36], [0.32, -0.36, 0.32, 0.36], [-0.42, 0, 0.62, 0, 0.62, 0.36])),
    (pen, color) => {
      for (const [text, x, y] of [['1', -0.42, -0.58], ['3', -0.05, -0.58], ['5', 0.32, -0.58], ['2', -0.42, 0.58], ['4', -0.05, 0.58], ['6', 0.32, 0.58], ['R', 0.62, 0.58]] as const) write(pen, text, x, y, 0.3, color, 0, 700);
    },
  ),
  start: both(words('ENGINE', 0.34, -0.42, 0.02), words('START', 0.5, 0.02, 0.01), words('STOP', 0.34, 0.45, 0.04)),
  mode: both(
    words('MODE', 0.4, 0.42, 0.02),
    stroke(0.12, (pen) => {
      for (const [x, y] of [[-0.55, -0.1], [-0.2, -0.38], [0.2, -0.38], [0.55, -0.1]] as const) {
        pen.moveTo(x + 0.07, y);
        pen.arc(x, y, 0.07, 0, Math.PI * 2);
      }
    }),
  ),
};

/** Which symbol sits in which cell of the 16 x 16 sheet. The model picks cells by number. */
const CELLS: Record<number, string> = {
  0: 'phone', 1: 'plus', 2: 'voice', 3: 'minus',
  4: 'menu', 5: 'next', 6: 'cruise', 7: 'previous',
  16: 'traction', 17: 'damper', 18: 'exhaust', 21: 'lift', 22: 'wing', 23: 'lamp',
  24: 'hazard', 25: 'snow', 26: 'recirculate', 27: 'frontDefrost', 28: 'rearDefrost',
  32: 'engine', 33: 'oilCan', 34: 'battery', 35: 'traction', 36: 'abs', 37: 'stability',
  38: 'fuel', 39: 'tire', 40: 'coolant', 41: 'lamp', 42: 'belt', 43: 'brake',
  44: 'up', 45: 'up',
  49: 'fan', 59: 'pattern', 60: 'start', 61: 'mode',
};
const TEXTS: Record<number, [string, number]> = { 48: ['70°', 0.95], 50: ['70°', 0.95], 52: ['1', 1.6], 53: ['2', 1.6], 54: ['3', 1.6], 55: ['4', 1.6], 56: ['5', 1.6], 57: ['6', 1.6], 58: ['R', 1.6] };

/** Printed labels: the number plate behind the glass and the notice on the sun visors. */
export function paintLabels(anisotropy: number): { vin: Texture; visor: Texture } {
  const vin = blank(768, 102);
  vin.pen.fillStyle = '#8d8d8b';
  vin.pen.fillRect(0, 0, 768, 102);
  write(vin.pen, 'S1 0V8TT 26C 000047', 384, 51, 58, '#101010', 8, 650);

  const { canvas, pen } = blank(896, 416);
  pen.fillStyle = '#ece9e0';
  pen.fillRect(0, 0, 896, 416);
  pen.fillStyle = '#f2c21a';
  pen.fillRect(0, 0, 896, 118);
  pen.save();
  pen.translate(150, 62);
  pen.scale(44, 44);
  symbols.hazard!(pen, '#111');
  pen.restore();
  write(pen, 'AIR BAG', 500, 60, 86, '#111', 8, 800);
  const notes = ['Everyone in the car must wear a seat belt.', 'Keep hands and objects clear of the wheel hub.', 'Never place a child seat in front of an air bag.', 'See the owner’s manual for more.'];
  notes.forEach((note, i) => write(pen, note, 448, 172 + i * 62, 38, '#1a1a1a', 0, 560));
  return { vin: finish(vin.canvas, anisotropy), visor: finish(canvas, anisotropy) };
}

const SHEET = 16;
const CELL = 96;

export function paintIcons(anisotropy: number): Texture {
  const { canvas, pen } = blank(SHEET * CELL, SHEET * CELL);
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const inCell = (cell: number, draw: Symbol) => {
    pen.save();
    pen.translate(((cell % SHEET) + 0.5) * CELL, (Math.floor(cell / SHEET) + 0.5) * CELL);
    pen.scale(CELL * 0.44, CELL * 0.44);
    draw(pen, '#fff');
    pen.restore();
  };
  for (const [cell, name] of Object.entries(CELLS)) inCell(Number(cell), symbols[name]!);
  for (const [cell, [text, size]] of Object.entries(TEXTS)) inCell(Number(cell), words(text, size));
  return finish(canvas, anisotropy, false);
}

/** Draws one of the symbols on another picture, such as a screen. */
export function drawSymbol(pen: Pen, name: string, x: number, y: number, size: number, color: string): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 2, size / 2);
  symbols[name]!(pen, color);
  pen.restore();
}

export function blank(width: number, height: number): { canvas: HTMLCanvasElement; pen: Pen } {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  return { canvas, pen: canvas.getContext('2d')! };
}

function finish(canvas: HTMLCanvasElement, anisotropy: number, isColor = true): Texture {
  const picture = new CanvasTexture(canvas);
  if (isColor) picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = anisotropy;
  return picture;
}
