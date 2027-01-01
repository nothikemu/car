import { BufferAttribute, BufferGeometry, CustomBlending, Mesh, MeshStandardNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, ZeroFactor, type Node } from 'three/webgpu';
import { attribute, interleavedGradientNoise, positionGeometry, screenCoordinate, step, uniform, varying } from 'three/tsl';
import { smoothstep as ease } from '../core/math';
import { SHUTTER } from './motion-blur';

type Float = Node<'float'>;

/** Cells across a rim when its spokes are measured, and rings and sides of what is drawn. */
const CELLS = 96;
const RINGS = 22;
const SIDES = 44;
/** Spokes end at this share of the rim's radius. Beyond it there is only the lip, which looks the same all around. */
export const LIP = 0.87;
/** How far a wheel turns while the shutter is open, in radians, before its spokes begin to smear, and until they are a haze. */
const SMEARS = { from: 0.22, to: 0.42 };

/** How much of a rim's spokes has dissolved, 0 to 1, at a speed in radians per second. */
export const dissolved = (speed: number): number => ease(SMEARS.from, SMEARS.to, Math.abs(speed) * SHUTTER);

/** What fast spokes look like: for rings from the hub to the lip how much of each they cover, and how far out they stand. */
export interface Haze {
  radius: number;
  cover: Float32Array;
  out: Float32Array;
}

/**
 * Measures a rim. `at` gives a corner of the mesh: along the axle with the outside positive, and the two ways across it.
 * `index` holds three corners for each triangle.
 */
export function hazeOf(at: (i: number) => readonly [number, number, number], index: ArrayLike<number>): Haze {
  let radius = 0;
  for (let i = 0; i < index.length; i++) {
    const [, y, z] = at(index[i]!);
    radius = Math.max(radius, Math.hypot(y, z));
  }
  const high = new Float32Array(CELLS * CELLS).fill(-Infinity);
  const cell = (2 * radius) / CELLS;
  const column = (v: number) => (v + radius) / cell - 0.5;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [at(index[t]!), at(index[t + 1]!), at(index[t + 2]!)];
    const area = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    if (Math.abs(area) < 1e-9) continue;
    for (let i = Math.max(Math.ceil(column(Math.min(a[1], b[1], c[1]))), 0); i <= Math.min(Math.floor(column(Math.max(a[1], b[1], c[1]))), CELLS - 1); i++) {
      for (let j = Math.max(Math.ceil(column(Math.min(a[2], b[2], c[2]))), 0); j <= Math.min(Math.floor(column(Math.max(a[2], b[2], c[2]))), CELLS - 1); j++) {
        const [y, z] = [(i + 0.5) * cell - radius, (j + 0.5) * cell - radius];
        const u = ((y - a[1]) * (c[2] - a[2]) - (z - a[2]) * (c[1] - a[1])) / area;
        const v = ((b[1] - a[1]) * (z - a[2]) - (b[2] - a[2]) * (y - a[1])) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const x = a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]);
        if (x > high[i * CELLS + j]!) high[i * CELLS + j] = x;
      }
    }
  }
  const [cover, out, all] = [new Float32Array(RINGS), new Float32Array(RINGS), new Float32Array(RINGS)];
  for (let i = 0; i < CELLS; i++) {
    for (let j = 0; j < CELLS; j++) {
      const far = Math.hypot((i + 0.5) * cell - radius, (j + 0.5) * cell - radius) / radius / LIP;
      if (far >= 1) continue;
      const ring = Math.floor(far * RINGS);
      all[ring]!++;
      const x = high[i * CELLS + j]!;
      // What lies far back in the wheel is not a spoke.
      if (x < 0) continue;
      cover[ring]!++;
      out[ring]! += x;
    }
  }
  let last = 0;
  for (let k = 0; k < RINGS; k++) {
    last = cover[k]! > 0 ? out[k]! / cover[k]! : last;
    out[k] = last;
    cover[k]! /= Math.max(all[k]!, 1);
  }
  // Nobody sees the steps from ring to ring, but light does.
  const smooth = out.map((v, k) => (v * 2 + out[Math.max(k - 1, 0)]! + out[Math.min(k + 1, RINGS - 1)]!) / 4);
  return { radius, cover, out: smooth };
}

