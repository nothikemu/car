import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { attribute, float, max, positionGeometry, sin, smoothstep, varying, vec3 } from 'three/tsl';
import { uniform } from '../../render/uniforms';
import type { NightLights } from '../../render/night';
import type { Triple } from './kit';

type Vec3Node = Node<'vec3'>;

/** Widest radius and height of an envelope, in meters, and how it is sewn together. */
const SIZE = { radius: 8.4, high: 19.5, gores: 24, rings: 22 };
const BASKET = 5.2;
type Pattern = (gore: number, ring: number) => number;
const PATTERNS: readonly Pattern[] = [
  (gore) => Math.floor(gore / 2) % 3,
  (gore, ring) => Math.floor((ring + (gore % 12 < 6 ? gore % 6 : 6 - (gore % 6))) / 3) % 3,
  (gore, ring) => (ring < 5 ? 1 : ring < 15 ? (gore % 4 < 2 ? 0 : 2) : 1),
  (gore, ring) => Math.floor((gore + ring) / 4) % 3,
];
const COLORS: readonly (readonly [Triple, Triple, Triple])[] = [
  [[0.55, 0.06, 0.04], [0.75, 0.68, 0.56], [0.72, 0.33, 0.03]],
  [[0.02, 0.2, 0.24], [0.72, 0.68, 0.6], [0.62, 0.11, 0.07]],
  [[0.14, 0.04, 0.16], [0.7, 0.32, 0.04], [0.6, 0.09, 0.12]],
  [[0.72, 0.46, 0.04], [0.05, 0.1, 0.24], [0.72, 0.68, 0.6]],
];

/** Where a balloon is: on the map, how high above the sea, and how far it drifts about, in meters. */
export interface Berth {
  x: number;
  y: number;
  z: number;
  drift: number;
}

/** Hot-air balloons. Some are tied up at the festival, others hang over the island, and at night their burners light them up. */
export class Balloons {
  readonly group = new Group();
  private readonly time = uniform(0);
  private readonly craft: { mesh: Mesh; berth: Berth; phase: number }[] = [];

  constructor(berths: readonly Berth[], night: NightLights) {
    this.group.name = 'balloons';
    const shapes = PATTERNS.map((pattern, i) => shape(pattern, COLORS[i]!));
    berths.forEach((berth, i) => {
      const phase = i * 1.37;
      const mesh = new Mesh(shapes[i % shapes.length]!, this.createMaterial(night, phase));
      mesh.castShadow = berth.drift < 5;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      this.craft.push({ mesh, berth, phase });
    });
  }

  private createMaterial(night: NightLights, phase: number): MeshStandardNodeMaterial {
    const material = new MeshStandardNodeMaterial({ roughness: 0.62 });
    const tint = varying(attribute<'vec3'>('tint', 'vec3')) as unknown as Vec3Node;
    material.colorNode = tint;
    // Bursts of the burner, a few seconds each, and the sun shining through the cloth by day.
    const t = this.time.add(phase * 3);
    const burner = smoothstep(0.1, 0.5, sin(t.mul(0.55))).mul(sin(t.mul(31)).mul(0.08).add(0.92)).mul(0.9).add(0.1);
    const low = smoothstep(SIZE.high + BASKET, BASKET, positionGeometry.y);
    const cloth = smoothstep(BASKET - 0.2, BASKET + 0.2, positionGeometry.y);
    material.emissiveNode = tint.mul(vec3(1, 0.74, 0.45)).mul(burner).mul(low.mul(1.7).add(0.35)).mul(night.on).mul(cloth).mul(2.1).add(tint.mul(max(float(0.3), 0)).mul(cloth).mul(night.on.oneMinus()).mul(0.5));
    return material;
  }

