import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { abs, attribute, clamp, exp, float, floor, fract, fwidth, max, min, mix, mod, select, sign, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import type { RoadKind } from '../../world/island/road';
import type { Assets } from '../assets';
import type { NightLights } from '../night';
import type { LandTextures } from './land';
import { LAYER } from './land';
import { groundPosition, sampleDetail, turnedGroundPosition } from './surface';
import { hollows, soak, wetness } from './wet';
import { normalize, transformNormalToView } from 'three/tsl';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Patterns along a road repeat within this many meters, so that a piece of road can start counting from zero. */
export const PIECE = 240;

const LINE_WIDTH = 0.12;
const EDGE_LINE_WIDTH = 0.15;
/** Lane lines are 3 m long and repeat every 12 m. */
const DASH = 3;
const DASH_PERIOD = 12;

const WHITE = [0.62, 0.61, 0.58] as const;
const YELLOW = [0.56, 0.34, 0.045] as const;

interface Style {
  lanes: number;
  laneWidth: number;
  middle: 'double' | 'dashed' | 'none';
  edges: boolean;
  /** Older roads are paler, more patched and more cracked. */
  age: number;
}

const STYLES: Record<Exclude<RoadKind, 'dirt' | 'runway'>, Style> = {
  highway: { lanes: 4, laneWidth: 3.6, middle: 'double', edges: true, age: 0.1 },
  coast: { lanes: 2, laneWidth: 3.7, middle: 'double', edges: true, age: 0.35 },
  pass: { lanes: 2, laneWidth: 3.2, middle: 'double', edges: true, age: 0.6 },
  lane: { lanes: 2, laneWidth: 2.8, middle: 'none', edges: false, age: 1 },
  street: { lanes: 2, laneWidth: 3.4, middle: 'dashed', edges: false, age: 0.5 },
};

const roadRight = () => varying(attribute<'vec3'>('roadRight', 'vec3'));
/** Half the width of the pavement, mouths of side roads left and right, and how much the road ends here. */
const marks = () => varying(attribute<'vec4'>('marks', 'vec4'));
const bell = (x: Float, width: number) => exp(x.div(width).mul(x.div(width)).negate());

/** How much of a pixel `size` wide, centered `x` from the middle of a stripe, the stripe covers. Exact at any distance. */
function stripe(x: Float, width: number, size: Float): Float {
  const half = width / 2;
  return clamp(x.add(size.mul(0.5)), -half, half).sub(clamp(x.sub(size.mul(0.5)), -half, half)).div(size) as unknown as Float;
}

/** The same for a dashed pattern along the road. */
function dashes(along: Float, size: Float, dash = DASH, period = DASH_PERIOD): Float {
  const painted = (t: Float) => floor(t.div(period)).mul(dash).add(clamp(mod(t, period), 0, dash));
  const t = along.add(period * 4) as unknown as Float;
  return painted(t.add(size.mul(0.5)) as unknown as Float).sub(painted(t.sub(size.mul(0.5)) as unknown as Float)).div(size) as unknown as Float;
}

/** Normal of a road whose texture runs along `right` and ahead, on whatever slope the road has. */
function roadNormal(slope: Node<'vec2'>, right: Vec3Node): Vec3Node {
  const up = varying(attribute<'vec3'>('normal', 'vec3'));
  const ahead = up.cross(right);
  return transformNormalToView(normalize(up.add(right.mul(slope.x)).add(ahead.mul(slope.y)))) as unknown as Vec3Node;
}

/** Worn asphalt with painted lines. Texture coordinates are meters: across the road, and along the current piece. */
export function createPavementMaterial(assets: Assets, kind: keyof typeof STYLES, night: NightLights): MeshStandardNodeMaterial {
  const style = STYLES[kind];
  const lateral = uv().x as unknown as Float;
  const along = uv().y as unknown as Float;
  const footprint = max(fwidth(uv()), 1e-4);
  const mark = marks();
  const halfRoad = (style.lanes * style.laneWidth) / 2;

  const color = texture(assets.asphaltColor, uv().div(2)).rgb;
  const { slope, roughness } = sampleDetail(assets.asphaltDetail, uv().div(2) as unknown as Node<'vec2'>);

  // Slow drift in tone, from patches and from long streaks left by traffic.
  const patches = texture(assets.noise, groundPosition.div(40)).r.add(texture(assets.noise, turnedGroundPosition.div(96)).r).sub(1);
  const streaks = texture(assets.noise, vec2(lateral.div(7.5), along.div(60))).b.sub(0.5);

  // Tires polish two bands in each lane, and engines drip between them.
  const inLanes = smoothstep(halfRoad + 0.2, halfRoad - 0.1, abs(lateral));
  const fromLaneCenter = fract(lateral.add(halfRoad).div(style.laneWidth)).sub(0.5).mul(style.laneWidth) as unknown as Float;
  const tracks = bell(abs(fromLaneCenter).sub(0.8) as unknown as Float, 0.3).mul(inLanes);
  const drips = bell(fromLaneCenter, 0.32).mul(inLanes).mul(clamp(streaks.mul(1.6).add(0.55), 0, 1));

  // Lanes were paved side by side, leaving a dark seam. Old roads have cracks, filled with tar.
  const wander = texture(assets.noise, vec2(0.37, along.div(12))).r.sub(0.5).mul(0.05);
  const toSeam = fromLaneCenter.sub(style.laneWidth / 2 - 0.14).add(wander) as unknown as Float;
  const seam = stripe(toSeam, 0.016, footprint.x as unknown as Float).mul(inLanes).mul(smoothstep(0.42, 0.62, streaks.add(0.5)));
  const vein = abs(texture(assets.noise, uv().div(6)).r.sub(texture(assets.noise, uv().div(24).add(0.31)).r.mul(0.35).add(0.33)));
  const cracks = smoothstep(0.011, 0.004, vein).mul(smoothstep(0.55, 0.75, texture(assets.noise, groundPosition.div(60)).g.add(style.age * 0.25))).mul(style.age);

  // Dust gathers where nobody drives.
  const edge = max(mark.x.sub(abs(lateral)), 0);
  const dust = smoothstep(1.1, 0, edge).mul(clamp(patches.mul(0.8).add(0.5), 0, 1)).mul(0.45);

  const pale = 1 + style.age * 0.35;
  const tone = patches.mul(0.42).add(streaks.mul(0.3)).add(1).mul(tracks.mul(0.1).add(1)).mul(drips.mul(0.3).oneMinus()).mul(seam.mul(0.65).oneMinus()).mul(cracks.mul(0.7).oneMinus()).mul(pale);
  const pavement = mix(color.mul(tone), vec3(0.17, 0.15, 0.12), dust);

  // Lines stop where another road opens or the road itself ends.
  const joins = abs(mark.w);
  const running = smoothstep(0.62, 0.55, joins);
  let white: Float = float(0) as unknown as Float;
  let yellow: Float = float(0) as unknown as Float;
  if (style.lanes > 2) {
    const toLane = abs(fract(lateral.div(style.laneWidth).add(0.5)).sub(0.5)).mul(style.laneWidth) as unknown as Float;
    const between = smoothstep(halfRoad - 1, halfRoad - 1.1, abs(lateral)).mul(smoothstep(0.9, 1, abs(lateral)));
    white = white.add(stripe(toLane, LINE_WIDTH, footprint.x as unknown as Float).mul(dashes(along, footprint.y as unknown as Float)).mul(between)) as unknown as Float;
  }
  if (style.middle === 'double') yellow = stripe(abs(lateral).sub(0.13) as unknown as Float, 0.1, footprint.x as unknown as Float);
  if (style.middle === 'dashed') white = white.add(stripe(lateral, LINE_WIDTH, footprint.x as unknown as Float).mul(dashes(along, footprint.y as unknown as Float, 2, 6))) as unknown as Float;
  if (style.edges) {
    const open = select(lateral.lessThan(0), mark.y, mark.z).oneMinus();
    white = white.add(stripe(abs(lateral).sub(halfRoad) as unknown as Float, EDGE_LINE_WIDTH, footprint.x as unknown as Float).mul(smoothstep(0.4, 0.6, open))) as unknown as Float;
  }
  // A bar to stop at, across the side that leads up to the other road.
  const bar = smoothstep(0.7, 0.71, joins).mul(smoothstep(0.745, 0.735, joins)).mul(smoothstep(0.12, 0.2, lateral.mul(sign(mark.w)))).mul(smoothstep(halfRoad, halfRoad - 0.1, abs(lateral)));
  white = white.mul(running).add(bar) as unknown as Float;
  yellow = yellow.mul(running) as unknown as Float;

  const chips = texture(assets.noise, uv().div(1.5)).g.add(texture(assets.noise, uv().div(0.4)).g.mul(0.6)).sub(0.8);
  const kept = smoothstep(0.34, 0.12, chips.add(patches.mul(0.22)).add(style.age * 0.1)).mul(0.82).add(0.1);
  const paint = clamp(white.add(yellow).mul(kept), 0, 1);
  const paintColor = mix(vec3(...WHITE), vec3(...YELLOW), clamp(yellow.mul(4), 0, 1));
  const grime = streaks.mul(0.35).add(patches.mul(0.2)).add(0.92);

  const material = new MeshStandardNodeMaterial();
  material.name = `road ${kind}`;
  const dry = mix(pavement, paintColor.mul(grime), paint) as unknown as Vec3Node;
  const rough = mix(roughness.sub(tracks.mul(0.07)).sub(drips.mul(0.1)).sub(cracks.mul(0.25)), float(0.58), paint.mul(0.8)) as unknown as Float;
  // Water stands in the ruts and along the edge, and old roads have more hollows.
  const low = hollows(assets.noise).mul(0.72 + style.age * 0.1).add(tracks.mul(0.2)).add(smoothstep(0.9, 0.1, edge).mul(0.16)) as unknown as Float;
  const rained = soak(dry, rough, { low, porous: paint.mul(-0.7).add(1) as unknown as Float });
  const surface = rained.color.toVar() as unknown as Vec3Node;
  material.colorNode = surface;
  // Glass beads in the paint throw headlights back to the driver.
  material.emissiveNode = night.shine(surface, { gloss: 1, toCar: mix(float(0.28), float(0.75), paint) as unknown as Float, smooth: max(wetness.mul(0.82), rained.water) as unknown as Float });
  material.roughnessNode = rained.rough;
  material.normalNode = roadNormal(slope.mul(paint.mul(0.6).oneMinus()).mul(rained.relief).add(rained.ripple) as unknown as Node<'vec2'>, roadRight() as unknown as Vec3Node);
  return material;
}

/** Gravel beside the pavement that thins out into the grass. Lies on top of the ground. */
export function createShoulderMaterial(assets: Assets, night: NightLights): MeshStandardNodeMaterial {
  const mark = marks();
  const out = abs(uv().x).sub(mark.x);
  const color = texture(assets.asphaltColor, uv().div(1.2)).rgb;
  const { slope, roughness } = sampleDetail(assets.asphaltDetail, uv().div(1.2) as unknown as Node<'vec2'>);
  const ragged = texture(assets.noise, groundPosition.div(8)).r.add(texture(assets.noise, uv().div(1.5)).g.mul(0.7)).sub(0.85);

  const material = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  material.name = 'shoulder';
  const rained = soak(color.mul(vec3(1.75, 1.5, 1.2)) as unknown as Vec3Node, roughness.mul(0.5).add(0.5) as unknown as Float, { film: 0.7 });
  const surface = rained.color.toVar() as unknown as Vec3Node;
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { toCar: 0.4 });
  material.roughnessNode = rained.rough;
  material.normalNode = roadNormal(slope.mul(1.6) as unknown as Node<'vec2'>, roadRight() as unknown as Vec3Node);
  const mouth = select(uv().x.lessThan(0), mark.y, mark.z);
  material.opacityNode = smoothstep(1.7, 0.5, out.add(ragged.mul(1.1))).mul(smoothstep(0.6, 0.4, mouth));
  return material;
}

