import type { Node } from 'three/webgpu';
import { abs, float, floor, Fn, fract, If, max, min, mix, sin, smoothstep, step, vec2, vec3, vec4 } from 'three/tsl';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;

/** How far behind the glass the display stands, and how high its platform is, in meters. */
const DISPLAY = 0.75;
const PLATFORM = 0.44;

const dice = (a: Float | number, b: Float | number) => fract(sin(float(a as never).mul(127.1).add(float(b as never).mul(311.7)).add(4.7)).mul(43758.5453)) as unknown as Float;
const within = (x: Float, half: Float | number, soft = 0.006) => smoothstep(float(half as never).add(soft), float(half as never).sub(soft), abs(x)) as unknown as Float;
/** Inside of an oval. */
const oval = (x: Float, y: Float, a: number, b: number) => smoothstep(1.06, 0.94, vec2(x.div(a), y.div(b)).length()) as unknown as Float;
/** Which cell of a row a place is in, and where in it, from its middle. */
const cell = (x: Float, wide: number): [Float, Float] => [floor(x.div(wide)) as unknown as Float, fract(x.div(wide)).sub(0.5).mul(wide) as unknown as Float];

/** Colors of things that people buy, none of them loud, by a number from 0 to 1. */
const color = (roll: Float): Vec3Node => mix(mix(vec3(0.36, 0.06, 0.045), vec3(0.07, 0.13, 0.25), step(0.22, roll)), mix(mix(vec3(0.42, 0.36, 0.25), vec3(0.07, 0.2, 0.13), step(0.62, roll)), mix(vec3(0.45, 0.24, 0.06), vec3(0.5, 0.49, 0.46), step(0.9, roll)), step(0.78, roll)), step(0.42, roll)) as unknown as Vec3Node;

/** A bottle that stands at zero: 0.3 m high, with a label. Its color, and whether it is there. */
function bottle(x: Float, y: Float, roll: Float): Vec4Node {
  const body = within(x, 0.036, 0.004).mul(step(0, y)).mul(step(y, 0.19));
  const neck = within(x, mix(float(0.036), float(0.0125), smoothstep(0.185, 0.225, y)) as unknown as Float, 0.003).mul(step(0.185, y)).mul(step(y, 0.3));
  const glass = mix(mix(vec3(0.03, 0.085, 0.035), vec3(0.12, 0.05, 0.015), step(0.4, roll)), vec3(0.22, 0.03, 0.035), step(0.75, roll));
  const label = within(y.sub(0.1) as unknown as Float, 0.045, 0.004);
  // One edge catches the light.
  const shine = within(x.add(0.02) as unknown as Float, 0.005, 0.004).mul(0.25);
  return vec4(mix(glass.add(shine), vec3(0.55, 0.5, 0.38), label.mul(0.85)), max(body, neck)) as unknown as Vec4Node;
}