  /** `wind` in m/s. In strong wind and rain the free ones stay away. */
  update(dt: number, wind: number, rain: number): void {
    this.time.value = (this.time.value + dt) % 3600;
    const t = this.time.value;
    const fit = wind < 8 && rain < 0.05;
    for (const { mesh, berth, phase } of this.craft) {
      const free = berth.drift > 5;
      mesh.visible = !free || fit;
      const slow = free ? 0.011 : 0.16;
      mesh.position.set(berth.x + Math.sin(t * slow + phase) * berth.drift, berth.y + Math.sin(t * slow * 1.7 + phase * 2) * (free ? 14 : 0), berth.z + Math.cos(t * slow * 0.83 + phase) * berth.drift);
      const lean = free ? 0.02 : 0.045;
      mesh.rotation.set(Math.sin(t * 0.31 + phase) * lean, phase + t * (free ? 0.012 : 0), Math.sin(t * 0.27 + phase * 1.3) * lean);
    }
  }
}

/** An envelope with its basket, standing on the ground. */
function shape(pattern: Pattern, colors: readonly [Triple, Triple, Triple]): BufferGeometry {
  const { radius, high, gores, rings } = SIZE;
  const position: number[] = [];
  const normal: number[] = [];
  const tint: number[] = [];
  /** Half the width of the envelope at a share of its height: a drop upside down, open at the bottom. */
  const wide = (t: number) => {
    const s = Math.min(t, 1);
    return radius * (s < 0.62 ? 0.15 + 0.85 * Math.sin((s / 0.62) * (Math.PI / 2)) ** 0.9 : Math.sqrt(Math.max(1 - ((s - 0.62) / 0.38) ** 2, 0)));
  };
  const point = (gore: number, ring: number) => {
    const t = ring / rings;
    const angle = (gore / gores) * 2 * Math.PI;
    // The cloth bulges between the tapes that carry it.
    const r = wide(t);
    return [Math.cos(angle) * r, BASKET + t * high, Math.sin(angle) * r] as const;
  };
  const add = (corners: readonly (readonly [number, number, number])[], color: Triple, smooth: boolean) => {
    const [a, b, c] = corners as [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(...(n as [number, number, number])) || 1;
    for (const p of corners) {
      position.push(...p);
      if (smooth) {
        const middle = BASKET + high * 0.58;
        const out = [p[0], (p[1] - middle) * 0.72, p[2]] as const;
        const far = Math.hypot(...out) || 1;
        normal.push(out[0] / far, out[1] / far, out[2] / far);
      } else normal.push(n[0]! / long, n[1]! / long, n[2]! / long);
      tint.push(...color);
    }
  };
  for (let ring = 0; ring < rings; ring++) {
    for (let gore = 0; gore < gores; gore++) {
      const [a, b, c, d] = [point(gore, ring), point(gore + 1, ring), point(gore + 1, ring + 1), point(gore, ring + 1)];
      const color = colors[pattern(gore, ring)]!;
      add([a, c, b], color, true);
      add([a, d, c], color, true);
    }
  }
  // The basket, its rim, and the ropes.
  const [w, h] = [0.72, 1.15];
  const wicker: Triple = [0.24, 0.13, 0.055];
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: Triple) => {
    const v = (i: number) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0] as const;
    for (const [p, q, r, s] of [[0, 2, 3, 1], [5, 7, 6, 4], [4, 6, 2, 0], [1, 3, 7, 5], [2, 6, 7, 3], [4, 0, 1, 5]] as const) {
      add([v(p), v(q), v(r)], color, false);
      add([v(p), v(r), v(s)], color, false);
    }
  };
  box(-w, w, 0, h, -w, w, wicker);
  box(-w - 0.05, w + 0.05, h - 0.1, h + 0.04, -w - 0.05, w + 0.05, [0.07, 0.035, 0.018]);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const [r, top] = [0.025, BASKET + 0.15];
    const [tx, tz] = [x * 0.95, z * 0.95];
    for (const [dx, dz] of [[r, 0], [0, r]] as const) {
      add([[x * w - dx, h, z * w - dz], [tx - dx, top, tz - dz], [tx + dx, top, tz + dz]], [0.05, 0.05, 0.05], false);
      add([[x * w - dx, h, z * w - dz], [tx + dx, top, tz + dz], [x * w + dx, h, z * w + dz]], [0.05, 0.05, 0.05], false);
    }
  }
  const geometry = new BufferGeometry();
  for (const [name, values] of [['position', position], ['normal', normal], ['tint', tint]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), 3));
  geometry.computeBoundingSphere();
  return geometry;
}