/** A dirt road: two worn tracks, a strip of grass between them here and there, and edges that nobody drew. */
export function createDirtMaterial(assets: Assets, maps: LandTextures, night: NightLights): MeshStandardNodeMaterial {
  const mark = marks();
  const lateral = uv().x as unknown as Float;
  const at = groundPosition.div(4);
  const layer = (map: 'color' | 'shape', k: number) => texture(maps[map] as never, vec2(at.x, at.y.negate())).depth(k as never) as unknown as Node<'vec4'>;
  const [soil, shape, grass] = [layer('color', LAYER.dirt).rgb, layer('shape', LAYER.dirt), layer('color', LAYER.dry).rgb];
  const noise = (size: number) => texture(assets.noise, groundPosition.div(size)).r.sub(0.5);
  const wander = texture(assets.noise, vec2(0.61, uv().y.div(60))).r.sub(0.5).mul(1.1);
  const tracks = bell(abs(abs(lateral.add(wander)).sub(0.82)) as unknown as Float, 0.36);
  const middle = bell(lateral.add(wander) as unknown as Float, 0.34).mul(smoothstep(-0.05, 0.12, noise(48).add(noise(8).mul(0.5))));
  const edge = mark.x.sub(abs(lateral));

  const material = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  material.name = 'dirt road';
  const packed = soil.mul(tracks.mul(0.24).oneMinus().mul(noise(24).mul(0.5).add(noise(120).mul(0.4)).add(1.02)));
  const dry = mix(packed, grass.mul(vec3(0.62, 0.72, 0.5)), middle.mul(smoothstep(0.35, 0.6, shape.b.add(0.25)))) as unknown as Vec3Node;
  const low = hollows(assets.noise).mul(0.66).add(tracks.mul(0.36)).sub(shape.b.mul(0.12)) as unknown as Float;
  const rained = soak(dry, float(0.93) as unknown as Float, { low, film: 0.55 });
  const surface = rained.color.toVar() as unknown as Vec3Node;
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { toCar: 0.45, gloss: 0.4, smooth: rained.water });
  material.roughnessNode = rained.rough;
  const slope = shape.rg.mul(2).sub(1);
  material.normalNode = roadNormal(slope.mul(tracks.mul(0.5).oneMinus()).mul(rained.relief).add(rained.ripple) as unknown as Node<'vec2'>, vec3(1, 0, 0) as unknown as Vec3Node);
  material.opacityNode = smoothstep(-0.35, 0.6, edge.add(noise(8).mul(1.5)).add(shape.b.sub(0.4).mul(0.5)));
  return material;
}

