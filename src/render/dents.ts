import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector3, Vector4, type Node } from 'three/webgpu';
import { abs, clamp, cross, float, Fn, If, max, min, normalLocal, positionGeometry, sin, texture3D, varying, vec3 } from 'three/tsl';
import { uniform } from './uniforms';
import { smoothstep } from '../core/math';
import type { Blow, Damage } from '../sim/damage';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Points at which the body can give way: across, up and along. In between it bends from one to the next. */
const POINTS = [11, 7, 21] as const;
/** Nothing gives more than this, in meters. */
const MOST = 0.42;
/** Room around the car that the points cover as well. */
const MARGIN = 0.12;
/** A lamp breaks when the metal around it moved this far, in meters. */
const BREAKS = 0.05;

/** How the body of a car is bent: a loose net of points around it, each with the way it was pushed and how much paint is gone there. */
export class Dents {
  /** Push in meters (XYZ) and share of the paint gone, for the points of the net. */
  readonly field = new Float32Array(POINTS[0] * POINTS[1] * POINTS[2] * 4);
  private seen = '';
  private half: readonly [number, number, number] = [1, 1.3, 2.4];
  private done = 0;
  private last = 0;

  /** Sets the size of the car: half its width, its height and half its length. */
  fit(width: number, height: number, length: number): void {
    this.half = [width + MARGIN, height + MARGIN, length + MARGIN];
    this.seen = '';
  }

  /** The net in the car's frame: from its lowest corner to its highest. */
  get box(): { low: [number, number, number]; size: [number, number, number] } {
    const [x, y, z] = this.half;
    return { low: [-x, -MARGIN, -z], size: [2 * x, y + MARGIN, 2 * z] };
  }

  /** Brings the net up to date. Returns whether anything changed. */
  update({ blows, count }: Pick<Damage, 'blows' | 'count'>): boolean {
    const now = `${count}:${count ? blows[count - 1]!.id : 0}`;
    if (now === this.seen) return false;
    // New blows are added. Whoever went back in time starts over.
    if (this.seen === '' || count < this.done || (this.done > 0 && blows[this.done - 1]!.id !== this.last)) {
      this.field.fill(0);
      this.done = 0;
    }
    for (; this.done < count; this.done++) this.bend(blows[this.done]!);
    this.last = count ? blows[count - 1]!.id : 0;
    this.seen = now;
    return true;
  }

  private bend({ x, y, z, nx, ny, nz, deep, wide, scratch }: Blow): void {
    const { low, size } = this.box;
    const [n, m, l] = POINTS;
    for (let k = 0; k < l; k++) {
      const dz = low[2] + (size[2] * k) / (l - 1) - z;
      if (Math.abs(dz) > wide * 1.7) continue;
      for (let j = 0; j < m; j++) {
        // Bodywork folds more along its length than in its height.
        const dy = (low[1] + (size[1] * j) / (m - 1) - y) * 1.15;
        for (let i = 0; i < n; i++) {
          const dx = low[0] + (size[0] * i) / (n - 1) - x;
          const away = Math.hypot(dx, dy, dz);
          const at = (k * m * n + j * n + i) * 4;
          const near = smoothstep(wide * 1.25, wide * 0.15, away);
          if (near === 0) continue;
          // No two points give way alike, or dents would look like thumbprints in clay.
          const own = 0.62 + 0.76 * luck(i * 7 + j * 31 + k * 101);
          const { field } = this;
          for (const [c, push] of [nx, ny, nz].entries()) field[at + c]! += push * deep * near * own;
          const far = Math.hypot(field[at]!, field[at + 1]!, field[at + 2]!);
          if (far > MOST) for (let c = 0; c < 3; c++) field[at + c]! *= MOST / far;
          field[at + 3] = Math.min(field[at + 3]! + scratch * smoothstep(wide * 1.1, wide * 0.1, away) * own, 1);
        }
      }
    }
  }

  /** How far the metal moved at a place in the car's frame, in meters. */
  at(x: number, y: number, z: number): number {
    const { low, size } = this.box;
    const [n, m, l] = POINTS;
    const place = [x, y, z].map((v, c) => Math.min(Math.max(((v - low[c]!) / size[c]!) * (POINTS[c]! - 1), 0), POINTS[c]! - 1.001));
    const [i, j, k] = place.map(Math.floor) as [number, number, number];
    const [s, t, u] = [place[0]! - i, place[1]! - j, place[2]! - k];
    const sum = [0, 0, 0];
    for (let c = 0; c < 8; c++) {
      const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
      const weight = (a ? s : 1 - s) * (b ? t : 1 - t) * (d ? u : 1 - u);
      const at = ((Math.min(k + d, l - 1) * m + Math.min(j + b, m - 1)) * n + Math.min(i + a, n - 1)) * 4;
      for (let v = 0; v < 3; v++) sum[v]! += this.field[at + v]! * weight;
    }
    return Math.hypot(...(sum as [number, number, number]));
  }
}

