import type { Quat, Vec3 } from '../core/math';

/** A solid thing that moves and turns freely. Everything is in the world's axes unless it says otherwise. */
export class RigidBody {
  /** Center of mass. */
  readonly position: Vec3 = { x: 0, y: 0, z: 0 };
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  readonly orientation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  /** Radians per second about each axis. */
  readonly spin: Vec3 = { x: 0, y: 0, z: 0 };
  /** The body's own axes: right, up and back. */
  readonly right: Vec3 = { x: 1, y: 0, z: 0 };
  readonly up: Vec3 = { x: 0, y: 1, z: 0 };
  readonly back: Vec3 = { x: 0, y: 0, z: 1 };
  /** What was pushed on it since the last step. */
  readonly force: Vec3 = { x: 0, y: 0, z: 0 };
  readonly torque: Vec3 = { x: 0, y: 0, z: 0 };

  /** `inertia` is about the body's right, up and back axes, in kg m². */
  constructor(
    readonly mass: number,
    private readonly inertia: Vec3,
  ) {}

  /** Puts it somewhere, at rest. */
  place(position: Vec3, orientation: Quat): void {
    Object.assign(this.position, position);
    Object.assign(this.orientation, orientation);
    for (const v of [this.velocity, this.spin, this.force, this.torque]) v.x = v.y = v.z = 0;
    this.turnAxes();
  }

  /** A point given to the right, up and back from the center of mass, in the world. */
  point(out: Vec3, x: number, y: number, z: number): Vec3 {
    const { position: p, right: r, up: u, back: b } = this;
    out.x = p.x + r.x * x + u.x * y + b.x * z;
    out.y = p.y + r.y * x + u.y * y + b.y * z;
    out.z = p.z + r.z * x + u.z * y + b.z * z;
    return out;
  }

  /** Speed of the body at a point of the world. */
  speedAt(out: Vec3, at: Vec3): Vec3 {
    const { position: p, velocity: v, spin: w } = this;
    const [x, y, z] = [at.x - p.x, at.y - p.y, at.z - p.z];
    out.x = v.x + w.y * z - w.z * y;
    out.y = v.y + w.z * x - w.x * z;
    out.z = v.z + w.x * y - w.y * x;
    return out;
  }

  /** Pushes at a point of the world. */
  push(at: Vec3, fx: number, fy: number, fz: number): void {
    const { position: p, force: f, torque: t } = this;
    const [x, y, z] = [at.x - p.x, at.y - p.y, at.z - p.z];
    f.x += fx;
    f.y += fy;
    f.z += fz;
    t.x += y * fz - z * fy;
    t.y += z * fx - x * fz;
    t.z += x * fy - y * fx;
  }

  /** A sudden knock at a point, in newton seconds, that changes the speed at once. */
  knock(at: Vec3, jx: number, jy: number, jz: number): void {
    const { position: p, velocity: v, mass } = this;
    const [x, y, z] = [at.x - p.x, at.y - p.y, at.z - p.z];
    v.x += jx / mass;
    v.y += jy / mass;
    v.z += jz / mass;
    this.twist(y * jz - z * jy, z * jx - x * jz, x * jy - y * jx);
  }

  /** How readily a point gives way along a direction: the change in its speed for a knock of one newton second. */
  give(at: Vec3, nx: number, ny: number, nz: number): number {
    const { position: p, right: r, up: u, back: b, inertia: i } = this;
    const [x, y, z] = [at.x - p.x, at.y - p.y, at.z - p.z];
    const [tx, ty, tz] = [y * nz - z * ny, z * nx - x * nz, x * ny - y * nx];
    const [a, c, d] = [tx * r.x + ty * r.y + tz * r.z, tx * u.x + ty * u.y + tz * u.z, tx * b.x + ty * b.y + tz * b.z];
    return 1 / this.mass + (a * a) / i.x + (c * c) / i.y + (d * d) / i.z;
  }

  step(dt: number): void {
    const { position: p, velocity: v, force: f, torque: t, spin: w, orientation: q, mass } = this;
    v.x += (f.x / mass) * dt;
    v.y += (f.y / mass) * dt;
    v.z += (f.z / mass) * dt;
    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;

    this.twist(t.x * dt, t.y * dt, t.z * dt);
    this.wobble(dt);
    const h = dt / 2;
    const [x, y, z, s] = [q.x, q.y, q.z, q.w];
    q.x = x + h * (w.x * s + w.y * z - w.z * y);
    q.y = y + h * (w.y * s + w.z * x - w.x * z);
    q.z = z + h * (w.z * s + w.x * y - w.y * x);
    q.w = s - h * (w.x * x + w.y * y + w.z * z);
    const k = 1 / Math.hypot(q.x, q.y, q.z, q.w);
    q.x *= k;
    q.y *= k;
    q.z *= k;
    q.w *= k;
    this.turnAxes();
    f.x = f.y = f.z = t.x = t.y = t.z = 0;
  }

  /** Changes the spin by a twist in newton meter seconds. It turns more easily about some axes than about others. */
  private twist(x: number, y: number, z: number): void {
    const { right: r, up: u, back: b, inertia: i, spin: w } = this;
    const a = (x * r.x + y * r.y + z * r.z) / i.x;
    const c = (x * u.x + y * u.y + z * u.z) / i.y;
    const d = (x * b.x + y * b.y + z * b.z) / i.z;
    w.x += r.x * a + u.x * c + b.x * d;
    w.y += r.y * a + u.y * c + b.y * d;
    w.z += r.z * a + u.z * c + b.z * d;
  }

  /**
   * A long body tumbling through the air trades spin between its axes. It only trades: without the correction at the end,
   * finite steps would add a little energy each time, and a fast tumble would run away.
   */
  private wobble(dt: number): void {
    const { right: r, up: u, back: b, inertia: i, spin: w } = this;
    const x = w.x * r.x + w.y * r.y + w.z * r.z;
    const y = w.x * u.x + w.y * u.y + w.z * u.z;
    const z = w.x * b.x + w.y * b.y + w.z * b.z;
    const before = i.x * x * x + i.y * y * y + i.z * z * z;
    if (before < 1e-6) return;
    const [a, c, d] = [x + (((i.y - i.z) * y * z) / i.x) * dt, y + (((i.z - i.x) * z * x) / i.y) * dt, z + (((i.x - i.y) * x * y) / i.z) * dt];
    const k = Math.sqrt(before / (i.x * a * a + i.y * c * c + i.z * d * d));
    w.x = (r.x * a + u.x * c + b.x * d) * k;
    w.y = (r.y * a + u.y * c + b.y * d) * k;
    w.z = (r.z * a + u.z * c + b.z * d) * k;
  }

  private turnAxes(): void {
    const { x, y, z, w } = this.orientation;
    const { right: r, up: u, back: b } = this;
    r.x = 1 - 2 * (y * y + z * z);
    r.y = 2 * (x * y + w * z);
    r.z = 2 * (x * z - w * y);
    u.x = 2 * (x * y - w * z);
    u.y = 1 - 2 * (x * x + z * z);
    u.z = 2 * (y * z + w * x);
    b.x = 2 * (x * z + w * y);
    b.y = 2 * (y * z - w * x);
    b.z = 1 - 2 * (x * x + y * y);
  }
}
