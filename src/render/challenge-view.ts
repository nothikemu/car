import { BufferGeometry, BoxGeometry, CanvasTexture, Group, MeshStandardNodeMaterial, type InstancedMesh, PlaneGeometry, SRGBColorSpace } from 'three/webgpu';
import { texture, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { headingOf, MPH } from '../core/math';
import type { Challenges } from '../race/challenges';
import type { VehicleState } from '../sim/vehicle-state';
import type { Land } from '../world/island/land';
import { beside, drawn, placed, sheet, zinc, type SignSpot } from '../world/island/signs-view';
import type { NightLights } from './night';

/** A display wakes up when someone comes this close, in meters. */
const AWAKE = 170;
/** And is drawn at all up to here. */
const SEEN = 700;
/** New numbers this often, in seconds. */
const EVERY = 0.12;

interface Display {
  x: number;
  z: number;
  pen: CanvasRenderingContext2D;
  picture: CanvasTexture;
  shown: string;
  boards: InstancedMesh[];
}

/** Signs of drift zones and speed traps. The displays of the traps show how fast the player comes along. */
export class ChallengeView {
  readonly group = new Group();
  private readonly displays: Display[] = [];
  private since = 0;

  constructor(land: Land, night: NightLights, { traps, zones }: Challenges) {
    this.group.name = 'challenges';
    const posts: SignSpot[] = [];
    const [starts, ends]: [SignSpot[], SignSpot[]] = [[], []];
    for (const { spec, road } of zones) {
      for (const way of [1, -1] as const) {
        const [first, last] = way > 0 ? [spec.from, spec.to] : [spec.to, spec.from];
        starts.push(beside(land, road, first, way, way, 1.15));
        ends.push(beside(land, road, last, way, way, 1.15));
      }
    }
    const board = new PlaneGeometry(1.5, 1.95).translate(0, 2.05, 0.05);
    this.group.add(placed(board, shaped(drawZone(false), night), starts), placed(board, shaped(drawZone(true), night), ends));
    posts.push(...starts, ...ends);

    for (const { road, s } of traps) {
      const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 340 });
      const picture = new CanvasTexture(canvas);
      picture.colorSpace = SRGBColorSpace;
      const pen = canvas.getContext('2d')!;
      const p = road.pointAt(s);
      const display: Display = { x: p.x, z: p.z, pen, picture, shown: '-', boards: [] };
      this.show(display, '');
      this.displays.push(display);
      const material = new MeshStandardNodeMaterial({ roughness: 0.5 });
      const color = texture(picture).rgb;
      material.colorNode = color.mul(0.75);
      // Only the numbers glow. They are the one thing on it that is not gray.
      material.emissiveNode = color.mul(color.r.sub(color.b).max(0)).mul(2.6).add(night.shine(color.mul(vec3(0.7)) as never, { toCar: 20 }).min(vec3(0.8)));
      for (const way of [1, -1] as const) {
        const spot = beside(land, road, s, way, way, 1.5);
        const mesh = placed(face(), material, [spot]);
        this.group.add(mesh);
        display.boards.push(mesh);
        posts.push(spot);
      }
    }
    this.group.add(placed(new BoxGeometry(0.08, 3.4, 0.08).translate(0, 1.2, 0), zinc(night), posts));
  }

  update(dt: number, { position: p, orientation, speed, sideways }: VehicleState): void {
    this.since += dt;
    if (this.since < EVERY) return;
    this.since = 0;
    const heading = headingOf(orientation);
    for (const display of this.displays) {
      const [dx, dz] = [display.x - p.x, display.z - p.z];
      const away = Math.hypot(dx, dz);
      for (const board of display.boards) board.visible = away < SEEN;
      const near = away < AWAKE;
      const toward = -dx * Math.sin(heading) - dz * Math.cos(heading) > -12;
      const mph = Math.round(Math.hypot(speed, sideways) / MPH);
      this.show(display, near && toward && mph > 4 ? String(mph) : '');
    }
  }

  private show(display: Display, text: string): void {
    if (display.shown === text) return;
    display.shown = text;
    const { pen, picture } = display;
    pen.fillStyle = '#e9e9e4';
    pen.fillRect(0, 0, 256, 340);
    pen.strokeStyle = pen.fillStyle = '#151515';
    pen.lineWidth = 7;
    pen.strokeRect(9, 9, 238, 322);
    pen.textAlign = 'center';
    pen.font = "800 58px 'Overpass Variable', sans-serif";
    pen.fillText('YOUR', 128, 72);
    pen.fillText('SPEED', 128, 128);
    pen.fillRect(24, 148, 208, 168);
    pen.font = "800 132px 'Overpass Variable', sans-serif";
    pen.fillStyle = '#ff9d14';
    pen.fillText(text, 128, 282, 194);
    picture.needsUpdate = true;
  }
}

