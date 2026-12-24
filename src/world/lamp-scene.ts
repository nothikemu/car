import { BoxGeometry, Color, CylinderGeometry, CatmullRomCurve3, Group, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, SphereGeometry, TubeGeometry, Vector3, type BufferGeometry } from 'three/webgpu';
import { normalLocal, positionLocal, uniform, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAMP_COLOR, type NightLights } from '../render/night';
import { ARM, LAMP_HEIGHT, type LampRow } from './lamps';

const UP = new Vector3(0, 1, 0);
const LENS_BRIGHTNESS = 60;

/** Galvanized poles with an arm over the road and a flat lamp at its end, all along the lit parts of the highway. */
export function createLampScene({ lamps }: LampRow, night: NightLights): Group {
  // Drawn around the light itself: the road runs along z, and the pole stands to the right.
  const pole = new CylinderGeometry(0.055, 0.1, LAMP_HEIGHT - 0.25, 10, 1).translate(ARM, (LAMP_HEIGHT - 0.25) / 2, 0);
  const foot = new CylinderGeometry(0.15, 0.17, 0.5, 10, 1).translate(ARM, 0.25, 0);
  const bend = new CatmullRomCurve3([new Vector3(ARM, LAMP_HEIGHT - 0.6, 0), new Vector3(ARM * 0.93, LAMP_HEIGHT - 0.05, 0), new Vector3(ARM * 0.6, LAMP_HEIGHT + 0.16, 0), new Vector3(0.25, LAMP_HEIGHT + 0.1, 0)]);
  const arm = new TubeGeometry(bend, 14, 0.04, 8);
  const housing = new BoxGeometry(0.66, 0.085, 0.27).translate(0, LAMP_HEIGHT + 0.06, 0);
  // A bowl below the housing, so the light is seen from far down the road.
  const lens = new SphereGeometry(1, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(0.27, 0.085, 0.12).translate(0, LAMP_HEIGHT + 0.02, 0);

  const steel = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.34, 0.35, 0.355), metalness: 0.65, roughness: 0.5 });
  // Thinner than a shadow pixel from afar, poles would leave dashes on the grass. Their shadows are drawn stouter.
  steel.castShadowPositionNode = positionLocal.add(normalLocal.mul(0.1));
  steel.emissiveNode = night.shine(vec3(0.16, 0.165, 0.17), { toCar: 0.1 });
  const glass = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.6, 0.6, 0.58), roughness: 0.2 });
  glass.emissiveNode = uniform(LAMP_COLOR.clone().multiplyScalar(LENS_BRIGHTNESS)).mul(night.on);

  const group = new Group();
  group.name = 'lamps';
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const one = new Vector3(1, 1, 1);
  const metal = mergeGeometries([pole, foot, arm, housing].map((part) => part.toNonIndexed())) as BufferGeometry;
  for (const [geometry, material] of [[metal, steel], [lens, glass]] as const) {
    const mesh = new InstancedMesh(geometry, material, lamps.length);
    lamps.forEach(({ x, z, heading }, i) => mesh.setMatrixAt(i, matrix.compose(new Vector3(x, 0, z), turn.setFromAxisAngle(UP, heading), one)));
    mesh.castShadow = material === steel;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}