const luck = (seed: number): number => {
  const v = Math.sin(seed * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/** The dents of the player's car on the graphics card, and lamps that broke with them. */
export class DentedBody {
  readonly dents = new Dents();
  /** What is left of the lamps: left and right in front, left and right behind. */
  readonly lamps = uniform(new Vector4(1, 1, 1, 1));
  private readonly map: Data3DTexture;
  private readonly low = uniform(new Vector3());
  private readonly size = uniform(new Vector3(1, 1, 1));
  private readonly bent = uniform(0);
  /** Share of the paint that is gone where a point of the surface lies. */
  readonly scratched: FloatNode;
  private places: readonly [number, number, number][] = [];

  constructor() {
    const [n, m, l] = POINTS;
    this.map = new Data3DTexture(new Uint16Array(n * m * l * 4), n, m, l);
    this.map.format = RGBAFormat;
    this.map.type = HalfFloatType;
    this.map.minFilter = this.map.magFilter = LinearFilter;
    this.map.needsUpdate = true;
    this.scratched = varying(this.read(positionGeometry as unknown as Vec3Node).w.mul(this.bent)) as unknown as FloatNode;
  }

  private read(at: Vec3Node): Node<'vec4'> {
    const counts = vec3(...POINTS);
    // From the middle of the first point to the middle of the last.
    const place = clamp(at.sub(this.low).div(this.size), 0, 1).mul(counts.sub(1)).add(0.5).div(counts);
    return texture3D(this.map, place, float(0) as never) as unknown as Node<'vec4'>;
  }

  /** Where a point of the body is now. Turns its normal along. For `positionNode`. */
  readonly bend = (): Vec3Node =>
    Fn(() => {
      const at = positionGeometry.toVar();
      If(this.bent.greaterThan(0), () => {
        // Sheet metal does not bend smoothly, it creases.
        const pushed = (p: Vec3Node): Vec3Node => {
          const d = this.read(p).xyz;
          const far = max(max(abs(d.x), abs(d.y)), abs(d.z));
          const crease = sin(p.x.mul(41).add(p.y.mul(23))).mul(sin(p.z.mul(37).sub(p.y.mul(31)))).add(sin(p.z.mul(71).add(p.x.mul(53))).mul(0.5));
          return d.mul(crease.mul(0.2).add(1)).add(vec3(0.3, 0.5, 0.2).mul(crease).mul(min(far, 0.12)).mul(0.16)) as unknown as Vec3Node;
        };
        const n = normalLocal;
        const across = cross(n, abs(n.y).lessThan(0.9).select(vec3(0, 1, 0), vec3(1, 0, 0))).normalize().toVar() as unknown as Vec3Node;
        const along = cross(n, across).toVar() as unknown as Vec3Node;
        const step = 0.02;
        const here = pushed(at as unknown as Vec3Node).toVar();
        const a = across.mul(step).add(pushed(at.add(across.mul(step)) as unknown as Vec3Node)).sub(here);
        const b = along.mul(step).add(pushed(at.add(along.mul(step)) as unknown as Vec3Node)).sub(here);
        normalLocal.assign(cross(a, b).normalize());
        at.addAssign(here);
      });
      return at;
    })() as unknown as Vec3Node;

  /** Fits the net to a car, and tells where its four lamps are. */
  fit({ halfWidth, height, halfLength }: { halfWidth: number; height: number; halfLength: number }, front: { up: number; ahead: number }): void {
    this.dents.fit(halfWidth, height, halfLength);
    const side = halfWidth * 0.72;
    this.places = [[-side, front.up, -front.ahead], [side, front.up, -front.ahead], [-side, front.up + 0.08, halfLength * 0.96], [side, front.up + 0.08, halfLength * 0.96]];
    const { low, size } = this.dents.box;
    this.low.value.set(...low);
    this.size.value.set(...size);
  }

  update(damage: Pick<Damage, 'blows' | 'count'>): void {
    const { dents, map } = this;
    if (!dents.update(damage)) return;
    const data = map.image.data as Uint16Array;
    dents.field.forEach((v, i) => (data[i] = DataUtils.toHalfFloat(v)));
    map.needsUpdate = true;
    this.bent.value = damage.count > 0 ? 1 : 0;
    const left = this.places.map(([x, y, z]) => (dents.at(x, y, z) > BREAKS ? 0 : 1));
    this.lamps.value.set(left[0] ?? 1, left[1] ?? 1, left[2] ?? 1, left[3] ?? 1);
  }
}
