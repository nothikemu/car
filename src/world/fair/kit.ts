import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3 } from 'three/webgpu';

export type Triple = readonly [number, number, number];

/** What a part is like: its color as shares of light, how much it glows at night, and whether wind moves it. */
export interface Finish {
  color: Triple;
  glow?: number;
}

const UP = new Vector3(0, 1, 0);

/** Collects simple parts into one shape, so that a whole site is drawn in one go. */
export class Kit {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  /** Glow at night, and how freely wind moves a point, 0 to 1. */
  private readonly more: number[] = [];

  /** Adds a shape where the matrix puts it. */
  put(geometry: BufferGeometry, matrix: Matrix4, { color, glow = 0 }: Finish): this {
    const flat = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix);
    const [p, n] = [flat.getAttribute('position'), flat.getAttribute('normal')];
    for (let i = 0; i < p.count; i++) {
      this.position.push(p.getX(i), p.getY(i), p.getZ(i));
      this.normal.push(n.getX(i), n.getY(i), n.getZ(i));
      this.color.push(...color);
      this.more.push(glow, 0);
    }
    return this;
  }

  /** A box around a middle, turned by `yaw` and tipped by `pitch`. */
  box([w, h, d]: Triple, [x, y, z]: Triple, finish: Finish, yaw = 0, pitch = 0): this {
    return this.put(new BoxGeometry(w, h, d), new Matrix4().makeRotationY(yaw).multiply(new Matrix4().makeRotationX(pitch)).setPosition(x, y, z), finish);
  }

  /** A round bar from one point to another. */
  bar(from: Triple, to: Triple, radius: number, finish: Finish, sides = 6): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const way = b.clone().sub(a);
    const long = way.length();
    const turn = new Quaternion().setFromUnitVectors(UP, way.normalize());
    return this.put(new CylinderGeometry(radius, radius, long, sides, 1, true), new Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, new Vector3(1, 1, 1)), finish);
  }

  /** A square lattice girder, as stages are built from. */
  truss(from: Triple, to: Triple, wide: number, finish: Finish): this {
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const way = b.clone().sub(a);
    const long = way.length();
    way.normalize();
    const side = new Vector3().crossVectors(way, Math.abs(way.y) > 0.9 ? new Vector3(1, 0, 0) : UP).normalize();
    const over = new Vector3().crossVectors(side, way);
    const at = (t: number, i: number): Triple => {
      const [s, o] = [[-1, -1], [1, -1], [1, 1], [-1, 1]][i % 4] as [number, number];
      const p = a.clone().addScaledVector(way, t * long).addScaledVector(side, (s * wide) / 2).addScaledVector(over, (o * wide) / 2);
      return [p.x, p.y, p.z];
    };
    for (let i = 0; i < 4; i++) this.bar(at(0, i), at(1, i), 0.03, finish, 5);
    const bays = Math.max(Math.round(long / (wide * 1.25)), 1);
    for (let k = 0; k < bays; k++) for (let i = 0; i < 4; i++) this.bar(at((k + (i % 2)) / bays, i), at((k + 1 - (i % 2)) / bays, i + 1), 0.014, finish, 3);
    return this;
  }

  /** Cloth between four corners, in order around it. `free` says for each how far it can move. */
  cloth(corners: readonly [Triple, Triple, Triple, Triple], finish: Finish, free: readonly [number, number, number, number] = [0, 0, 0, 0], steps = 4): this {
    const [p, q, r, s] = corners.map((c) => new Vector3(...c)) as [Vector3, Vector3, Vector3, Vector3];
    const spot = (u: number, v: number) => p.clone().multiplyScalar((1 - u) * (1 - v)).addScaledVector(q, u * (1 - v)).addScaledVector(r, u * v).addScaledVector(s, (1 - u) * v);
    const loose = (u: number, v: number) => free[0] * (1 - u) * (1 - v) + free[1] * u * (1 - v) + free[2] * u * v + free[3] * (1 - u) * v;
    const n = new Vector3().crossVectors(q.clone().sub(p), s.clone().sub(p)).normalize();
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
          const [u, v] = [(i + a) / steps, (j + b) / steps];
          const at = spot(u, v);
          this.position.push(at.x, at.y, at.z);
          this.normal.push(n.x, n.y, n.z);
          this.color.push(...finish.color);
          this.more.push(finish.glow ?? 0, loose(u, v));
        }
      }
    }
    return this;
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    for (const [name, values, size] of [['position', this.position, 3], ['normal', this.normal, 3], ['tint', this.color, 3], ['more', this.more, 2]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), size));
    geometry.computeBoundingSphere();
    return geometry;
  }
}