/** Concrete slabs: sidewalks, curbs and the airfield's aprons. */
export function createSlabMaterial(assets: Assets, night: NightLights, slab = 1.5): MeshStandardNodeMaterial {
  const place = uv();
  const footprint = max(fwidth(place), 1e-4);
  const grain = sampleDetail(assets.asphaltDetail, place.div(1.1) as unknown as Node<'vec2'>);
  const tone = texture(assets.noise, groundPosition.div(12)).r.add(texture(assets.noise, place.div(5)).g.mul(0.6)).sub(0.8);
  const cell = floor(place.div(slab));
  const own = fract(cell.x.mul(0.754877).add(cell.y.mul(0.569841))).sub(0.5);
  const joint = max(
    stripe(fract(place.x.div(slab).add(0.5)).sub(0.5).mul(slab) as unknown as Float, 0.018, footprint.x as unknown as Float),
    stripe(fract(place.y.div(slab).add(0.5)).sub(0.5).mul(slab) as unknown as Float, 0.018, footprint.y as unknown as Float),
  );
  const material = new MeshStandardNodeMaterial();
  material.name = 'slabs';
  const dry = vec3(0.33, 0.315, 0.285).mul(tone.mul(0.4).add(own.mul(0.12)).add(1)).mul(joint.mul(0.55).oneMinus()) as unknown as Vec3Node;
  const facing = varying(attribute<'vec3'>('normal', 'vec3'));
  // Only what lies flat holds water.
  const low = hollows(assets.noise).mul(0.82).add(own.mul(0.16)).mul(smoothstep(0.9, 0.98, facing.y)) as unknown as Float;
  const rained = soak(dry, grain.roughness.mul(0.35).add(0.6) as unknown as Float, { low, porous: 0.85 });
  const surface = rained.color.toVar() as unknown as Vec3Node;
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { toCar: 0.25, gloss: 0.7, smooth: max(wetness.mul(0.7), rained.water) as unknown as Float });
  material.roughnessNode = rained.rough;
  const tipped = grain.slope.mul(0.35).mul(rained.relief).add(rained.ripple);
  material.normalNode = transformNormalToView(normalize(facing.add(vec3(tipped.x, 0, tipped.y))));
  return material;
}

