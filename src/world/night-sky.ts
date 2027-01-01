import type { Node, Texture } from 'three/webgpu';
import { clamp, dot, exp, float, floor, fract, fwidth, hash, max, mix, pow, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { Vector3 } from 'three/webgpu';
import { TO_MOON } from './daylight';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

const HORIZON = vec3(0.0165, 0.0196, 0.0275);
const ZENITH = vec3(0.003, 0.0043, 0.0085);
/** Glow of a town beyond the hills. */
const TOWN = new Vector3(-0.75, 0, -0.66).normalize();

/** Brightness of the empty sky in a direction. */
export function nightAir(direction: Vec3Node): Vec3Node {
  const up = clamp(direction.y, 0, 1);
  const base = mix(HORIZON, ZENITH, pow(up, float(0.42)));
  const level = vec3(direction.x, 0, direction.z).normalize();
  const town = exp(dot(level, vec3(TOWN.x, 0, TOWN.z)).oneMinus().mul(-7)).mul(exp(up.mul(-11)));
  return base.add(vec3(0.046, 0.026, 0.012).mul(town));
}

/** Stars and a moon with a soft halo. `clouds` hides stars where clouds stand, and lets the moon light their edges. */
export function starsAndMoon(direction: Vec3Node, cover: FloatNode): Vec3Node {
  const stars = (cells: number, share: number, brightness: number) => {
    const at = direction.mul(cells);
    // Hashes take whole numbers from zero up.
    const cell = floor(at).add(cells + 2);
    const pick = hash(cell.x.add(cell.y.mul(337)).add(cell.z.mul(113569)));
    const offset = vec3(hash(pick.mul(7919)), hash(pick.mul(104729)), hash(pick.mul(1299709))).mul(0.5).add(0.25);
    const away = fract(at).sub(offset).length();
    // Never smaller than a pixel, or they would twinkle as the car shakes.
    const size = max(fwidth(at).length().mul(0.55), 0.045);
    const magnitude = pow(hash(pick.mul(15485863)), 5).mul(0.94).add(0.06);
    return smoothstep(size, 0, away).mul(smoothstep(1 - share, 1 - share + 0.0001, pick)).mul(magnitude).mul(brightness).div(size.mul(18).max(1));
  };
  const faded = smoothstep(0.01, 0.2, direction.y);
  const field = stars(70, 0.06, 1.6).add(stars(150, 0.06, 0.6)).mul(faded);

  const near = dot(direction, vec3(TO_MOON.x, TO_MOON.y, TO_MOON.z));
  const spots = hash(floor(direction.mul(520)).add(600).dot(vec3(1, 1301, 1692601))).mul(0.12).add(0.88);
  const disc = smoothstep(0.99993, 0.999945, near).mul(spots).mul(2.2);
  const halo = pow(max(near, 0), 1500).mul(0.06).add(pow(max(near, 0), 60).mul(0.007));
  const open = cover.oneMinus();
  const edge = cover.mul(open).mul(4).mul(pow(max(near, 0), 24)).mul(0.1);
  return vec3(0.95, 0.97, 1)
    .mul(field)
    .mul(open.mul(open))
    .add(vec3(1, 0.96, 0.88).mul(disc).mul(open))
    .add(vec3(0.7, 0.8, 1).mul(halo.mul(open.mul(0.7).add(0.3)).add(edge))) as unknown as Vec3Node;
}

/** Share of the sky that clouds cover in a direction, from the map of where they stand. Cheap, for where nobody looks closely. */
export function coverAt(map: Texture, direction: Vec3Node, clouds: FloatNode, drift: Vec2Node): FloatNode {
  const at = direction.xz.div(direction.y.add(0.09)).mul(0.09).add(drift) as unknown as Vec2Node;
  const where = texture(map, at).r.mul(0.82).add(texture(map, vec2(at.y, at.x).mul(3.7)).g.mul(0.18));
  return smoothstep(0, 0.22, where.sub(clouds.oneMinus())).mul(smoothstep(0.0, 0.12, direction.y)) as unknown as FloatNode;
}
