import { Color, DoubleSide, MeshStandardNodeMaterial, Vector3, type DataArrayTexture, type Node, type Texture } from 'three/webgpu';
import { attribute, cameraPosition, cos, cross, dot, float, floor, fract, int, interleavedGradientNoise, max, mix, normalize, positionGeometry, positionWorld, pow, screenCoordinate, sin, smoothstep, texture, transformNormalToView, uv, varying, vec2, vec3 } from 'three/tsl';
import { uniform } from '../uniforms';
import type { NightLights } from '../night';
import { wetness } from './wet';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;
type Vec4 = Node<'vec4'>;

export interface TreeTextures {
  /** Foliage and bark in layers, and the pictures for the distance: color, and which way each spot faces. */
  color: DataArrayTexture;
  cards: Texture;
  normals: Texture;
  noise: Texture;
}

/** Distances from the camera, in meters, at which trees change from one form to the next. */
export const treeLimits = { near: uniform(48), middle: uniform(165) };
/** The way to the sun and its light, for leaves that it shines through. */
export const sunThrough = { toward: uniform(new Vector3(0, 1, 0)), light: uniform(new Color(0, 0, 0)) };
export const windTime = uniform(0);
/** How hard it blows, 1 being a breeze. */
export const windForce = uniform(1);

/** Fresh green, dull green and a touch of yellow. */
const dye = (tint: Float) => mix(vec3(0.6, 0.7, 0.6), vec3(0.95, 0.94, 0.7), tint) as unknown as Vec3Node;

/** Lets a share of the pixels through, in a pattern too fine to see. For one form fading into another. */
const sift = (share: Float) => share.add(interleavedGradientNoise(screenCoordinate.xy).sub(0.5).mul(0.5).mul(smoothstep(0, 0.2, share)).mul(smoothstep(1, 0.8, share))) as unknown as Float;

const cutOut = (material: MeshStandardNodeMaterial) => {
  material.side = DoubleSide;
  material.alphaToCoverage = true;
  material.alphaTest = 0.32;
};

/**
 * Tips a normal toward the viewer. Leaves are thin, so seen from behind they are lit like the side they show, and a crown
 * has no hard shiny rim.
 */
function towardViewer(normal: Vec3Node): Vec3Node {
  const view = cameraPosition.sub(positionWorld).normalize();
  return normalize(normal.add(view.mul(max(dot(normal, view).negate(), 0).add(0.35)))) as unknown as Vec3Node;
}

/** Leaves with the sun behind them glow. */
function shineThrough(color: Vec3Node, open: Float): Vec3Node {
  const view = positionWorld.sub(cameraPosition).normalize();
  const toward = pow(max(dot(view, sunThrough.toward), 0), 4).mul(0.42).add(0.05);
  return color.mul(vec3(1.15, 1.25, 0.6)).mul(sunThrough.light).mul(toward).mul(open.mul(open)).div(Math.PI) as unknown as Vec3Node;
}

/** Modeled trees close to the road. `level` 0 is the finer model. */
export function createTreeMaterial(maps: TreeTextures, night: NightLights, level: 0 | 1): MeshStandardNodeMaterial {
  const place = attribute<'vec4'>('place', 'vec4');
  const look = attribute<'vec4'>('look', 'vec4');
  const extra = attribute<'vec4'>('extra', 'vec4');
  const turned = (v: Vec3Node) => vec3(v.x.mul(look.y).add(v.z.mul(look.x)), v.y, v.z.mul(look.y).sub(v.x.mul(look.x))) as unknown as Vec3Node;

  const material = new MeshStandardNodeMaterial({ roughness: 0.82 });
  material.name = `trees ${level}`;
  cutOut(material);

  // Gusts travel over the land. Tips move more than trunks, and leaves flutter on top of that.
  const gust = sin(windTime.mul(1.1).add(place.x.mul(0.05)).add(place.z.mul(0.037))).mul(0.6).add(sin(windTime.mul(2.3).add(place.x.mul(0.31))).mul(0.4));
  const flutter = sin(windTime.mul(5.3).add(positionGeometry.x.mul(3)).add(positionGeometry.y.mul(2.1)).add(place.z)).mul(0.028);
  const bend = vec3(gust.mul(0.16).add(0.08), 0, gust.mul(0.09)).mul(windForce).add(vec3(flutter, flutter.mul(0.7), flutter).mul(windForce.sqrt())).mul(extra.z);
  material.positionNode = turned(positionGeometry as unknown as Vec3Node).add(bend).mul(place.w).add(place.xyz);

  const away = varying(place.xyz.sub(eyeOnMap).length());
  const [near, middle] = [treeLimits.near, treeLimits.middle];
  // The next form is there before the last one goes. Fading both at once would let one see through the tree.
  const share = level === 0 ? smoothstep(near.add(3), near.sub(1), away) : smoothstep(near.sub(5), near.sub(1), away).mul(smoothstep(middle, middle.sub(8), away));

  const layer = varying(extra.x);
  const picture = texture(maps.color, uv()).depth(int(layer.add(0.5)) as never) as unknown as Vec4;
  const leaf = smoothstep(5.6, 5.4, layer);
  const open = varying(extra.y);
  const color = picture.rgb.mul(mix(vec3(0.8), dye(varying(look.z) as unknown as Float), leaf)).mul(open.mul(0.45).add(0.55)).mul(mix(float(0.5), float(0.16), leaf).mul(wetness).oneMinus()).toVar() as unknown as Vec3Node;
  material.colorNode = color;
  material.roughnessNode = wetness.mul(-0.34).add(0.82);
  // Bark has no gaps, whatever its picture says.
  material.opacityNode = mix(float(1), picture.a, leaf).mul(sift(share as unknown as Float));
  material.aoNode = open;
  const out = normalize(varying(turned(attribute<'vec3'>('normal', 'vec3') as unknown as Vec3Node))) as unknown as Vec3Node;
  material.normalNode = transformNormalToView(mix(out, towardViewer(out), leaf));
  material.emissiveNode = night.shine(color, { toCar: 0.35 }).add(shineThrough(color, open as unknown as Float).mul(leaf));
  return material;
}