/** A shallow bowl that follows the spokes: eight numbers for each corner, as in `FleetShape`, with the density in the seventh. */
export function bowl({ radius, cover, out }: Haze, side: 1 | -1, kind = 0): { vertices: Float32Array; index: Uint16Array } {
  const vertices = new Float32Array((RINGS + 1) * SIDES * 8);
  const index: number[] = [];
  for (let k = 0; k <= RINGS; k++) {
    const r = (k / RINGS) * radius * LIP;
    const [here, before] = [Math.min(k, RINGS - 1), Math.max(k - 1, 0)];
    const x = (out[here]! + out[before]!) / 2 + 0.003;
    const slope = (out[here]! - out[before]!) / ((radius * LIP) / RINGS);
    const flat = 1 / Math.hypot(1, slope);
    for (let i = 0; i < SIDES; i++) {
      const [s, c] = [Math.sin((i / SIDES) * 2 * Math.PI), Math.cos((i / SIDES) * 2 * Math.PI)];
      vertices.set([side * x, r * c, r * s, side * flat, -slope * flat * c, -slope * flat * s, (cover[here]! + cover[before]!) / 2, kind], (k * SIDES + i) * 8);
      if (k === RINGS) continue;
      const [a, b, d, e] = [k * SIDES + i, k * SIDES + ((i + 1) % SIDES), (k + 1) * SIDES + i, (k + 1) * SIDES + ((i + 1) % SIDES)];
      // Seen from outside the corners go around against the clock.
      index.push(...(side > 0 ? [a, d, b, b, d, e] : [a, b, d, b, e, d]));
    }
  }
  return { vertices, index: new Uint16Array(index) };
}

/** Lets the picture behind shine through, and leaves the mark of what moves as it is. */
export function throughHaze(material: MeshStandardNodeMaterial): void {
  material.transparent = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = ZeroFactor;
  material.blendDstAlpha = OneFactor;
}

/** Whether a spot of a rim is a spoke that has dissolved. `share` is how much of them all has, and `radius` the rim's. */
export const isGone = (share: Float, radius: Float): Float =>
  step(positionGeometry.yz.length(), radius.mul(LIP)).mul(step(interleavedGradientNoise(screenCoordinate.xy), share.sub(0.001))) as unknown as Float;

/** The haze over the wheels of the player's car. */
export class SpokeHaze {
  /** How much of them has dissolved, and how large the rim is, for whichever wheel is being drawn. */
  readonly share = uniform(0).onObjectUpdate(({ object }) => (object?.userData.dissolved as number | undefined) ?? 0) as unknown as Float;
  readonly radius = uniform(0.25).onObjectUpdate(({ object }) => (object?.userData.rim as number | undefined) ?? 0.25) as unknown as Float;
  private readonly material = new MeshStandardNodeMaterial({ roughness: 0.42 });

  /** `color` and `metal` are those of the rims. */
  constructor(color: Node, metal: Node) {
    const { material } = this;
    throughHaze(material);
    material.colorNode = color as Node<'vec3'>;
    material.metalnessNode = metal as Float;
    material.opacityNode = varying(attribute<'float'>('cover', 'float')).mul(this.share);
  }

  /** Measures the mesh of a rim. `side` is 1 for a wheel whose outside is on the right. */
  measure(rim: BufferGeometry, side: 1 | -1): Haze {
    const at = rim.getAttribute('position');
    const index = rim.index ? rim.index.array : Uint32Array.from({ length: at.count }, (_, i) => i);
    return hazeOf((i) => [at.getX(i) * side, at.getY(i), at.getZ(i)], index);
  }

  /** Makes one for a wheel out of what was measured. */
  over(haze: Haze, side: 1 | -1): Mesh {
    const { vertices, index: corners } = bowl(haze, side);
    const geometry = new BufferGeometry();
    const pick = (from: number, size: number) => new BufferAttribute(Float32Array.from({ length: (vertices.length / 8) * size }, (_, k) => vertices[Math.floor(k / size) * 8 + from + (k % size)]!), size);
    geometry.setAttribute('position', pick(0, 3));
    geometry.setAttribute('normal', pick(3, 3));
    geometry.setAttribute('cover', pick(6, 1));
    geometry.setIndex(new BufferAttribute(corners, 1));
    const mesh = new Mesh(geometry, this.material);
    mesh.renderOrder = 2;
    mesh.userData.rim = haze.radius;
    return mesh;
  }
}
