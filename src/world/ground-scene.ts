import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import type { Assets } from '../render/assets';
import type { NightLights } from '../render/night';
import { createGroundMaterial } from '../render/materials/ground';

/** Just below the road, so the two never fight over the same pixels. */
const GROUND_LEVEL = -0.02;
const FIRST_RING = 3;
const RING_GROWTH = 1.5;
/** Far enough to run under the foot of the hills from anywhere on the loop. */
const GROUND_RADIUS = 15000;
const SPOKES = 64;

/**
 * Open grassland, as rings that tighten toward the camera. Keep it centered under the camera: huge triangles next to
 * the viewer are drawn with depth errors of up to a meter, enough for the ground to swallow the road. Its pattern comes
 * from world position, so moving the mesh does not move the grass.
 */
export function createGround(assets: Assets, night: NightLights): Mesh {
  const radii = [0];
  for (let r = FIRST_RING; r < GROUND_RADIUS; r *= RING_GROWTH) radii.push(r);
  radii.push(GROUND_RADIUS);

  const positions = new Float32Array(radii.length * SPOKES * 3);
  const normals = new Float32Array(positions.length);
  const index: number[] = [];
  radii.forEach((r, ring) => {
    for (let k = 0; k < SPOKES; k++) {
      const angle = (k / SPOKES) * 2 * Math.PI;
      const v = ring * SPOKES + k;
      positions.set([Math.cos(angle) * r, 0, Math.sin(angle) * r], v * 3);
      normals[v * 3 + 1] = 1;
      if (ring > 0) {
        const next = ring * SPOKES + ((k + 1) % SPOKES);
        index.push(v - SPOKES, next, v, v - SPOKES, next - SPOKES, next);
      }
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(index);
  const ground = new Mesh(geometry, createGroundMaterial(assets, night));
  ground.name = 'ground';
  ground.position.y = GROUND_LEVEL;
  ground.receiveShadow = true;
  ground.frustumCulled = false;
  // After the road and the car, so grass hidden behind them is not shaded.
  ground.renderOrder = 1;
  return ground;
}

/** Two ranges of hills around the highway, in world coordinates, so the horizon is not a ruler line. */
export function createHills(centerX: number, centerZ: number): Group {
  const group = new Group();
  group.name = 'hills';
  group.position.set(centerX, 0, centerZ);
  group.add(
    createRange({ radius: 5800, depth: 1900, height: 230, seed: 11, color: new Color().setRGB(0.085, 0.078, 0.04) }),
    createRange({ radius: 9200, depth: 4200, height: 780, seed: 47, color: new Color().setRGB(0.06, 0.06, 0.045) }),
  );
  return group;
}

/** Repeatable value from 0 to 1 for a grid point. */
function hash(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Smooth noise from 0 to 1 that repeats every `period` cells along x, so it can wrap around a circle. */
function ringNoise(x: number, y: number, period: number, seed: number): number {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const at = (dx: number, dy: number) => hash((((ix + dx) % period) + period) % period, iy + dy, seed);
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

/** Eroded-looking hills on a ring: sharp crests from folded noise, rising from the plain and falling away behind. */
function createRange({ radius, depth, height, seed, color }: { radius: number; depth: number; height: number; seed: number; color: Color }): Mesh {
  const around = 600;
  const rows = 26;
  const positions = new Float32Array(around * (rows + 1) * 3);
  const index: number[] = [];

  const elevation = (turn: number, t: number) => {
    let [sum, amplitude, total, crest] = [0, 1, 0, 1];
    for (let octave = 0; octave < 5; octave++) {
      const cells = 22 * 2 ** octave;
      const fold = 1 - Math.abs(2 * ringNoise(turn * cells, t * 2.6 * 2 ** octave, cells, seed + octave) - 1);
      sum += fold * fold * amplitude * crest;
      crest = Math.min(1, fold * 1.6);
      total += amplitude;
      amplitude *= 0.5;
    }
    const massif = 0.35 + 0.95 * ringNoise(turn * 7, 0.5, 7, seed + 20);
    return (sum / total) * massif * Math.sin(Math.PI * Math.min(t * 1.02, 1)) ** 0.8;
  };

  for (let i = 0; i < around; i++) {
    const turn = i / around;
    const [cos, sin] = [Math.cos(turn * 2 * Math.PI), Math.sin(turn * 2 * Math.PI)];
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      const r = radius + depth * t;
      positions.set([cos * r, -25 + (height * 1.9 + 25) * elevation(turn, t), sin * r], (i * (rows + 1) + j) * 3);
      if (j < rows) {
        const a = i * (rows + 1) + j;
        const b = ((i + 1) % around) * (rows + 1) + j;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const material = new MeshStandardNodeMaterial({ roughness: 1 });
  // As a shader node on purpose. three.js never refreshes still objects with a plain material, and these would keep
  // the haze of the first time of day they were drawn in.
  material.colorNode = vec3(color.r, color.g, color.b);
  return new Mesh(geometry, material);
}
