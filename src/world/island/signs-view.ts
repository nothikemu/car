import { BoxGeometry, CanvasTexture, Color, CylinderGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3, type BufferGeometry, type Node } from 'three/webgpu';
import { attribute, min, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import type { NightLights } from '../../render/night';
import type { Loose } from '../breakables';
import type { Land } from './land';
import type { Road } from './road';

/** Bends tighter than this, in meters, get arrows on their outside, this far apart. */
const TIGHT = 60;
const APART = 9;
/** Signs that name a side road stand this far before it. */
const AHEAD = { highway: 170, coast: 95, pass: 55, lane: 45, street: 0, dirt: 0, runway: 0 } as const satisfies Record<Road['kind'], number>;
const UP = new Vector3(0, 1, 0);
/** How much more headlight comes straight back from a sign than from chalk, and where a glare stops growing. */
const THROWN_BACK = 170;
const GLARE = 1.3;
/** One row in the picture of all names, in pixels, and one board in meters. */
const ROW = { wide: 1024, tall: 96 };
const BOARD = { tall: 0.66, high: 2.5 };

export interface SignSpot {
  x: number;
  y: number;
  z: number;
  /** The way the sign looks, as a heading. */
  heading: number;
}

/** Signs beside the road: arrows around tight bends, and the names of the roads ahead. `loose` gets everything that a car can knock over. */
export function createSignsView(land: Land, night: NightLights, loose: Loose[]): Group {
  const group = new Group();
  group.name = 'signs';
  group.add(...arrows(land, night, loose), ...names(land, night, loose));
  return group;
}

/** Whether a sign with boards `half` meters to each side would stand in a building or right in front of its windows. */
function isBuilt(land: Land, x: number, z: number, half: number): boolean {
  return land.data.places.some((place) => {
    const [dx, dz] = [x - place.x, z - place.z];
    if (Math.abs(dx) > 60 || Math.abs(dz) > 60) return false;
    // The plan starts at the middle of its front edge and goes back from there.
    const [sin, cos] = [Math.sin(place.heading), Math.cos(place.heading)];
    const [across, back] = [dx * cos - dz * sin, dx * sin + dz * cos];
    return Math.abs(across) < place.wide / 2 + half && back > -half - 0.4 && back < place.deep + half;
  });
}

/** Stands a sign `out` meters beyond the flat strip of a road, looking at the traffic that comes along `way`. */
export function beside(land: Land, road: Road, s: number, side: 1 | -1, way: 1 | -1, out: number): SignSpot {
  const p = road.pointAt(s);
  const at = road.offsetAt(s, side * (p.flat + out));
  return { x: at.x, y: Math.max(land.height(at.x, at.z), at.y - 0.6), z: at.z, heading: p.heading + (way > 0 ? Math.PI : 0) };
}

function arrows(land: Land, night: NightLights, loose: Loose[]): InstancedMesh[] {
  const [left, right]: [SignSpot[], SignSpot[]] = [[], []];
  for (const road of land.roads) {
    if (road.kind === 'street' || road.kind === 'dirt' || road.kind === 'runway') continue;
    let since = APART;
    for (let s = 24; s < road.length - 24; s += 3) {
      since += 3;
      const { curvature } = road.pointAt(s);
      if (Math.abs(curvature) < 1 / TIGHT || since < APART) continue;
      since = 0;
      const turnsLeft = curvature > 0;
      const outside = turnsLeft ? 1 : -1;
      // One for each way of driving, back to back.
      for (const way of [1, -1] as const) {
        const spot = beside(land, road, s, outside, way, 0.95);
        // Turned a little toward the cars that come around the bend.
        spot.heading += (turnsLeft ? 1 : -1) * way * 0.35;
        (turnsLeft === way > 0 ? left : right).push(spot);
      }
    }
  }
  const post = new CylinderGeometry(0.03, 0.03, 1.5, 6).translate(0, 0.45, 0);
  const board = new PlaneGeometry(0.72, 0.8).translate(0, 1.15, 0.045);
  const faces = [left, right].map((spots, i) => {
    const picture = drawn(128, 142, (pen) => {
      pen.fillStyle = '#f4c813';
      pen.fillRect(0, 0, 128, 142);
      pen.strokeStyle = pen.fillStyle = '#121212';
      pen.lineWidth = 5;
      pen.strokeRect(4, 4, 120, 134);
      pen.translate(64, 71);
      if (i) pen.scale(-1, 1);
      pen.beginPath();
      for (const [x, y] of [[-34, 0], [8, -50], [36, -50], [-6, 0], [36, 50], [8, 50]] as const) pen.lineTo(x, y);
      pen.fill();
    });
    return placed(board, sheet(picture, night), spots);
  });
  const posts = placed(post, zinc(night), [...left, ...right]);
  [left, right].forEach((spots, k) =>
    spots.forEach(({ x, y, z, heading }, index) => {
      loose.push({ thing: { x, y, z, heading: heading + Math.PI, size: [0.72, 1.55, 0.1], mass: 12, holds: 2.5, stuff: 'steel', feet: [0] }, parts: [{ mesh: faces[k]!, index }, { mesh: posts, index: index + k * left.length }] });
    }),
  );
  return [...faces, posts];
}

/** Green signs with the name of a side road and which way it goes. */
function names(land: Land, night: NightLights, loose: Loose[]): InstancedMesh[] {
  const signs: { spot: SignSpot; name: string; left: boolean }[] = [];
  for (const road of land.roads) {
    if (road.kind === 'street' && !road.record.name.startsWith('Harbor')) continue;
    for (const joint of [road.record.start, road.record.end]) {
      if (!joint || joint.side === 0) continue;
      const main = land.roads[joint.road]!;
      const ahead = AHEAD[main.kind];
      if (!ahead) continue;
      for (const way of [1, -1] as const) {
        const before = joint.s - way * ahead;
        if (!main.record.closed && (before < 5 || before > main.length - 5)) continue;
        const s = main.wrap(before);
        // On the driver's right, looking back at them, where there is room for it.
        const spot = beside(land, main, s, way, way, main.kind === 'highway' ? 2.6 : 1.9);
        if (isBuilt(land, spot.x, spot.z, 1.6)) continue;
        signs.push({ spot, name: road.record.name.startsWith('Harbor') ? 'Town, Vesper Pass' : road.record.name, left: joint.side !== way });
      }
    }
  }
  // Each board is as wide as its text needs. The rest of its row stays unused.
  const shares: number[] = [];
  const row = ROW.tall;
  const picture = drawn(ROW.wide, row * signs.length, (pen) => {
    signs.forEach(({ name, left }, i) => {
      pen.save();
      pen.font = "600 58px 'Overpass Variable', sans-serif";
      const wide = Math.min(Math.ceil(pen.measureText(name).width) + 160, ROW.wide);
      shares.push(wide / ROW.wide);
      pen.translate(0, i * row);
      pen.fillStyle = '#00614a';
      pen.fillRect(0, 0, ROW.wide, row);
      pen.strokeStyle = pen.fillStyle = '#f7f7f2';
      pen.lineWidth = 6;
      pen.beginPath();
      pen.roundRect(9, 8, wide - 18, row - 16, 14);
      pen.stroke();
      pen.textBaseline = 'middle';
      pen.fillText(name, left ? 122 : 38, row / 2 + 5, ROW.wide - 160);
      // The arrow stands on the side it points to.
      pen.translate(left ? 68 : wide - 68, row / 2);
      if (!left) pen.scale(-1, 1);
      pen.beginPath();
      for (const [x, y] of [[-34, 0], [-6, -26], [-6, -9], [32, -9], [32, 9], [-6, 9], [-6, 26]] as const) pen.lineTo(x, y);
      pen.fill();
      pen.restore();
    });
  });
  picture.anisotropy = 8;

  // Each board shows its own row of the picture, as far as its name reaches.
  const { tall, high } = BOARD;
  const card = new PlaneGeometry(1, tall).translate(0, high + tall / 2, 0);
  const cells = new Float32Array(signs.length * 2);
  const posts: SignSpot[] = [];
  const halves = signs.map((_, i) => (shares[i]! * tall * ROW.wide) / ROW.tall / 2);
  signs.forEach(({ spot }, i) => {
    cells.set([shares[i]!, signs.length - 1 - i], i * 2);
    const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
    for (const a of [-0.7, 0.7]) posts.push({ ...spot, x: spot.x - cos * a * halves[i]! + sin * 0.06, z: spot.z + sin * a * halves[i]! + cos * 0.06 });
  });
  card.setAttribute('cell', new InstancedBufferAttribute(cells, 2));
  const cell = varying(attribute<'vec2'>('cell', 'vec2'));
  const boards = placed(card, sheet(picture, night, vec2(uv().x.mul(cell.x), uv().y.add(cell.y).div(signs.length)) as unknown as Node<'vec2'>), signs.map(({ spot }) => spot), halves.map((half) => half * 2));
  const poles = placed(new BoxGeometry(0.07, high + tall + 0.7, 0.07).translate(0, (high + tall - 0.7) / 2, 0), zinc(night), posts);
  signs.forEach(({ spot: { x, y, z, heading } }, index) => {
    const half = halves[index]!;
    loose.push({ thing: { x, y, z, heading: heading + Math.PI, size: [half * 2, high + tall, 0.1], mass: 75, holds: 9, stuff: 'steel', feet: [-0.7 * half, 0.7 * half] }, parts: [{ mesh: boards, index }, { mesh: poles, index: index * 2 }, { mesh: poles, index: index * 2 + 1 }] });
  });
  return [boards, poles];
}

export function drawn(width: number, height: number, draw: (pen: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  draw(canvas.getContext('2d')!);
  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = 4;
  return picture;
}

/** Sheeting that throws headlights straight back. */
export function sheet(picture: CanvasTexture, night: NightLights, at?: Node<'vec2'>): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.55 });
  const color = texture(picture, at).rgb.mul(vec3(0.8)).toVar();
  material.colorNode = color;
  const light = night.shine(vec3(1) as never, { toCar: THROWN_BACK });
  material.emissiveNode = color.mul(min(light, vec3(GLARE)));
  return material;
}

export function zinc(night: NightLights): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.27, 0.275, 0.28), roughness: 0.6 });
  material.emissiveNode = night.shine(vec3(0.27, 0.275, 0.28) as never, { toCar: 0.2 });
  return material;
}

/** Copies of a shape, one for each spot. `wide` stretches them across. */
export function placed(geometry: BufferGeometry, material: MeshStandardNodeMaterial, spots: SignSpot[], wide?: readonly number[]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, spots.length);
  const [matrix, turn, size, at] = [new Matrix4(), new Quaternion(), new Vector3(1, 1, 1), new Vector3()];
  // Shapes are drawn looking along +Z, and a heading of zero looks along -Z.
  spots.forEach(({ x, y, z, heading }, i) => mesh.setMatrixAt(i, matrix.compose(at.set(x, y, z), turn.setFromAxisAngle(UP, heading + Math.PI), size.setX(wide?.[i] ?? 1))));
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}
