import { BoxGeometry, CatmullRomCurve3, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, SphereGeometry, TubeGeometry, Vector3, type BufferGeometry } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { uniform } from '../../render/uniforms';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAMP_COLOR, type NightLights } from '../../render/night';
import type { Loose } from '../breakables';
import { ARM, LAMP_HEIGHT, type Lamp, type Lamps } from './lamps';

const UP = new Vector3(0, 1, 0);
const LENS_BRIGHTNESS = 60;
/** Lamps in one square of the map are drawn together. */
const SQUARE = 900;

/** Galvanized poles with an arm over the road and a flat lamp at its end. `loose` gets everything that a car can knock over. */
export function createLampsView({ all }: Lamps, night: NightLights, loose: Loose[]): Group {
  // Drawn around the light itself: the road runs along z, and the pole stands to the right.
  const tall = LAMP_HEIGHT;
  const pole = new CylinderGeometry(0.055, 0.1, tall - 0.25, 9, 1, true).translate(ARM, -tall / 2 - 0.125, 0);
  const foot = new CylinderGeometry(0.15, 0.17, 0.9, 9, 1).translate(ARM, 0.05 - tall, 0);
  const bend = new CatmullRomCurve3([new Vector3(ARM, -0.6, 0), new Vector3(ARM * 0.93, -0.05, 0), new Vector3(ARM * 0.6, 0.16, 0), new Vector3(0.25, 0.1, 0)]);
  const arm = new TubeGeometry(bend, 9, 0.04, 5);
  const housing = new BoxGeometry(0.66, 0.085, 0.27).translate(0, 0.06, 0);
  // A bowl below the housing, so the light is seen from far down the road.
  const lens = new SphereGeometry(1, 10, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.27, 0.085, 0.12).translate(0, 0.02, 0);

  const steel = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.34, 0.35, 0.355), metalness: 0.65, roughness: 0.5 });
  steel.emissiveNode = night.shine(vec3(0.16, 0.165, 0.17), { toCar: 0.1 });
  const glass = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.6, 0.6, 0.58), roughness: 0.2 });
  glass.emissiveNode = uniform(LAMP_COLOR.clone().multiplyScalar(LENS_BRIGHTNESS)).mul(night.on);

  const group = new Group();
  group.name = 'lamps';
  const [matrix, turn, size] = [new Matrix4(), new Quaternion(), new Vector3()];
  const metal = mergeGeometries([pole, foot, arm, housing].map((part) => part.toNonIndexed())) as BufferGeometry;
  const squares = new Map<string, Lamp[]>();
  for (const lamp of all) {
    const key = `${Math.floor(lamp.x / SQUARE)}/${Math.floor(lamp.z / SQUARE)}`;
    squares.set(key, [...(squares.get(key) ?? []), lamp]);
  }
  for (const lamps of squares.values()) {
    const { x: ox, z: oz } = lamps[0]!;
    const parts = lamps.map((): Loose['parts'] => []);
    for (const [geometry, material] of [[metal, steel], [lens, glass]] as const) {
      const mesh = new InstancedMesh(geometry, material, lamps.length);
      lamps.forEach(({ x, y, z, heading, scale }, i) => mesh.setMatrixAt(i, matrix.compose(new Vector3(x - ox, y, z - oz), turn.setFromAxisAngle(UP, heading), size.setScalar(scale))));
      // No shadows: seen from the road, a pole's is thinner than a pixel and breaks up into crawling dashes.
      mesh.receiveShadow = true;
      mesh.position.set(ox, 0, oz);
      mesh.computeBoundingSphere();
      // A lamp that fell may lie outside of where they all stood.
      mesh.boundingSphere!.radius += LAMP_HEIGHT;
      group.add(mesh);
      parts.forEach((list, index) => list.push({ mesh, index, glass: material === glass }));
    }
    lamps.forEach((lamp, i) => {
      const { x, y, z, heading, scale } = lamp;
      const [out, tall_] = [ARM * scale, LAMP_HEIGHT * scale];
      loose.push({ thing: { x: x + Math.cos(heading) * out, y: y - tall_, z: z - Math.sin(heading) * out, heading, size: [0.24 * scale, tall_, 0.24 * scale], mass: 150 * scale * scale, holds: 16 * scale, stuff: 'steel' }, parts: parts[i]!, lamp });
    });
  }
  return group;
}
