import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three/webgpu';
import { vec3 } from 'three/tsl';
import type { Assets } from '../render/assets';
import type { NightLights } from '../render/night';
import { createRoadMaterial, createVergeMaterial } from '../render/materials/road';
import { CHUNK, ROAD_LEFT, ROAD_RIGHT } from './highway';
import { buildRibbon } from './ribbon';
import type { RoadPath } from './road-path';

const VERGE_WIDTH = 1.8;
const POST_SPACING = 40;
const POST_HEIGHT = 1.0;
const UP = new Vector3(0, 1, 0);

/** The whole highway: pavement, gravel edges and roadside posts, in world coordinates. */
export function createRoadScene(path: RoadPath, assets: Assets, night: NightLights): Group {
  const group = new Group();
  group.name = 'highway';
  const road = createRoadMaterial(assets, night);
  const verge = createVergeMaterial(assets, VERGE_WIDTH, night);

  const chunks = Math.round(path.length / CHUNK);
  for (let i = 0; i < chunks; i++) {
    const [from, to] = [i * CHUNK, (i + 1) * CHUNK];
    group.add(strip(path, from, to, ROAD_LEFT, ROAD_RIGHT, road));
    for (const [left, right] of [[ROAD_LEFT - VERGE_WIDTH, ROAD_LEFT], [ROAD_RIGHT, ROAD_RIGHT + VERGE_WIDTH]] as const) {
      const edge = strip(path, from, to, left, right, verge);
      edge.position.y = 0.002;
      group.add(edge);
    }
  }
  group.add(...createPosts(path, night));
  return group;
}

function strip(path: RoadPath, from: number, to: number, left: number, right: number, material: Material): Mesh {
  const ribbon = buildRibbon(path, from, to, left, right);
  const vertices = ribbon.positions.length / 3;
  const normals = new Float32Array(vertices * 3);
  const rights = new Float32Array(vertices * 3);
  for (let v = 0; v < vertices; v++) {
    normals[v * 3 + 1] = 1;
    const { heading } = path.pointAt(from + ribbon.uvs[v * 2 + 1]!);
    rights[v * 3] = Math.cos(heading);
    rights[v * 3 + 2] = -Math.sin(heading);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(ribbon.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(ribbon.uvs, 2));
  geometry.setAttribute('roadRight', new BufferAttribute(rights, 3));
  geometry.setIndex(new BufferAttribute(ribbon.indices, 1));
  geometry.computeBoundingSphere();

  const mesh = new Mesh(geometry, material);
  mesh.position.set(ribbon.origin.x, 0, ribbon.origin.z);
  mesh.receiveShadow = true;
  return mesh;
}

/** White marker posts with reflectors, which make speed readable on an open road. */
function createPosts(path: RoadPath, night: NightLights): InstancedMesh[] {
  const spots: { x: number; z: number; heading: number }[] = [];
  for (let s = POST_SPACING / 2; s < path.length; s += POST_SPACING) {
    spots.push(path.offsetAt(s, ROAD_LEFT - 1.1), path.offsetAt(s, ROAD_RIGHT + 1.1));
  }

  const shaft = new BoxGeometry(0.1, POST_HEIGHT, 0.028).translate(0, POST_HEIGHT / 2, 0);
  const reflector = new BoxGeometry(0.07, 0.11, 0.004).translate(0, POST_HEIGHT - 0.14, 0.016);
  const white = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.62, 0.62, 0.6), roughness: 0.55 });
  const amber = new MeshStandardNodeMaterial({ color: new Color().setRGB(0.75, 0.24, 0.02), roughness: 0.25 });

  white.emissiveNode = night.shine(vec3(0.62, 0.62, 0.6), { toCar: 0.1 });
  // Reflectors send headlights straight back, so they are the first thing seen on a dark road.
  amber.emissiveNode = night.shine(vec3(0.95, 0.42, 0.05), { toCar: 45 });

  const matrix = new Matrix4();
  const turn = new Quaternion();
  const one = new Vector3(1, 1, 1);
  return ([[shaft, white], [reflector, amber]] as const).map(([geometry, material]) => {
    const mesh = new InstancedMesh(geometry, material, spots.length);
    spots.forEach(({ x, z, heading }, i) => {
      mesh.setMatrixAt(i, matrix.compose(new Vector3(x, 0, z), turn.setFromAxisAngle(UP, heading), one));
    });
    mesh.castShadow = geometry === shaft;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  });
}
