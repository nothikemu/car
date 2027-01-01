import { MeshStandardNodeMaterial, Vector3, type Data3DTexture, type DataArrayTexture, type Node, type Texture } from 'three/webgpu';
import { Fn, abs, attribute, clamp, dFdx, dFdy, float, floor, int, max, mix, mod, normalize, positionGeometry, positionWorld, select, smoothstep, sin, texture, transformNormalToView, varying, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from '../uniforms';
import type { NightLights } from '../night';
import { mapPosition } from '../world-place';
import { groundPosition, turnedGroundPosition } from './surface';
import { soak } from './wet';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;
type Vec4 = Node<'vec4'>;

/** Layers of the ground textures, in the order models/land_textures.py stacks them. */
export const LAYER = { lush: 0, dry: 1, litter: 2, rock: 3, sand: 4, cinder: 5, dirt: 6 } as const;
const LAYERS = 7;
/** Meters that one tile of a layer covers. */
const TILE = 4;
const ROCK_TILE = 8;

export interface LandTextures {
  /** Seven layers each: color, and shape with slope in red and green and height in blue. */
  color: DataArrayTexture;
  shape: DataArrayTexture;
  noise: Texture;
  /** The whole island: trees, green, nothing, open sky. */
  cover: Texture;
  /** The whole island: lean of the ground east and south, depth of the sea. */
  lean: Texture;
  /** The whole island: crop in the lower three bits, the way of its rows in the upper five. */
  fields: Texture;
  /** Meters that the maps of the whole island cover. */
  span: number;
}

/** Where the camera is, for patches of land that change their shape with distance. The same for every pass. */
export const eyePlace = uniform(new Vector3());

/** Coordinates in the maps of the whole island. */
export const mapUv = (maps: LandTextures): Vec2 => mapPosition.div(maps.span).add(0.5) as unknown as Vec2;

const layerAt = (map: DataArrayTexture | Data3DTexture, at: Vec2, layer: Node, dx: Vec2, dy: Vec2): Vec4 => texture(map as never, at).depth(layer as never).grad(dx, dy) as unknown as Vec4;

/** The ground of the island: grass, forest floor, rock, sand, cinders and fields, each where it belongs. */
export function createLandMaterial(maps: LandTextures, night: NightLights, { patches = true } = {}): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  material.name = 'land';

  if (patches) {
    // Each patch slides into the shape of the next coarser one before that takes over, so the change is never seen.
    const coarse = attribute<'vec2'>('coarse', 'vec2');
    const away = positionWorld.sub(eyePlace).length();
    material.positionNode = positionGeometry.add(vec3(0, coarse.x.mul(smoothstep(coarse.y.mul(0.6), coarse.y.mul(0.93), away)), 0));
  }

  const world = mapUv(maps);
  const cover = texture(maps.cover, world);
  const far = smoothstep(90, 260, positionWorld.sub(eyePlace).length());
  const own = varying(attribute<'vec4'>('normal', 'vec4').xyz, 'landNormal');
  // Nothing falls from trees where there are none: beside a road grass takes over from the forest floor.
  const byRoad = varying(attribute<'vec4'>('normal', 'vec4').w, 'byRoad').mul(far.oneMinus());
  const lean = texture(maps.lean, world).rg.mul(2).sub(1);
  const mapped = vec3(lean.x, max(lean.dot(lean).oneMinus(), 0.02).sqrt(), lean.y);
  const base = normalize(mix(own, mapped, far)).toVar();

  const noise = (size: number, turned = false) => texture(maps.noise, (turned ? turnedGroundPosition : groundPosition).div(size)).r;
  const [small, middle, broad] = [noise(16, true).sub(0.5), noise(48).sub(0.5), noise(240).sub(0.5)];
  const height = positionWorld.y;

  const field = Fn(() => {
    const warped = mapPosition.add(vec2(small, middle).mul(5)).div(maps.span).add(0.5);
    return floor(texture(maps.fields, warped).r.mul(255).add(0.5));
  })().toVar();
  const crop = mod(field, 8).toVar();
  const way = floor(field.div(8)).toVar();
  // Rows of a field run one of four ways.
  const quarter = mod(way, 4).mul(Math.PI / 4).add(0.35);
  const across = mapPosition.x.mul(quarter.cos()).add(mapPosition.y.mul(quarter.sin()));
  const rows = (period: number) => sin(across.mul((2 * Math.PI) / period)).mul(0.5).add(0.5);
  const isCrop = (k: number) => select(abs(crop.sub(k)).lessThan(0.5), 1, 0) as unknown as Float;
  const farmed = select(crop.greaterThan(0.5), 1, 0) as unknown as Float;

  /** The two materials that weigh most here: which, and how much. More than two rarely meet. */
  const picked = Fn(() => {
    const steep = base.y.oneMinus();
    const rock = smoothstep(0.24, 0.36, steep.add(small.mul(0.1)).add(middle.mul(0.1))).toVar();
    const rest = rock.oneMinus().toVar();
    const shore = rest.mul(smoothstep(2.5, 1.7, height.add(middle.mul(1.5)).add(small.mul(0.9)))).toVar();
    rest.subAssign(shore);
    const bare = rest.mul(smoothstep(500, 600, height.add(broad.mul(90)).add(middle.mul(70)))).toVar();
    rest.subAssign(bare);
    const wooded = rest.mul(smoothstep(0.3, 0.62, cover.r.add(small.mul(0.35)))).mul(farmed.oneMinus()).mul(smoothstep(0.35, 0.95, byRoad.add(small.mul(0.5))).oneMinus()).toVar();
    rest.subAssign(wooded);
    const wet = clamp(cover.g.add(middle.mul(0.5)).add(small.mul(0.55)).add(broad.mul(0.35)), 0, 1);
    // Vines and lavender stand in rows on bare earth, and plowed land is nothing but earth.
    const vines = isCrop(1).add(isCrop(5));
    const plain = isCrop(2).add(isCrop(6));
    const green = mix(mix(smoothstep(0.32, 0.6, wet), float(0), plain), float(1), isCrop(4));
    const tilled = rest.mul(isCrop(3).add(vines.mul(smoothstep(0.62, 0.42, rows(2.4))))).toVar();
    rest.subAssign(tilled);
    const planted = rest.mul(vines).toVar();
    const grown = rest.sub(planted);

    const weight = [grown.mul(green).add(planted), grown.mul(green.oneMinus()), wooded, rock, shore, bare, tilled] as unknown as Float[];
    const [first, second] = [vec2(-1, 0).toVar(), vec2(-1, 0).toVar()];
    for (let i = 0; i < LAYERS; i++) {
      const entry = vec2(weight[i]!, i).toVar();
      const old = first.toVar();
      const wins = entry.x.greaterThan(old.x);
      second.assign(select(wins, old, select(entry.x.greaterThan(second.x), entry, second)) as never);
      first.assign(select(wins, entry, old) as never);
    }
    return vec4(first, second);
  })().toVar();

  // Flat ground is seen from above. Rock is a wall, and is seen from the side it faces.
  const facesEast = abs(base.x).add(small.mul(0.12)).greaterThan(abs(base.z));
  const flat = mapPosition.div(TILE);
  const [east, south] = [vec2(mapPosition.y, height.negate()).div(ROCK_TILE), vec2(mapPosition.x, height.negate()).div(ROCK_TILE)];
  const wall = select(facesEast, east, south) as unknown as Vec2;
  const wallX = select(facesEast, dFdx(east), dFdx(south)) as unknown as Vec2;
  const wallY = select(facesEast, dFdy(east), dFdy(south)) as unknown as Vec2;
  const [flatX, flatY] = [dFdx(flat), dFdy(flat)];

  const look = (index: Float) => {
    const isRock = abs(index.sub(LAYER.rock)).lessThan(0.5);
    const at = (select(isRock, wall, flat) as unknown as Vec2).toVar();
    const dx = (select(isRock, wallX, flatX) as unknown as Vec2).toVar();
    const dy = (select(isRock, wallY, flatY) as unknown as Vec2).toVar();
    const layer = int(index.add(0.5));
    const near = layerAt(maps.color, at, layer, dx, dy).rgb;
    // The same again at another size and angle, or the eye would find the tiles from far away.
    const turned = vec2(at.x.mul(0.8).sub(at.y.mul(0.6)), at.x.mul(0.6).add(at.y.mul(0.8))).mul(0.21) as unknown as Vec2;
    const wide = layerAt(maps.color, turned, layer, dx.mul(0.21) as unknown as Vec2, dy.mul(0.21) as unknown as Vec2).rgb;
    const shape = layerAt(maps.shape, at, layer, dx, dy).toVar();
    // From the picture's right and up to the world's directions.
    const slope = shape.rg.mul(2).sub(1);
    const lies = vec3(slope.x, 0, slope.y.negate());
    const stands = select(facesEast, vec3(0, slope.y, slope.x), vec3(slope.x, slope.y, 0));
    return { color: mix(near, wide, 0.42), height: shape.b, slope: select(isRock, stands, lies) as unknown as Vec3Node, isRock: select(isRock, 1, 0) as unknown as Float };
  };
  const [one, two] = [look(picked.y as unknown as Float), look(picked.w as unknown as Float)];
  // Stones and tufts stick out of the layer that takes over from them.
  const share = smoothstep(-0.12, 0.12, picked.x.sub(picked.z).add(one.height.sub(two.height).mul(0.45))).toVar();
  const rocky = mix(two.isRock, one.isRock, share);
  const sandy = smoothstep(3.1, 2.1, height);

  // Crops give their fields a color of their own, and rows run through them.
  const inRow = smoothstep(0.45, 0.6, rows(2.4));
  let tint: Vec3Node = vec3(1) as unknown as Vec3Node;
  const dye = (k: number, color: Node<'vec3'>) => void (tint = mix(tint, color, isCrop(k)) as unknown as Vec3Node);
  dye(1, mix(vec3(1), vec3(0.95, 0.9, 0.7), inRow) as unknown as Vec3Node);
  dye(2, vec3(1.18, 1.02, 0.62).mul(rows(3).mul(0.12).add(0.94)) as unknown as Vec3Node);
  dye(3, vec3(0.72, 0.68, 0.66).mul(rows(0.9).mul(0.5).add(0.72)) as unknown as Vec3Node);
  dye(4, vec3(1.02).mul(smoothstep(0.35, 0.65, rows(14)).mul(0.22).add(0.86)) as unknown as Vec3Node);
  dye(5, mix(vec3(1), vec3(2.1, 0.86, 7.2), inRow) as unknown as Vec3Node);

  // Slow drift in tone at the scale of fields and hillsides. Forests far away are told by their own dark green.
  const away = positionWorld.sub(eyePlace).length();
  const drift = broad.mul(0.55).add(middle.mul(0.4)).add(small.mul(0.35)).add(1);
  const ground = mix(two.color, one.color, share).mul(mix(tint, vec3(1), max(rocky, sandy))).mul(drift);
  const canopy = vec3(0.022, 0.04, 0.012).mul(middle.mul(1.1).add(small.mul(0.9)).add(1));
  const hidden = smoothstep(900, 1700, away).mul(smoothstep(0.25, 0.55, cover.r)).mul(rocky.oneMinus());
  // Wet sand is darker.
  const dry = mix(ground, canopy, hidden).mul(mix(1, 0.55, smoothstep(0.75, 0.15, height)));
  const relief = mix(two.height, one.height, share);
  // Bare, level ground holds puddles between its stones. Grass hides them, and rock sheds them.
  const bareGround = clamp(smoothstep(4.5, 5.5, mix(picked.w, picked.y, share)).add(sandy.mul(0.4)), 0, 1);
  const level = smoothstep(0.985, 0.998, base.y).mul(bareGround).mul(far.oneMinus());
  const low = level.mul(middle.add(0.5).mul(0.7).add(small.add(0.5).mul(0.3)).add(0.12).sub(relief.mul(0.2))) as unknown as Float;
  const rained = soak(dry as unknown as Vec3Node, mix(float(0.95), float(0.5), smoothstep(0.7, 0.1, height)) as unknown as Float, { low, porous: mix(float(0.62), float(0.9), max(rocky, bareGround)) as unknown as Float, film: 1.1 });
  const seen = rained.color.toVar();

  material.colorNode = seen;
  material.aoNode = relief.mul(0.4).add(0.62).mul(cover.a);
  material.roughnessNode = rained.rough;
  const tips = mix(two.slope, one.slope, share).mul(rained.water.oneMinus()).add(vec3(rained.ripple.x, 0, rained.ripple.y.negate()));
  material.normalNode = transformNormalToView(normalize(base.add(tips)));
  material.emissiveNode = night.shine(seen as unknown as Vec3Node, { toCar: 0.5 });
  return material;
}
