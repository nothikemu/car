import type { Land } from '../world/island/land';
import type { Road } from '../world/island/road';

type Pen = CanvasRenderingContext2D;
type Rgb = readonly [number, number, number];

/** Where a map looks: the spot in its middle, how many of its pixels a meter takes, and how it is turned. */
export interface MapView {
  x: number;
  z: number;
  scale: number;
  turn: number;
}

/** Inks of a printed road map. */
const DEEP: Rgb = [150, 193, 209];
const SHALLOW: Rgb = [193, 221, 226];
const TINTS: readonly (readonly [height: number, ink: Rgb])[] = [[0, [238, 236, 214]], [60, [230, 232, 200]], [220, [226, 219, 178]], [450, [214, 196, 157]], [760, [198, 178, 156]]];
const WOODS: Rgb = [178, 205, 150];
const INK = '#2b2a26';

/** Width of a road's ink in meters, for a map that shows the whole island, and its color. */
const ROADS: Record<Road['kind'], { wide: number; ink: string; order: number }> = {
  street: { wide: 17, ink: '#ffffff', order: 0 },
  dirt: { wide: 17, ink: '#b98d5e', order: 1 },
  lane: { wide: 24, ink: '#ffffff', order: 2 },
  runway: { wide: 46, ink: '#c9c6bc', order: 3 },
  pass: { wide: 34, ink: '#ffd45c', order: 4 },
  coast: { wide: 42, ink: '#ffd45c', order: 5 },
  highway: { wide: 54, ink: '#d94a34', order: 6 },
};

const RELIEF = 1024;

/** The island as a printed road map: tinted by height, shaded from the north-west, with roads on top. */
export class PaperMap {
  readonly span: number;
  private readonly relief: HTMLCanvasElement;
  private readonly lines: { road: Road; path: Path2D }[];

  constructor(land: Land) {
    const { n, cell } = land.data.land;
    this.span = n * cell;
    this.relief = printRelief(land);
    this.lines = land.roads
      .map((road) => {
        const path = new Path2D();
        for (let s = 0; s <= road.length; s += 12) {
          const { x, z } = road.pointAt(s);
          path.lineTo(x, z);
        }
        if (road.record.closed) path.closePath();
        return { road, path };
      })
      .sort((a, b) => ROADS[a.road.kind].order - ROADS[b.road.kind].order);
  }

