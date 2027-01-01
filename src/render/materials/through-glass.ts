import { Color, type Node } from 'three/webgpu';
import { Fn, If, abs, clamp, float, floor, fract, max, min, mix, sign, sin, smoothstep, sqrt, step, vec3 } from 'three/tsl';
import { uniform } from '../uniforms';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;

/** What the world outside sends through a car's windows, near the horizon. The scene keeps it up to date. */
export const outsideLight = uniform(new Color(0.5, 0.56, 0.62));

/** Share of light that gets through one pane. */
const TINT = 0.62;
/** Seats, headrests and the driver as smooth lumps: middle and radii in meters, with heights above the lower edge of the windows and distances behind the seat. */
const LUMPS: readonly { at: readonly [number, number, number]; radii: readonly [number, number, number]; color: readonly [number, number, number] | 'shirt' | 'skin'; both?: boolean }[] = [
  { at: [-0.37, -0.1, 0], radii: [0.25, 0.4, 0.11], color: [0.02, 0.019, 0.018], both: true },
  { at: [-0.37, 0.27, 0.03], radii: [0.13, 0.1, 0.06], color: [0.02, 0.019, 0.018], both: true },
  // The driver: shoulders and a head.
  { at: [-0.37, -0.12, -0.12], radii: [0.235, 0.3, 0.14], color: 'shirt' },
  { at: [-0.37, 0.27, -0.1], radii: [0.083, 0.125, 0.105], color: 'skin' },
];

/**
 * What one sees through a window, without anything being there: a ray runs on into a box with seats and a driver in it,
 * and out through the windows on the other side. `at` and `toward` are in the car's frame. `room` tells the height of the
 * windows' lower edge and of the roof, how far behind the car's middle the seats stand, and half the width of the cabin,
 * plus twice the number of whoever drives: 0 for nobody.
 */
export const throughGlass = /*@__PURE__*/ Fn(([at, toward, room]: [Vec3Node, Vec3Node, Vec4Node]) => {
  const who = floor(room.w.div(2)).toVar();
  const [belt, roof, seat, half] = [room.x, room.y, room.z, room.w.sub(who.mul(2))];
  // Everybody wears something else, and looks a little different.
  const chance = (k: number) => fract(sin(who.mul(12.99).add(k)).mul(437.58));
  const shirt = mix(vec3(0.05, 0.055, 0.07), vec3(chance(1), chance(2), chance(3)).pow(2).mul(0.35).add(0.02), step(1.5, who));
  const skin = mix(vec3(0.17, 0.1, 0.07), mix(vec3(0.05, 0.028, 0.018), vec3(0.3, 0.19, 0.13), chance(4)), step(1.5, who));
  const d = toward.normalize().toVar();
  const safe = sign(d).mul(max(abs(d), 1e-4)).toVar();
  // Where the ray leaves the cabin: through a side, the front or back, the roof or the floor.
  const low = vec3(half.negate(), belt.sub(0.5), seat.sub(1.45));
  const high = vec3(half, roof, seat.add(1.35));
  const far = max(low.sub(at).div(safe), high.sub(at).div(safe)).toVar();
  const way = min(far.x, min(far.y, far.z)).toVar();
  const out = at.add(d.mul(way)).toVar();

  // Out through glass one sees the world, and above and below it the lining.
  const window = smoothstep(belt.sub(0.01), belt.add(0.02), out.y).mul(smoothstep(roof.sub(0.03), roof.sub(0.09), out.y));
  const seen = mix(vec3(0.011, 0.0105, 0.01), (outsideLight as unknown as Vec3Node).mul(TINT), window).toVar();

  const nearest = way.toVar();
  for (const { at: [x, y, z], radii, color, both } of LUMPS) {
    for (const side of both ? [1, -1] : [1]) {
      const r = vec3(...radii);
      const p = at.sub(vec3(float(x * side), belt.add(y), seat.add(z))).div(r).toVar();
      const q = d.div(r).toVar();
      const a = q.dot(q);
      const b = p.dot(q);
      const inside = b.mul(b).sub(a.mul(p.dot(p).sub(1))).toVar();
      const there = typeof color === 'string' ? inside.greaterThan(0).and(who.greaterThan(0.5)) : inside.greaterThan(0);
      If(there, () => {
        const t = b.negate().sub(sqrt(inside)).div(a).toVar();
        If(t.greaterThan(0).and(t.lessThan(nearest)), () => {
          nearest.assign(t);
          const normal = p.add(q.mul(t)).div(r).normalize();
          // Daylight comes in from the sides and the front, hardly any from above.
          const lit = clamp(abs(normal.x).mul(0.5).add(normal.z.negate().mul(0.35)).add(normal.y.mul(0.2)).add(0.25), 0.08, 1) as FloatNode;
          const cloth = color === 'shirt' ? shirt : color === 'skin' ? skin : vec3(...color);
          seen.assign((cloth as unknown as Vec3Node).mul(outsideLight as unknown as Vec3Node).mul(lit).mul(2.2));
        });
      });
    }
  }
  return seen.mul(TINT);
}) as unknown as (at: Vec3Node, toward: Vec3Node, room: Vec4Node) => Vec3Node;