/** What stands on the shelves along the back wall. `trade` tells what kind of shop it is, 0 to 3. */
function shelves(x: Float, y: Float, trade: Float, seed: Float, wall: Vec3Node): Vec3Node {
  const out = vec3(wall).toVar();
  const rack = (pitch: number) => {
    const [row, high] = [floor(y.div(pitch)), fract(y.div(pitch)).mul(pitch)] as unknown as [Float, Float];
    const there = step(0.15, y).mul(step(y, 2.5)) as unknown as Float;
    out.assign(mix(out, vec3(0.13, 0.08, 0.045), step(high, 0.022).mul(there)));
    return { row, high: high.sub(0.022) as unknown as Float, there };
  };
  If(trade.lessThan(0.5), () => {
    // Books: thin backs of all heights.
    const { row, high, there } = rack(0.33);
    const [n, at] = cell(x, 0.041);
    const roll = dice(n.add(seed.mul(70)) as unknown as Float, row);
    const tall = dice(n.mul(1.7) as unknown as Float, row.add(3) as unknown as Float).mul(0.09).add(0.18);
    const there_ = within(at, 0.0185, 0.002).mul(step(high, tall)).mul(step(0, high)).mul(step(0.07, roll)).mul(there);
    out.assign(mix(out, color(fract(roll.mul(7.3)) as unknown as Float).mul(within(high.sub(tall.mul(0.72)) as unknown as Float, 0.012, 0.003).mul(0.6).add(0.9)), there_));
  }).ElseIf(trade.lessThan(1.5), () => {
    const { row, high, there } = rack(0.4);
    const [n, at] = cell(x, 0.1);
    const roll = dice(n.add(seed.mul(31)) as unknown as Float, row);
    const one = bottle(at, high, fract(roll.mul(5.1)) as unknown as Float);
    out.assign(mix(out, one.rgb, one.a.mul(step(0.12, roll)).mul(there)));
  }).ElseIf(trade.lessThan(2.5), () => {
    // Clothes on a rail, and folded ones above.
    const [n, at] = cell(x, 0.13);
    const roll = dice(n.add(seed.mul(57)) as unknown as Float, 2);
    const hem = roll.mul(0.5).add(0.65);
    const hanging = within(at, mix(float(0.062), float(0.045), smoothstep(1.45, 1.72, y)) as unknown as Float, 0.006).mul(step(hem, y)).mul(step(y, 1.72));
    const folds = sin(at.mul(130).add(roll.mul(9))).mul(0.18).add(0.9);
    out.assign(mix(out, color(fract(roll.mul(3.7)) as unknown as Float).mul(1.15).add(0.03).mul(folds), hanging));
    out.assign(mix(out, vec3(0.3, 0.3, 0.3), within(y.sub(1.75) as unknown as Float, 0.012, 0.004)));
    const [m, beside] = cell(x, 0.36);
    const pile = y.sub(2).div(0.045);
    out.assign(mix(out, color(dice(m, floor(pile) as unknown as Float)).mul(1.2), within(beside, 0.14, 0.01).mul(step(0, pile)).mul(step(pile, dice(m, 8).mul(4).add(2)))));
    out.assign(mix(out, vec3(0.13, 0.08, 0.045), within(y.sub(1.98) as unknown as Float, 0.014, 0.004)));
  }).Else(() => {
    // Bread, in baskets.
    const { row, high, there } = rack(0.42);
    const [n, at] = cell(x.add(row.mul(0.11)) as unknown as Float, 0.24);
    const roll = dice(n.add(seed.mul(13)) as unknown as Float, row);
    const loaf = oval(at, high.sub(0.13) as unknown as Float, 0.105, 0.062);
    const cuts = smoothstep(0.35, 0.7, abs(fract(at.mul(16).add(high.mul(9))).sub(0.5)).mul(2)).mul(0.35).add(0.75);
    out.assign(mix(out, mix(vec3(0.36, 0.17, 0.055), vec3(0.5, 0.31, 0.13), roll).mul(cuts), loaf.mul(there)));
    out.assign(mix(out, vec3(0.24, 0.15, 0.07), within(at, 0.115, 0.004).mul(step(high, 0.085)).mul(step(0, high)).mul(there)));
  });
  return out as unknown as Vec3Node;
}

