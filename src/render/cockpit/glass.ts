import { CustomBlending, DoubleSide, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, Vector2, Vector3, type Node, type Texture } from 'three/webgpu';
import {
  acos,
  atan,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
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
  screenSize,
  screenUV,
  select,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  viewportMipTexture,
} from 'three/tsl';
import type { CabinLight } from './light';
import type { CockpitTextures } from './materials';
import { creepOf, PIVOT_BELOW, WIPERS, type WiperMotion } from './wiper-motion';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

/** Size of the windshield in meters, across the bottom and up the slope. */
export const GLASS_WIDTH = 1.3;
export const GLASS_HEIGHT = 0.73;

export interface Panes {
  windshield: MeshBasicNodeMaterial;
  windows: MeshBasicNodeMaterial;
}

/**
 * Glass seen from inside. It darkens the view slightly, mirrors the dashboard faintly, and carries a film of dust that
 * is invisible until the sun shines through it.
 */
export function createGlass(light: CabinLight, { wear }: CockpitTextures): { dry: Panes; wet: Panes; water: Water } {
  const water = new Water(wear);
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

  /** `behind` is the picture seen through water on the glass, or null for dry glass. */
  const glass = (film: FloatNode, cover: FloatNode, dark: FloatNode, behind: Vec3Node | null) => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    material.blending = CustomBlending;
    material.blendSrc = OneFactor;
    material.blendDst = OneMinusSrcAlphaFactor;
    const added = mirrored().add(glare(film)).mul(cover.oneMinus()).add(vec3(0.0015).mul(cover));
    const held = max(dark, cover);
    material.outputNode = behind ? vec4(added.add(behind.mul(held.oneMinus())), 1) : vec4(added, held);
    material.fog = false;
    return material;
  };

  // Windshield: texture coordinates run from the lower left corner to the upper right.
  const at = uv();
  const place = vec2(at.x.sub(0.5).mul(GLASS_WIDTH), at.y.mul(GLASS_HEIGHT));
  const dirt = texture(wear, place.div(0.55));
  const streaks = texture(wear, place.div(1.3).add(0.37));
  let swept: FloatNode = float(0);
  let ridge: FloatNode = float(0);
  for (const { x, inner, outer } of WIPERS) {
    const reach = length(place.sub(vec2(x, -PIVOT_BELOW)));
    const inside = smoothstep(outer, outer - 0.012, reach).mul(smoothstep(inner - 0.01, inner + 0.02, reach));
    swept = max(swept, inside);
    ridge = max(ridge, smoothstep(0.014, 0, reach.sub(outer).abs()));
  }
  const film = mix(dirt.g.mul(0.055).add(streaks.a.mul(0.02)), dirt.g.mul(0.02).add(streaks.r.mul(0.012)), swept).add(ridge.mul(streaks.a).mul(0.03)).add(0.006) as FloatNode;

  // Black baked-on paint around the edge, breaking up into dots, and a patch behind the mirror.
  const edge = min(min(at.x, at.x.oneMinus()).mul(GLASS_WIDTH), min(at.y, at.y.oneMinus()).mul(GLASS_HEIGHT));
  const patch = length(place.sub(vec2(0, GLASS_HEIGHT - 0.045)).mul(vec2(1, 0.6))).sub(0.03);
  const border = min(edge, patch.add(0.0125));
  const cell = place.div(0.0034);
  const staggered = vec2(cell.x.add(floor(cell.y).mod(2).mul(0.5)), cell.y).fract().sub(0.5).length();
  const size = clamp(float(0.03).sub(border).div(0.018), 0, 0.72);
  // Dots smaller than a pixel would shimmer, so they melt into an even gray.
  const blur = fwidth(cell.x).add(fwidth(cell.y)).mul(0.5);
  const dots = mix(smoothstep(blur.mul(0.7), blur.mul(-0.7), staggered.sub(size)), min(size.mul(size).mul(3.0), 1), smoothstep(0.35, 0.8, blur));
  const cover = max(smoothstep(0.0125, 0.011, border), dots.mul(smoothstep(0.03, 0.028, border))) as FloatNode;

  // A dark band across the top against the sun.
  const shade = smoothstep(GLASS_HEIGHT - 0.15, GLASS_HEIGHT - 0.01, place.y).mul(0.62).add(0.09) as FloatNode;
  const plain = texture(wear, uv().div(0.7));
  const dust = plain.g.mul(0.03).add(plain.r.mul(0.01)).add(0.003) as FloatNode;
  // The side windows are laid out in meters already, ahead and up.
  const panes = (wet: boolean): Panes => ({
    windshield: glass(film, cover, shade, wet ? water.through(place as unknown as Vec2Node, true) : null),
    windows: glass(dust, float(0), float(0.16), wet ? water.through(uv() as unknown as Vec2Node, false) : null),
  });
  return { dry: panes(false), wet: panes(true), water };
}