/** The board of a speed display, with its housing behind it. */
function face(): BufferGeometry {
  const front = new PlaneGeometry(1.25, 1.66).translate(0, 2.2, 0.16);
  // The housing takes the color of the board's edge.
  const box = new BoxGeometry(1.27, 1.68, 0.18).translate(0, 2.2, 0.06);
  const uv = box.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.01, 0.01);
  return mergeGeometries([front.toNonIndexed(), box.toNonIndexed()])!;
}

/** A sign cut to the shape that is drawn on its picture. */
function shaped(picture: CanvasTexture, night: NightLights): MeshStandardNodeMaterial {
  const material = sheet(picture, night);
  material.maskNode = texture(picture).a.greaterThan(0.5);
  return material;
}

/** The warning sign for slippery roads: a car whose tracks cross. Below it says what is meant here. */
function drawZone(over: boolean): CanvasTexture {
  return drawn(300, 390, (pen) => {
    pen.save();
    pen.translate(150, 150);
    pen.rotate(Math.PI / 4);
    pen.fillStyle = '#ffcc00';
    pen.beginPath();
    pen.roundRect(-102, -102, 204, 204, 16);
    pen.fill();
    pen.lineWidth = 7;
    pen.strokeStyle = '#141414';
    pen.beginPath();
    pen.roundRect(-92, -92, 184, 184, 10);
    pen.stroke();
    pen.restore();
    pen.fillStyle = pen.strokeStyle = '#141414';
    // The car from behind, leaning into it.
    pen.save();
    pen.translate(152, 104);
    pen.rotate(0.14);
    pen.beginPath();
    pen.roundRect(-40, -6, 80, 32, 7);
    pen.fill();
    pen.beginPath();
    pen.moveTo(-30, -6);
    pen.lineTo(-20, -32);
    pen.lineTo(20, -32);
    pen.lineTo(30, -6);
    pen.fill();
    pen.fillRect(-36, 22, 18, 14);
    pen.fillRect(18, 22, 18, 14);
    pen.restore();
    pen.lineWidth = 11;
    pen.lineCap = 'round';
    for (const side of [-1, 1]) {
      pen.beginPath();
      pen.moveTo(150 + side * 26, 156);
      pen.bezierCurveTo(150 + side * 26, 184, 150 - side * 30, 182, 150 - side * 26, 206);
      pen.bezierCurveTo(150 - side * 22, 226, 150 + side * 8, 226, 150 + side * 10, 242);
      pen.stroke();
    }
    pen.fillStyle = '#ffcc00';
    pen.beginPath();
    pen.roundRect(44, 304, 212, 78, 10);
    pen.fill();
    pen.lineWidth = 5;
    pen.beginPath();
    pen.roundRect(51, 311, 198, 64, 7);
    pen.stroke();
    pen.fillStyle = '#141414';
    pen.textAlign = 'center';
    pen.font = "800 40px 'Overpass Variable', sans-serif";
    pen.fillText(over ? 'END' : 'DRIFT', 150, 359);
    if (!over) return;
    pen.lineWidth = 14;
    pen.beginPath();
    pen.moveTo(66, 234);
    pen.lineTo(234, 66);
    pen.stroke();
  });
}