  /** Draws the part of the map that a view shows. `bold` makes roads wider, for small maps. */
  draw(pen: Pen, view: MapView, bold = 1): void {
    const { width, height } = pen.canvas;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = `rgb(${DEEP.join(',')})`;
    pen.fillRect(0, 0, width, height);
    this.enter(pen, view);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(this.relief, -this.span / 2, -this.span / 2, this.span, this.span);
    pen.lineJoin = pen.lineCap = 'round';
    // Zoomed in, roads come closer to their real width.
    const grow = bold * Math.min(1, 0.16 / view.scale) ** 0.75;
    for (const edge of [true, false]) {
      for (const { road, path } of this.lines) {
        const { wide, ink } = ROADS[road.kind];
        pen.lineWidth = wide * grow + (edge ? 13 * grow : 0);
        pen.strokeStyle = edge ? (road.kind === 'dirt' ? '#8d6a44' : '#6f675a') : ink;
        if (road.kind === 'dirt' && edge) continue;
        pen.setLineDash(road.kind === 'dirt' ? [34 * grow, 20 * grow] : []);
        pen.stroke(path);
      }
    }
    pen.setLineDash([]);
    pen.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Lets a pen draw in meters on the island. */
  enter(pen: Pen, { x, z, scale, turn }: MapView): void {
    pen.translate(pen.canvas.width / 2, pen.canvas.height / 2);
    pen.rotate(turn);
    pen.scale(scale, scale);
    pen.translate(-x, -z);
  }

  /** The way of a race, on top of the roads. */
  way(pen: Pen, view: MapView, path: Path2D, bold = 1): void {
    this.enter(pen, view);
    pen.lineJoin = pen.lineCap = 'round';
    for (const [wide, ink] of [[9, '#ffffff'], [5.5, '#a3201a']] as const) {
      pen.lineWidth = (wide * bold) / view.scale;
      pen.strokeStyle = ink;
      pen.stroke(path);
    }
    pen.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Names of the big roads, written along the way they run. */
  label(pen: Pen, view: MapView, size: number): void {
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.lineJoin = 'round';
    for (const [name, at] of LABELS) {
      const road = this.lines.find((line) => line.road.record.name === name)?.road;
      if (!road) continue;
      const p = road.pointAt(at * road.length);
      const [dx, dz] = [p.x - view.x, p.z - view.z];
      let angle = Math.atan2(-Math.cos(p.heading), -Math.sin(p.heading));
      if (Math.abs(angle) > Math.PI / 2) angle += Math.PI;
      pen.save();
      pen.translate(pen.canvas.width / 2 + dx * view.scale, pen.canvas.height / 2 + dz * view.scale);
      pen.rotate(angle);
      pen.font = `600 ${size}px 'Overpass Variable', sans-serif`;
      pen.strokeStyle = 'rgba(244,241,224,0.92)';
      pen.lineWidth = size * 0.32;
      pen.strokeText(name, 0, -size * 0.95);
      pen.fillStyle = INK;
      pen.fillText(name, 0, -size * 0.95);
      pen.restore();
    }
  }
}

const LABELS: readonly (readonly [road: string, at: number])[] = [
  ['Ring Road', 0.12], ['Ring Road', 0.5], ['Ring Road', 0.7], ['Valley Highway', 0.42], ['Vesper Pass', 0.36], ['Crater Road', 0.42], ['Windmill Road', 0.24], ['Cinder Track', 0.62], ['Eagle Track', 0.5], ['Vineyard Track', 0.5], ['Cape Lane', 0.5], ['Runway', 0.5],
];

function printRelief(land: Land): HTMLCanvasElement {
  const { n, cell, heights } = land.data.land;
  const step = n / RELIEF;
  const canvas = Object.assign(document.createElement('canvas'), { width: RELIEF, height: RELIEF });
  const pen = canvas.getContext('2d')!;
  const picture = pen.createImageData(RELIEF, RELIEF);
  const { data } = picture;
  const { bytes, n: across, full } = land.data.woods;
  const mix = (a: Rgb, b: Rgb, t: number, light: number, at: number) => {
    for (let c = 0; c < 3; c++) data[at + c] = (a[c]! + (b[c]! - a[c]!) * t) * light;
  };
  for (let j = 0; j < RELIEF; j++) {
    for (let i = 0; i < RELIEF; i++) {
      const k = j * step * n + i * step;
      const h = heights[k]!;
      const at = (j * RELIEF + i) * 4;
      data[at + 3] = 255;
      if (h <= 0) {
        // Rings around the coast, as on old charts.
        const depth = Math.min(-h / 14, 1);
        const ring = -h > 1 && -h < 11 && Math.floor(-h / 2.5) % 2 ? 0.985 : 1;
        mix(SHALLOW, DEEP, depth, ring, at);
        continue;
      }
      const east = heights[k + (i < RELIEF - 1 ? step : 0)]! - heights[k - (i > 0 ? step : 0)]!;
      const south = heights[k + (j < RELIEF - 1 ? step * n : 0)]! - heights[k - (j > 0 ? step * n : 0)]!;
      const [dx, dz] = [east / (2 * step * cell), south / (2 * step * cell)];
      const light = Math.min(Math.max(1 + (dx + dz) * 0.34 * (1 / Math.hypot(dx, dz, 1)), 0.66), 1.1);
      let band = 1;
      while (band < TINTS.length - 1 && h > TINTS[band]![0]) band++;
      const [[h0, low], [h1, high]] = [TINTS[band - 1]!, TINTS[band]!];
      const t = Math.min(Math.max((h - h0) / (h1 - h0), 0), 1);
      const woods = (bytes[Math.floor((j * across) / RELIEF) * across + Math.floor((i * across) / RELIEF)]! / full) * 0.8;
      for (let c = 0; c < 3; c++) {
        const ink = low[c]! + (high[c]! - low[c]!) * t;
        data[at + c] = Math.min((ink + (WOODS[c]! - ink) * woods) * light, 255);
      }
    }
  }
  pen.putImageData(picture, 0, 0);
  return canvas;
}
