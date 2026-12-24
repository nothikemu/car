import type { Texture } from 'three/webgpu';
import { clamp, positionWorld, sqrt, texture, transformNormalToView, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';

/**
 * Ground position for large, slow patterns. The render origin hops in steps of 480 m, so anything built on this must
 * repeat every 480 m or a divisor of it.
 */
export const groundPosition = vec2(positionWorld.x, positionWorld.z.negate());

/**
 * The same position turned by a 3-4-5 triangle. A pattern of size T laid over it still repeats every 480 m as long as
 * T divides 96, and it hides the grid of a pattern that is not turned.
 */
export const turnedGroundPosition = vec2(
  groundPosition.x.mul(0.8).add(groundPosition.y.mul(0.6)),
  groundPosition.y.mul(0.8).sub(groundPosition.x.mul(0.6)),
);

/** Reads a packed detail map: surface slope in red and green, roughness in blue. */
export function sampleDetail(map: Texture, at: Node<'vec2'>) {
  const packed = texture(map, at);
  return { slope: packed.rg.mul(2).sub(1), roughness: packed.b };
}

/** View-space normal of flat ground whose texture runs along `right` and `ahead` (unit world directions). */
export function flatGroundNormal(slope: Node<'vec2'>, right: Node<'vec3'>, ahead: Node<'vec3'>) {
  const up = sqrt(clamp(slope.dot(slope).oneMinus(), 0.05, 1));
  return transformNormalToView(right.mul(slope.x).add(ahead.mul(slope.y)).add(vec3(0, up, 0)));
}