/** Bends of the picture behind a drop and behind a sheet of water, as shares of its height, and how blurred both are. */
const DROP_BEND = 0.2;
const SHEET_BEND = 0.055;

/**
 * Rain on the outside of the glass: drops that land, grow and run, and wipers that clear them away. Each drop is a small
 * lens and shows the picture behind the glass upside down.
 */
export class Water {
  readonly rain = uniform(0);
  /** How much water there is on the glass, 0 to 1. Outlasts the rain. */
  readonly soaked = uniform(0);
  /** Rain fallen so far, in seconds of full rain, and how far the water has crept over the windshield and the windows, in meters. */
  private readonly fallen = uniform(0);
  private readonly crept = uniform(new Vector2());
  /** Seconds since the wipe began, how long it takes, and seconds between its start and that of the one before. */
  private readonly wipe = uniform(new Vector3(1e3, 1.3, 1e3));

  constructor(private readonly noise: Texture) {}

  /** `speed` is the car's, in m/s. */
  update(dt: number, rain: number, wet: number, speed: number, { time, stroke, before }: WiperMotion): void {
    this.rain.value = rain;
    this.soaked.value = Math.max(Math.sqrt(rain), wet * 0.55);
    this.fallen.value = (this.fallen.value + dt * rateOf(rain)) % 4096;
    const creep = creepOf(Math.abs(speed));
    this.crept.value.x = (this.crept.value.x + creep * dt) % 64;
    this.crept.value.y = (this.crept.value.y + (0.004 + Math.abs(speed) * 0.0035) * dt) % 64;
    this.wipe.value.set(time, stroke, before);
  }

  /** Seconds since a wiper last passed a place on the windshield. See WiperMotion.since. */
  private since(place: Vec2Node): FloatNode {
    const { x: time, y: stroke, z: before } = this.wipe;
    let age: FloatNode = float(1e3);
    for (const { x, inner, outer, rest, far } of WIPERS) {
      const from = place.sub(vec2(x, -PIVOT_BELOW));
      const reach = length(from);
      const share = clamp(atan(from.y, from.x).sub(rest).div(far - rest), 0, 1);
      const out = acos(share.mul(-2).add(1)).mul(stroke).div(2 * Math.PI);
      const back = stroke.sub(out);
      const passed = select(time.greaterThanEqual(back), time.sub(back), select(time.greaterThanEqual(out), time.sub(out), time.add(before).sub(back)));
      const angle = atan(from.y, from.x);
      const swept = reach.greaterThan(inner).and(reach.lessThan(outer)).and(angle.greaterThan(rest - 0.02)).and(angle.lessThan(far + 0.02));
      age = min(age, select(swept, passed, float(1e3)));
    }
    return age as unknown as FloatNode;
  }

