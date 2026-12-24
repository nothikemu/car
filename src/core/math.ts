/** Small math helpers shared by the simulation and the renderer. No dependencies. */

export const TAU = Math.PI * 2;

/** Meters in one mile. */
export const MILE = 1609.344;

/** Meters per second in one mile per hour. */
export const MPH = 0.44704;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Brings an angle into (-pi, pi]. */
export function wrapAngle(a: number): number {
  const r = a - TAU * Math.floor((a + Math.PI) / TAU);
  return r <= -Math.PI ? r + TAU : r;
}

export function moveToward(v: number, target: number, maxDelta: number): number {
  if (Math.abs(target - v) <= maxDelta) return target;
  return v + Math.sign(target - v) * maxDelta;
}

/**
 * Follows a target that moves in a straight line from `from` to `to` during `dt`, with a first-order lag.
 * This is the exact solution, not an approximation, so the result does not depend on the frame rate.
 */
export function followRamp(y: number, from: number, to: number, rate: number, dt: number): number {
  if (dt <= 0) return y;
  const lag = (to - from) / dt / rate;
  return to - lag + (y - from + lag) * Math.exp(-rate * dt);
}

/** Rotation about +Y. A positive heading turns left. */
export function quatFromHeading(out: Quat, heading: number): Quat {
  out.x = 0;
  out.y = Math.sin(heading / 2);
  out.z = 0;
  out.w = Math.cos(heading / 2);
  return out;
}

/** Turned to a heading, then nose up by `pitch`, then right side up by `roll`. All in radians. */
export function quatFromAngles(out: Quat, heading: number, pitch: number, roll: number): Quat {
  const [cx, sx] = [Math.cos(pitch / 2), Math.sin(pitch / 2)];
  const [cy, sy] = [Math.cos(heading / 2), Math.sin(heading / 2)];
  const [cz, sz] = [Math.cos(roll / 2), Math.sin(roll / 2)];
  out.x = sx * cy * cz + cx * sy * sz;
  out.y = cx * sy * cz - sx * cy * sz;
  out.z = cx * cy * sz - sx * sy * cz;
  out.w = cx * cy * cz + sx * sy * sz;
  return out;
}

/** Heading of the -Z axis after the rotation, in (-pi, pi]. */
export function headingOf(q: Quat): number {
  return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
}

/** Normalized blend between two rotations along the short way. Meant for rotations that are close together. */
export function blendQuat(out: Quat, a: Quat, b: Quat, t: number): Quat {
  const sign = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
  const x = lerp(a.x, b.x * sign, t);
  const y = lerp(a.y, b.y * sign, t);
  const z = lerp(a.z, b.z * sign, t);
  const w = lerp(a.w, b.w * sign, t);
  const k = 1 / Math.hypot(x, y, z, w);
  out.x = x * k;
  out.y = y * k;
  out.z = z * k;
  out.w = w * k;
  return out;
}
