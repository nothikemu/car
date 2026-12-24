import { CustomBlending, DoubleSide, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, type Node } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  fwidth,
  length,
  max,
  min,
  mix,
  normalView,
  normalWorldGeometry,
  positionViewDirection,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { CabinLight } from './light';
import type { CockpitTextures } from './materials';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Size of the windshield in meters, across the bottom and up the slope. */
const WIDTH = 1.3;
const HEIGHT = 0.73;

/** Blades sweep around these points on the lower edge, out to this radius. In meters from the middle of the edge. */
const WIPERS = [
  { x: -0.44, inner: 0.12, outer: 0.63 },
  { x: 0.13, inner: 0.12, outer: 0.6 },
];

/**
 * Glass seen from inside. It darkens the view slightly, mirrors the dashboard faintly, and carries a film of dust that
 * is invisible until the sun shines through it.
 */
export function createGlass(light: CabinLight, { wear }: CockpitTextures): { windshield: MeshBasicNodeMaterial; windows: MeshBasicNodeMaterial } {
  const slant = clamp(dot(normalView, positionViewDirection).abs(), 0, 1);
  const mirrored = (): Vec3Node => {
    const shine = pow(slant.oneMinus(), float(5)).mul(0.96).add(0.04).mul(1.7);
    const ray = positionViewDirection.negate().reflect(normalView) as Vec3Node;
    return light.reflection(ray, float(0.03)).mul(min(shine, 1)).div(light.gain);
  };

  /** Sunlight caught by whatever sits on the glass. Dust throws most of it onward, so it blazes toward the sun. */
  const glare = (film: FloatNode): Vec3Node => {
    const ahead = positionWorld.sub(cameraPosition).normalize();
    const toSun = light.sunInWorld;
    const g = 0.72;
    const forward = float(1 - g * g).div(pow(float(1 + g * g).sub(dot(ahead, toSun).mul(2 * g)), float(1.5))).div(4 * Math.PI);
    // The sun reaches the glass from outside only where the outside faces it.
    const lit = smoothstep(0.02, 0.25, dot(normalWorldGeometry.mul(-1), toSun));
    return light.sunOutside.mul(film).mul(lit).mul(forward.add(0.012));
  };

  const glass = (film: FloatNode, cover: FloatNode, dark: FloatNode) => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    material.blending = CustomBlending;
    material.blendSrc = OneFactor;
    material.blendDst = OneMinusSrcAlphaFactor;
    const added = mirrored().add(glare(film)).mul(cover.oneMinus());
    material.outputNode = vec4(added.add(vec3(0.0015).mul(cover)), max(dark, cover));
    material.fog = false;
    return material;
  };

  // Windshield: texture coordinates run from the lower left corner to the upper right.
  const at = uv();
  const place = vec2(at.x.sub(0.5).mul(WIDTH), at.y.mul(HEIGHT));
  const dirt = texture(wear, place.div(0.55));
  const streaks = texture(wear, place.div(1.3).add(0.37));
  let swept: FloatNode = float(0);
  let ridge: FloatNode = float(0);
  for (const { x, inner, outer } of WIPERS) {
    const reach = length(place.sub(vec2(x, -0.03)));
    const inside = smoothstep(outer, outer - 0.012, reach).mul(smoothstep(inner - 0.01, inner + 0.02, reach));
    swept = max(swept, inside);
    ridge = max(ridge, smoothstep(0.014, 0, reach.sub(outer).abs()));
  }
  const film = mix(dirt.g.mul(0.055).add(streaks.a.mul(0.02)), dirt.g.mul(0.02).add(streaks.r.mul(0.012)), swept).add(ridge.mul(streaks.a).mul(0.03)).add(0.006) as FloatNode;

  // Black baked-on paint around the edge, breaking up into dots, and a patch behind the mirror.
  const edge = min(min(at.x, at.x.oneMinus()).mul(WIDTH), min(at.y, at.y.oneMinus()).mul(HEIGHT));
  const patch = length(place.sub(vec2(0, HEIGHT - 0.045)).mul(vec2(1, 0.6))).sub(0.03);
  const border = min(edge, patch.add(0.0125));
  const cell = place.div(0.0034);
  const staggered = vec2(cell.x.add(floor(cell.y).mod(2).mul(0.5)), cell.y).fract().sub(0.5).length();
  const size = clamp(float(0.03).sub(border).div(0.018), 0, 0.72);
  // Dots smaller than a pixel would shimmer, so they melt into an even gray.
  const blur = fwidth(cell.x).add(fwidth(cell.y)).mul(0.5);
  const dots = mix(smoothstep(blur.mul(0.7), blur.mul(-0.7), staggered.sub(size)), min(size.mul(size).mul(3.0), 1), smoothstep(0.35, 0.8, blur));
  const cover = max(smoothstep(0.0125, 0.011, border), dots.mul(smoothstep(0.03, 0.028, border))) as FloatNode;

  // A dark band across the top against the sun.
  const shade = smoothstep(HEIGHT - 0.15, HEIGHT - 0.01, place.y).mul(0.62).add(0.09) as FloatNode;
  const windshield = glass(film, cover, shade);

  const plain = texture(wear, uv().div(0.7));
  const windows = glass(plain.g.mul(0.03).add(plain.r.mul(0.01)).add(0.003) as FloatNode, float(0), float(0.16));
  return { windshield, windows };
}