/** The runway: grooved concrete, tire marks where planes land, and its painted markings. `long` is its length in meters. */
export function createRunwayMaterial(assets: Assets, night: NightLights, long: number, half: number): MeshStandardNodeMaterial {
  const across = uv().x as unknown as Float;
  const along = uv().y as unknown as Float;
  const footprint = max(fwidth(uv()), 1e-4);
  const [px, py] = [footprint.x as unknown as Float, footprint.y as unknown as Float];
  const end = min(along, float(long).sub(along)) as unknown as Float;
  const grain = sampleDetail(assets.asphaltDetail, uv().div(2) as unknown as Node<'vec2'>);
  const base = texture(assets.asphaltColor, uv().div(2)).rgb.mul(1.9);
  const tone = texture(assets.noise, vec2(across.div(24), along.div(240))).b.sub(0.5).mul(0.5).add(texture(assets.noise, groundPosition.div(40)).r.sub(0.5).mul(0.5)).add(1);
  const joints = max(stripe(fract(along.div(7.5)).sub(0.5).mul(7.5) as unknown as Float, 0.03, py), stripe(fract(across.div(7.5)).sub(0.5).mul(7.5) as unknown as Float, 0.03, px));
  const rubber = bell(abs(abs(across).sub(2.6)) as unknown as Float, 1.6).mul(smoothstep(60, 180, end)).mul(smoothstep(620, 260, end)).mul(texture(assets.noise, vec2(across.div(3), along.div(120))).b.mul(1.4).sub(0.1).clamp(0, 1));

  const box = (x: Float, from: number, to: number, size: Float) => stripe(x.sub((from + to) / 2) as unknown as Float, to - from, size);
  const center = stripe(across, 0.45, px).mul(dashes(along, py, 30, 50)).mul(smoothstep(75, 76, end));
  const sides = stripe(abs(across).sub(half - 1.2) as unknown as Float, 0.9, px);
  const keys = stripe(fract(abs(across).sub(1.8).div(3.6)).sub(0.5).mul(3.6) as unknown as Float, 1.8, px).mul(box(end, 8, 38, py)).mul(smoothstep(1.6, 1.8, abs(across))).mul(smoothstep(half - 3, half - 3.2, abs(across)));
  const aim = box(abs(across) as unknown as Float, 5, 11, px).mul(box(end, 300, 345, py));
  const touch = stripe(fract(abs(across).sub(5).div(3)).sub(0.25).mul(3) as unknown as Float, 1.6, px).mul(smoothstep(4.8, 5, abs(across))).mul(smoothstep(13.8, 13.6, abs(across))).mul(box(end, 150, 172, py));
  const worn = smoothstep(0.75, 0.35, texture(assets.noise, uv().div(1.6)).g.add(rubber.mul(0.5))).mul(0.85);
  const paint = clamp(center.add(sides).add(keys).add(aim).add(touch).mul(worn), 0, 1);

  const material = new MeshStandardNodeMaterial();
  material.name = 'runway';
  const dry = mix(base.mul(tone).mul(joints.mul(0.5).oneMinus()).mul(rubber.mul(0.72).oneMinus()), vec3(...WHITE), paint) as unknown as Vec3Node;
  const rough = mix(grain.roughness.sub(rubber.mul(0.2)), float(0.6), paint.mul(0.7)) as unknown as Float;
  const rained = soak(dry, rough, { low: hollows(assets.noise).mul(0.86) as unknown as Float, porous: paint.mul(-0.7).add(1) as unknown as Float });
  const surface = rained.color.toVar() as unknown as Vec3Node;
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { gloss: 0.6, toCar: mix(float(0.28), float(0.7), paint) as unknown as Float, smooth: max(wetness.mul(0.82), rained.water) as unknown as Float });
  material.roughnessNode = rained.rough;
  material.normalNode = roadNormal(grain.slope.mul(rained.relief).add(rained.ripple) as unknown as Node<'vec2'>, roadRight() as unknown as Vec3Node);
  return material;
}