/** What is shown off behind the glass, on a platform: its color, and whether it is there. */
function display(x: Float, y: Float, trade: Float, seed: Float): Vec4Node {
  const out = vec4(0).toVar();
  const up = y.sub(PLATFORM).toVar() as unknown as Float;
  const put = (shade: Vec3Node, there: Float) => void out.assign(mix(out, vec4(shade, 1), there));
  If(trade.lessThan(0.5), () => {
    const [n, at] = cell(x, 0.46);
    const roll = dice(n, seed.mul(91) as unknown as Float);
    const layer = floor(up.div(0.043));
    const lean = dice(n.add(layer.mul(3)) as unknown as Float, 5).sub(0.5).mul(0.05);
    put(color(dice(n, layer.add(9) as unknown as Float)).mul(fract(up.div(0.043)).greaterThan(0.12).select(1, 0.35)) as unknown as Vec3Node, within(at.add(lean) as unknown as Float, 0.15, 0.004).mul(step(0, up)).mul(step(layer, roll.mul(6).add(1))) as unknown as Float);
  }).ElseIf(trade.lessThan(1.5), () => {
    const [n, at] = cell(x, 0.17);
    const roll = dice(n, seed.mul(91) as unknown as Float);
    const one = bottle(at.div(1.35) as unknown as Float, up.div(1.35) as unknown as Float, roll);
    put(one.rgb as unknown as Vec3Node, one.a.mul(step(0.3, fract(roll.mul(7)))) as unknown as Float);
  }).ElseIf(trade.lessThan(2.5), () => {
    // Dress forms: shoulders, a waist, a skirt or a coat, and a head.
    const [n, at] = cell(x, 0.98);
    const roll = dice(n, seed.mul(91) as unknown as Float);
    const waist = mix(float(0.115), float(0.185), smoothstep(0.62, 0.96, up)).sub(smoothstep(0.96, 1.05, up).mul(0.15));
    const skirt = mix(float(0.115), float(0.24), smoothstep(0.62, 0.2, up));
    const wide = mix(skirt, waist, step(0.62, up)) as unknown as Float;
    const folds = sin(at.mul(60)).mul(0.12).mul(step(up, 0.62)).add(0.95);
    put(vec3(0.16, 0.15, 0.14), within(at, 0.012, 0.004).mul(step(0, up)).mul(step(up, 0.3)) as unknown as Float);
    put(color(roll).mul(1.3).add(0.02).mul(folds) as unknown as Vec3Node, within(at, wide, 0.008).mul(step(0.2, up)).mul(step(up, 1.04)) as unknown as Float);
    put(vec3(0.5, 0.47, 0.42), max(oval(at, up.sub(1.24) as unknown as Float, 0.078, 0.112), within(at, 0.035, 0.005).mul(step(1, up)).mul(step(up, 1.16))) as unknown as Float);
  }).Else(() => {
    // Cakes on stands.
    const [n, at] = cell(x, 0.4);
    const roll = dice(n, seed.mul(91) as unknown as Float);
    const high = roll.mul(0.16).add(0.1);
    put(vec3(0.5, 0.5, 0.48), max(within(at, 0.014, 0.004).mul(step(up, high)), within(at, 0.155, 0.006).mul(within(up.sub(high) as unknown as Float, 0.008, 0.003))).mul(step(0, up)) as unknown as Float);
    const cake = up.sub(high.add(0.008));
    const icing = mix(mix(vec3(0.5, 0.25, 0.25), vec3(0.16, 0.075, 0.035), step(0.35, roll)), vec3(0.55, 0.5, 0.4), step(0.7, roll));
    put(mix(vec3(0.44, 0.27, 0.11), icing, step(0.055, cake)) as unknown as Vec3Node, within(at, 0.125, 0.006).mul(step(0, cake)).mul(step(cake, 0.1)) as unknown as Float);
  });
  // The platform, which everything stands on.
  out.assign(mix(out, vec4(0.34, 0.31, 0.26, 1), step(y, PLATFORM)));
  return out as unknown as Vec4Node;
}

/**
 * A look into a shop: the color of what the line of sight meets, and how far behind the glass that is. `place` and `above`
 * are where it goes through the glass, `across` and `rise` how far it moves aside and up for each meter into the room,
 * `far` how deep it gets, and `wall` the color of the room there.
 */
export const shopWindow = /*@__PURE__*/ Fn(([place, above, across, rise, far, seed, wall, onBack]: [Float, Float, Float, Float, Float, Float, Vec3Node, Float]) => {
  const trade = floor(dice(seed, 41).mul(4)).toVar() as unknown as Float;
  const out = vec4(wall, far).toVar();
  If(onBack.greaterThan(0.5), () => void out.rgb.assign(shelves(place.add(across.mul(far)) as unknown as Float, above.add(rise.mul(far)) as unknown as Float, trade, seed, wall)));
  If(far.greaterThan(DISPLAY), () => {
    const shown = display(place.add(across.mul(DISPLAY)) as unknown as Float, above.add(rise.mul(DISPLAY)) as unknown as Float, trade, seed).toVar();
    out.assign(mix(out, vec4(shown.rgb, min(far, DISPLAY)), shown.a));
  });
  return out;
}) as unknown as (place: Float, above: Float, across: Float, rise: Float, far: Float, seed: Float, wall: Vec3Node, onBack: Float) => Vec4Node;
