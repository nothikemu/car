import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { abs, attribute, clamp, exp, float, floor, fract, fwidth, max, mix, mod, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import { LANES, LANE_WIDTH, ROAD_LEFT, ROAD_RIGHT } from '../../world/highway';
import type { Assets } from '../assets';
import type { NightLights } from '../night';
import { flatGroundNormal, groundPosition, sampleDetail, turnedGroundPosition } from './surface';

type Float = Node<'float'>;

const HALF_ROAD = (LANES * LANE_WIDTH) / 2;
const LINE_WIDTH = 0.12;
const EDGE_LINE_WIDTH = 0.15;
/** Lane lines are 3 m long and repeat every 12 m. */
const DASH = 3;
const DASH_PERIOD = 12;

/** The road's own directions, stored per vertex because the road turns. */
const roadRight = () => varying(attribute<'vec3'>('roadRight', 'vec3'));
const aheadOf = (right: Node<'vec3'>) => vec3(right.z, 0, right.x.negate());

const bell = (x: Float, width: number) => exp(x.div(width).mul(x.div(width)).negate());

/** How much of a pixel `size` wide, centered `x` from the middle of a stripe, the stripe covers. Exact at any distance. */
function stripe(x: Float, width: number, size: Float): Float {
  const half = width / 2;
  return clamp(x.add(size.mul(0.5)), -half, half).sub(clamp(x.sub(size.mul(0.5)), -half, half)).div(size);
}

/** The same for a dashed pattern along the road. */
function dashes(along: Float, size: Float): Float {
  const painted = (t: Float) => floor(t.div(DASH_PERIOD)).mul(DASH).add(clamp(mod(t, DASH_PERIOD), 0, DASH));
  const t = along.add(DASH_PERIOD * 4 - 4.5);
  return painted(t.add(size.mul(0.5))).sub(painted(t.sub(size.mul(0.5)))).div(size);
}

/** Worn asphalt with painted lines. Texture coordinates are meters: across the road, and along the current piece. */
export function createRoadMaterial(assets: Assets, night: NightLights): MeshStandardNodeMaterial {
  const lateral = uv().x;
  const along = uv().y;
  const footprint = max(fwidth(uv()), 1e-4);

  const color = texture(assets.asphaltColor, uv().div(2)).rgb;
  const { slope, roughness } = sampleDetail(assets.asphaltDetail, uv().div(2));

  // Slow drift in tone, from patches and from long streaks left by traffic.
  const patches = texture(assets.noise, groundPosition.div(40)).r.add(texture(assets.noise, turnedGroundPosition.div(96)).r).sub(1);
  const streaks = texture(assets.noise, vec2(lateral.div(7.5), along.div(60))).b.sub(0.5);

  // Tires polish two bands in each lane, and engines drip between them.
  const fromLaneCenter = fract(lateral.add(HALF_ROAD).div(LANE_WIDTH)).sub(0.5).mul(LANE_WIDTH);
  const inLanes = smoothstep(HALF_ROAD + 0.2, HALF_ROAD - 0.1, abs(lateral));
  const tracks = bell(abs(fromLaneCenter).sub(0.8), 0.3).mul(inLanes);
  const drips = bell(fromLaneCenter, 0.32).mul(inLanes).mul(clamp(streaks.mul(1.6).add(0.55), 0, 1));

  // Lanes were paved side by side, leaving a dark seam beside each line.
  const wander = texture(assets.noise, vec2(0.37, along.div(12))).r.sub(0.5).mul(0.05);
  const toSeam = fromLaneCenter.sub(LANE_WIDTH / 2 - 0.14).add(wander);
  const seam = stripe(toSeam, 0.016, footprint.x).mul(inLanes).mul(smoothstep(0.42, 0.62, streaks.add(0.5)));

  // Dust gathers where nobody drives.
  const shoulder = smoothstep(HALF_ROAD, HALF_ROAD + 1.6, abs(lateral));
  const dust = shoulder.mul(clamp(patches.mul(0.8).add(0.45), 0, 1)).mul(0.4);

  const tone = patches.mul(0.42).add(streaks.mul(0.3)).add(1).mul(tracks.mul(0.1).add(1)).mul(drips.mul(0.3).oneMinus()).mul(seam.mul(0.65).oneMinus());
  const pavement = mix(color.mul(tone), vec3(0.17, 0.15, 0.12), dust);

  // Paint: solid yellow on the left edge, solid white on the right, dashed white between lanes.
  const toLaneLine = abs(fract(lateral.div(LANE_WIDTH).add(0.5)).sub(0.5)).mul(LANE_WIDTH);
  const betweenLanes = smoothstep(HALF_ROAD - 1, HALF_ROAD - 1.1, abs(lateral));
  const laneLines = stripe(toLaneLine, LINE_WIDTH, footprint.x).mul(dashes(along, footprint.y)).mul(betweenLanes);
  const rightLine = stripe(lateral.sub(HALF_ROAD), EDGE_LINE_WIDTH, footprint.x);
  const leftLine = stripe(lateral.add(HALF_ROAD), EDGE_LINE_WIDTH, footprint.x);

  const chips = texture(assets.noise, uv().div(1.5)).g.add(texture(assets.noise, uv().div(0.4)).g.mul(0.6)).sub(0.8);
  const kept = smoothstep(0.34, 0.12, chips.add(patches.mul(0.22))).mul(0.82).add(0.1);
  const paint = laneLines.add(rightLine).add(leftLine).mul(kept).clamp(0, 1);
  const paintColor = mix(vec3(0.62, 0.61, 0.58), vec3(0.56, 0.34, 0.045), leftLine.greaterThan(0).select(float(1), float(0)));
  const grime = streaks.mul(0.35).add(patches.mul(0.2)).add(0.92);

  const right = roadRight();
  const material = new MeshStandardNodeMaterial();
  material.name = 'road';
  const surface = mix(pavement, paintColor.mul(grime), paint).toVar();
  material.colorNode = surface;
  // Glass beads in the paint throw headlights back to the driver.
  material.emissiveNode = night.shine(surface, { gloss: 1, toCar: mix(float(0.28), float(0.75), paint) });
  material.roughnessNode = mix(roughness.sub(tracks.mul(0.07)).sub(drips.mul(0.1)), float(0.58), paint.mul(0.8));
  material.normalNode = flatGroundNormal(slope.mul(paint.mul(0.6).oneMinus()), right, aheadOf(right));
  return material;
}

/** Gravel that thins out into the grass beside the pavement. */
export function createVergeMaterial(assets: Assets, width: number, night: NightLights): MeshStandardNodeMaterial {
  const lateral = uv().x;
  const fromEdge = max(lateral.sub(ROAD_RIGHT), float(ROAD_LEFT).sub(lateral));
  const color = texture(assets.asphaltColor, uv().div(1.2)).rgb;
  const { slope, roughness } = sampleDetail(assets.asphaltDetail, uv().div(1.2));
  const ragged = texture(assets.noise, groundPosition.div(8)).r.add(texture(assets.noise, uv().div(1.5)).g.mul(0.7)).sub(0.85);

  const right = roadRight();
  const material = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  material.name = 'verge';
  const surface = color.mul(vec3(1.75, 1.5, 1.2)).toVar();
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { toCar: 0.4 });
  material.roughnessNode = roughness.mul(0.5).add(0.5);
  material.normalNode = flatGroundNormal(slope.mul(1.6), right, aheadOf(right));
  material.opacityNode = smoothstep(width * 0.95, width * 0.25, fromEdge.add(ragged.mul(width * 0.55)));
  return material;
}