/** Where the camera is in world meters, as `place` attributes are. */
export const eyeOnMap = uniform(new Vector3());

/**
 * Trees in the distance, as pictures that turn toward the viewer: of the sixteen views around each tree, the two nearest
 * are mixed. `forShadow` turns them toward the sun instead.
 */
export function createTreeCardMaterial(maps: TreeTextures, night: NightLights, kinds: number, rises: number[], forShadow: boolean): MeshStandardNodeMaterial {
  const place = attribute<'vec4'>('place', 'vec4');
  // Angle it is turned by, shade of green, kind, and height of its middle.
  const look = attribute<'vec4'>('look', 'vec4');
  const half = attribute<'float'>('extent', 'float');
  const middle = place.xyz.add(vec3(0, look.w.mul(place.w), 0));
  const toEye = middle.sub(eyeOnMap).negate();
  const away = toEye.length();
  const way = (forShadow ? sunThrough.toward : toEye.div(max(away, 0.001))) as unknown as Vec3Node;

  const around = way.x.atan(way.z);
  const right = vec3(cos(around), 0, sin(around).negate());
  const up = normalize(cross(way, right as unknown as Vec3Node));
  const corner = positionGeometry.xy;
  const size = half.mul(place.w);
  const share = forShadow ? float(1) : smoothstep(treeLimits.middle.sub(17), treeLimits.middle.sub(9), away);
  // Trees that stand closer are drawn as models, so their pictures shrink to nothing.
  const shown = forShadow ? float(1) : smoothstep(0, 0.02, share);

  const material = new MeshStandardNodeMaterial({ roughness: 0.9 });
  material.name = forShadow ? 'tree shadows' : 'tree cards';
  cutOut(material);
  material.positionNode = middle.add(right.mul(corner.x).add(up.mul(corner.y)).mul(size).mul(shown));

  const view = fract(around.sub(look.x).div(2 * Math.PI).add(2)).mul(8);
  const steep = way.y.asin().mul(180 / Math.PI);
  const row = smoothstep((rises[0]! + rises[1]!) / 2 - 0.01, (rises[0]! + rises[1]!) / 2, steep).add(smoothstep((rises[1]! + rises[2]!) / 2 - 0.01, (rises[1]! + rises[2]!) / 2, steep));
  const [side, line, between] = [varying(floor(view)), varying(look.z.mul(rises.length).add(row)), varying(fract(view))];
  const inside = varying(corner.mul(0.5).add(0.5)) as unknown as Vec2;
  const rows = kinds * rises.length;
  const at = (offset: number) => vec2(side.add(offset).mod(8).add(inside.x.mul(0.985).add(0.0075)).div(8), line.add(inside.y.oneMinus().mul(0.985).add(0.0075)).div(rows).oneMinus()) as unknown as Vec2;
  const blend = smoothstep(0.32, 0.68, between);
  const picture = mix(texture(maps.cards, at(0)), texture(maps.cards, at(1)), blend) as unknown as Vec4;
  // Small copies of a picture are more see-through than the tree is. This gives that back.
  const solid = picture.a.mul(smoothstep(150, 1400, varying(away)).mul(1.1).add(1.15));

  if (forShadow) {
    material.maskShadowNode = solid.greaterThan(0.42) as never;
    return material;
  }
  const facing = mix(texture(maps.normals, at(0)), texture(maps.normals, at(1)), blend).rgb.mul(2).sub(1);
  const [s, c] = [varying(sin(look.x)), varying(cos(look.x))];
  const normal = normalize(vec3(facing.x.mul(c).add(facing.z.mul(s)), facing.y, facing.z.mul(c).sub(facing.x.mul(s))));
  const color = picture.rgb.mul(dye(varying(look.y) as unknown as Float)).mul(wetness.mul(0.16).oneMinus()).toVar() as unknown as Vec3Node;
  material.colorNode = color;
  material.opacityNode = solid.min(1).mul(sift(varying(share) as unknown as Float));
  material.normalNode = transformNormalToView(towardViewer(normal as unknown as Vec3Node));
  material.emissiveNode = night.shine(color, { toCar: 0.2 }).add(shineThrough(color, float(0.62) as unknown as Float));
  return material;
}
