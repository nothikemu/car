import type { Node, Texture } from 'three/webgpu';
import { clamp, float, floor, Fn, fract, fwidth, If, max, mix, sin, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { uniform } from '../uniforms';
import { groundPosition, turnedGroundPosition } from './surface';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

/** How wet everything is, how full the puddles are, and how hard it rains. 0 to 1 each. Set each frame by the scene. */
export const wetness = uniform(0) as unknown as Float & { value: number };
export const puddles = uniform(0) as unknown as Float & { value: number };
export const rainfall = uniform(0) as unknown as Float & { value: number };
/** Seconds of rain, for its rings. */
export const rainTime = uniform(0) as unknown as Float & { value: number };

/** Rings that drops leave in standing water, as a slope across and along. They fade out where they get too small to see. */
function rings(at: Vec2): Vec2 {
  let slope = vec2(0) as unknown as Vec2;
  for (const [size, shift, pace] of [[0.16, 0, 2.3], [0.1, 7.3, 2.9], [0.23, 3.1, 1.8]] as const) {
    const place = at.div(size).add(shift);
    const cell = floor(place);
    const dice = fract(sin(cell.x.mul(127.1).add(cell.y.mul(311.7)).add(shift)).mul(43758.5453));
    const t = fract(rainTime.mul(pace).add(dice));
    const turn = floor(rainTime.mul(pace).add(dice));
    // Each drop falls somewhere else in its square.
    const spot = vec2(fract(dice.mul(17.3).add(turn.mul(0.618))), fract(dice.mul(39.7).add(turn.mul(0.411)))).mul(0.5).add(0.25);
    const from = fract(place).sub(spot);
    const away = from.length();
    const wave = sin(away.sub(t.mul(0.46)).mul(52)).mul(smoothstep(0.075, 0, away.sub(t.mul(0.46)).abs())).mul(t.oneMinus()).mul(smoothstep(0.5, 0.4, away));
    slope = slope.add(from.div(max(away, 0.01)).mul(wave).mul(smoothstep(rainfall.oneMinus().mul(0.9), rainfall.oneMinus().mul(0.9).add(0.15), dice))) as unknown as Vec2;
  }
  const near = smoothstep(0.03, 0.008, max(fwidth(at.x), fwidth(at.y)));
  // Farther away the rings melt into a general unrest.
  return slope.mul(near).mul(rainfall.sqrt()).mul(0.34) as unknown as Vec2;
}

export interface Soaked {
  color: Vec3Node;
  rough: Float;
  /** What is left of the surface's own relief, and the rings to add to it. */
  relief: Float;
  ripple: Vec2;
  /** Where water stands, 0 to 1. */
  water: Float;
}

/**
 * What rain makes of a surface: darker, smoother, and under water where it lies low. `low` says how deep a spot lies
 * compared to its surroundings, 0 to 1. `porous` is how much water darkens the material: 1 for stone, 0 for paint.
 */
export function soak(color: Vec3Node, rough: Float, { low = float(0) as unknown as Float, porous = 1, film = 0.2 }: { low?: Float; porous?: number | Float; film?: number } = {}): Soaked {
  // Dry roads skip all of this.
  const found = Fn(() => {
    const out = vec3(0).toVar();
    If(max(wetness, puddles).greaterThan(0.002), () => {
      // Even a storm leaves the higher half of a road above the water.
      const deep = smoothstep(0, 0.13, puddles.mul(0.62).sub(low.oneMinus())).mul(smoothstep(0.02, 0.1, puddles)).toVar();
      out.assign(vec3(deep, rings(groundPosition as unknown as Vec2).mul(deep)));
    });
    return out;
  })().toVar();
  const water = found.x as unknown as Float;
  const damp = max(wetness, water).toVar() as unknown as Float;
  const dark = mix(float(1), float(0.5), damp.mul(porous as never));
  return {
    color: color.mul(dark).mul(mix(1, 0.72, water)) as unknown as Vec3Node,
    rough: mix(mix(rough, rough.mul(0.3).add(film * 0.55), damp.mul(0.9)), rainfall.mul(0.05).add(0.028), water) as unknown as Float,
    relief: mix(mix(float(1), float(0.5), damp), float(0.02), water) as unknown as Float,
    ripple: found.yz as unknown as Vec2,
    water,
  };
}

/** Where water gathers on flat ground: broad hollows, and smaller ones within them. world/puddles.ts finds the same ones for the tires. */
export function hollows(noise: Texture): Float {
  const broad = texture(noise, turnedGroundPosition.div(32)).r.mul(0.62).add(texture(noise, groundPosition.div(9.6)).r.mul(0.38));
  return clamp(broad.sub(0.5).mul(1.7).add(0.5), 0, 1) as unknown as Float;
}

/** Drops of water on lacquer and glass: small domes that sit still or creep down, as a slope to tip the normal by. `at` is a place on the surface in meters. */
export function beads(at: Vec2, size = 0.011): { slope: Vec2; drop: Float } {
  let slope = vec2(0) as unknown as Vec2;
  let drop = float(0) as unknown as Float;
  for (const [scale, shift] of [[1, 0], [0.52, 11.7]] as const) {
    const place = at.div(size * scale).add(shift);
    const cell = floor(place);
    const dice = fract(sin(vec3(cell.x.mul(127.1).add(cell.y.mul(311.7)), cell.x.mul(269.5).add(cell.y.mul(183.3)), cell.x.mul(419.2).add(cell.y.mul(371.9)))).mul(43758.5453));
    const radius = dice.z.mul(0.26).add(0.12);
    const from = fract(place).sub(dice.xy.mul(0.4).add(0.3)).div(radius);
    const inside = smoothstep(1, 0.86, from.length()).mul(smoothstep(0.12, 0.3, wetness.mul(1.2).sub(dice.x.mul(0.7))));
    slope = slope.add(from.mul(inside).mul(0.75)) as unknown as Vec2;
    drop = max(drop, inside) as unknown as Float;
  }
  const near = smoothstep(0.75, 0.25, max(fwidth(at.x), fwidth(at.y)).div(size));
  return { slope: slope.mul(near) as unknown as Vec2, drop: drop.mul(near) as unknown as Float };
}