  /** The picture behind the glass as water on it bends it. `place` is in meters. */
  through(place: Vec2Node, wiped: boolean): Vec3Node {
    return Fn(() => {
      const noise = (at: unknown) => texture(this.noise, at as Vec2Node);
      const rate = rateNode(this.rain);
      const since = (at: Vec2Node): FloatNode => (wiped ? this.since(at) : (float(1e3) as unknown as FloatNode));
      const crept = wiped ? vec2(0, this.crept.x) : vec2(this.crept.y.negate(), this.crept.x.min(0));
      const here = since(place).toVar();
      // No drop is a circle.
      const uneven = place.add(noise(place.div(0.047)).rg.sub(0.5).mul(0.0022)).toVar();

      const slope = vec2(0).toVar();
      const drop = float(0).toVar();
      // Size of a square that holds one drop, seconds of rain until the next one takes its place, and how far it drifts with the water.
      for (const [size, lasts, drift, share, shift] of [[0.0085, 7, 0.12, 0.72, 0], [0.0165, 11, 0.3, 0.55, 5.3], [0.034, 16, 0.75, 0.36, 9.1]] as const) {
        const moved = uneven.sub(crept.mul(drift)).div(size).add(shift);
        const cell = floor(moved);
        const dice = fract(sin(vec3(cell.x.mul(127.1).add(cell.y.mul(311.7)), cell.x.mul(269.5).add(cell.y.mul(183.3)), cell.x.mul(419.2).add(cell.y.mul(371.9)))).mul(43758.5453)).toVar();
        const turn = this.fallen.div(lasts).add(dice.x);
        const age = fract(turn).mul(lasts).toVar();
        const again = fract(dice.yz.add(floor(turn).mul(vec2(0.618, 0.414)))).toVar();
        const middle = again.mul(0.44).add(0.28);
        const radius = again.x.mul(again.x).mul(0.24).add(0.1).mul(smoothstep(0, 0.12, age).mul(0.5).add(0.5)).mul(smoothstep(float(lasts), float(lasts * 0.8), age).mul(0.7).add(0.3));
        // Where its middle is on the glass, and whether it landed after the blade went by.
        const at = cell.add(middle).sub(shift).mul(size).add(crept.mul(drift));
        const stands = step(age, since(at as unknown as Vec2Node).mul(rate)).mul(step(dice.z, this.soaked.mul(share)));
        const from = fract(moved).sub(middle).div(radius).mul(vec2(1, smoothstep(0.02, 0.1, crept.y.abs()).mul(-0.12).add(1)));
        const away = length(from);
        const inside = smoothstep(1, 0.78, away).mul(stands);
        slope.assign(mix(slope, from.mul(away.mul(away).mul(0.55).add(0.45)), inside));
        drop.assign(max(drop, inside));
      }

      // Runners: heavy drops that slide in their own lane, and leave a wet trail of beads.
      const lane = uneven.x.div(0.031);
      const id = floor(lane);
      const luck = fract(sin(id.mul(91.7).add(3.1)).mul(43758.5453));
      const wander = noise(vec2(id.mul(0.37), uneven.y.mul(1.7))).r.sub(0.5).mul(0.55);
      const run = uneven.y.sub((wiped ? this.crept.x : this.crept.x.min(0)).mul(luck.mul(2.2).add(1.6))).div(0.24).add(luck.mul(7));
      const along = fract(run);
      const [x, y] = [fract(lane).sub(0.5).sub(wander), along.sub(0.5)];
      const head = vec2(x.div(0.19), y.div(0.026));
      const up = smoothstep(-0.001, 0.001, this.crept.x);
      const trail = smoothstep(0.17, 0.05, x.abs()).mul(mix(smoothstep(0, 0.02, y).mul(smoothstep(0.42, 0.05, y)), smoothstep(0, -0.02, y).mul(smoothstep(-0.42, -0.05, y)), up)).mul(smoothstep(0.35, 0.6, noise(vec2(id.mul(0.61), uneven.y.div(0.05))).g));
      const wetLane = step(fract(luck.mul(13.7).add(floor(run).mul(0.37))), this.soaked.mul(0.5)).mul(smoothstep(0.7, 2.2, here));
      const runner = max(smoothstep(1, 0.75, length(head)), trail.mul(0.8)).mul(wetLane);
      slope.assign(mix(slope, select(length(head).lessThan(1), head, vec2(x.div(0.17), 0.1)), runner));
      drop.assign(max(drop, runner));

      // Between the drops lies a thin sheet that wobbles, thicker the longer it rained on it, and smeared right behind a blade.
      const wobble = noise(place.sub(crept.mul(1.4)).div(vec2(0.11, 0.19))).rg.sub(0.5).add(noise(place.sub(crept.mul(2.1)).div(vec2(0.045, 0.08))).gr.sub(0.5).mul(0.5));
      const sheet = smoothstep(0.4, 3.2, here).mul(this.rain.mul(0.75).add(0.12)).mul(this.soaked);
      const reach = length(place.sub(vec2(WIPERS[0]!.x, -PIVOT_BELOW)));
      const smear = wiped ? exp(here.mul(-4.5)).mul(noise(vec2(reach.mul(9), 0.3)).g.sub(0.5)).mul(0.5) : float(0);
      const bend = wobble.mul(sheet).mul(SHEET_BEND).add(vec2(0, smear.mul(0.03))).sub(slope.mul(drop).mul(DROP_BEND));

      // Across and up on the glass are nearly across and up in the picture.
      const shape = screenSize.y.div(screenSize.x);
      const offset = vec2(bend.x.mul(shape), bend.y.negate()).toVar();
      const blurred = drop.mul(3.1).add(sheet.mul(1.4)).add(smear.abs().mul(4)).toVar();
      const picture = (at: unknown, blur: unknown) => viewportMipTexture(clamp(at as Vec2Node, 0.002, 0.998), blur as FloatNode) as unknown as Node<'vec4'>;
      // What lies on this side of the glass is not behind it. There the drop looks the other way, or straight ahead.
      const [first, second] = [picture(screenUV.add(offset), blurred).toVar(), picture(screenUV.sub(offset.mul(0.7)), blurred).toVar()];
      const straight = picture(screenUV, 0).rgb;
      const open = (seen: Node<'vec4'>) => smoothstep(0.93, 0.995, seen.a);
      const behind = mix(mix(straight, second.rgb, open(second as never)), first.rgb, open(first as never));
      // A drop's rim sends the light elsewhere.
      const rim = smoothstep(0.62, 1, length(slope)).mul(drop).mul(0.42).oneMinus();
      return behind.mul(rim);
    })() as unknown as Vec3Node;
  }
}

/** How fast drops land for how hard it rains. */
const rateOf = (rain: number): number => (rain > 0 ? 0.5 + 2.3 * rain : 0);
const rateNode = (rain: Node<'float'>): FloatNode => select(rain.greaterThan(0), rain.mul(2.3).add(0.5), float(0)) as unknown as FloatNode;
