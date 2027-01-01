import { DoubleSide, MeshStandardNodeMaterial, type Node, type Texture } from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, float, floor, fract, fwidth, max, min, mix, normalize, positionWorld, select, sin, smoothstep, step, texture, transformNormalToView, uv, varying, vec2, vec3 } from 'three/tsl';
import { FLOOR, GROUND_FLOOR, WALL } from '../../world/island/mason';
import type { NightLights } from '../night';
import { wetness } from './wet';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;

const f = (node: unknown) => node as Float;
const v3 = (node: unknown) => node as Vec3Node;

/** A repeatable value from 0 to 1 for a number, or a pair of them. */
const dice = (a: Float, b: Float = f(float(0))) => f(fract(sin(a.mul(127.1).add(b.mul(311.7)).add(4.7)).mul(43758.5453)));

/** How much of a pixel `size` wide, centered `x` from the middle of a stripe, the stripe covers. */
const stripe = (x: Float, half: number | Float, size: Float) => {
  const h = f(float(half as never));
  return f(clamp(x.add(size.mul(0.5)), h.negate(), h).sub(clamp(x.sub(size.mul(0.5)), h.negate(), h)).div(size));
};

const facing = () => varying(attribute<'vec3'>('normal', 'vec3'));
/** Width, height, seed, and what the wall shows. */
const about = () => varying(attribute<'vec4'>('data', 'vec4'));

const PLASTER = [[0.52, 0.45, 0.33], [0.54, 0.5, 0.42], [0.5, 0.29, 0.19], [0.48, 0.34, 0.15], [0.53, 0.52, 0.48], [0.33, 0.4, 0.42], [0.52, 0.37, 0.27], [0.4, 0.43, 0.33]] as const;
const CLOTHS = [[0.5, 0.08, 0.05], [0.08, 0.2, 0.4], [0.55, 0.42, 0.12], [0.6, 0.56, 0.48], [0.1, 0.3, 0.16], [0.35, 0.16, 0.3]] as const;
const SHUTTER = [[0.04, 0.13, 0.1], [0.05, 0.12, 0.2], [0.2, 0.09, 0.045], [0.34, 0.33, 0.3], [0.09, 0.2, 0.22]] as const;

/** One of a list of colors. */
function choose(list: readonly (readonly [number, number, number])[], roll: Float): Vec3Node {
  let out = v3(vec3(...list[0]!));
  list.slice(1).forEach((color, i) => (out = v3(mix(out, vec3(...color), step((i + 1) / list.length, roll)))));
  return out;
}

/** Plaster with windows, shutters, doors and shop fronts, painted where the plan of each house has them. */
export function createWallMaterial(noise: Texture, night: NightLights): MeshStandardNodeMaterial {
  const wall = about();
  const [x, y] = [f(uv().x), f(uv().y)];
  const pixel = max(fwidth(uv()), 1e-4);
  const [px, py] = [f(pixel.x), f(pixel.y)];
  // Rounded, because the hash below would turn the last digits of an interpolated number into noise.
  const [wide, tall, seed, shows] = [f(wall.x), f(wall.y), f(floor(wall.z.mul(1000).add(0.5)).div(1000)), f(wall.w)];
  const is = (kind: number) => f(select(abs(shows.sub(kind)).lessThan(0.5), 1, 0));
  const [isFront, isShop, isSide, isMetal, isGlass, isChurch] = [is(WALL.front), is(WALL.shop), is(WALL.side), is(WALL.metal), is(WALL.glass), is(WALL.church)];

  // Which floor and which bay this spot belongs to, and where in them it lies.
  const upstairs = step(GROUND_FLOOR, y);
  const level = f(mix(float(0), floor(y.sub(GROUND_FLOOR).div(FLOOR)).add(1), upstairs));
  const above = f(mix(y, y.sub(GROUND_FLOOR).sub(level.sub(1).mul(FLOOR)), upstairs));
  const bays = max(floor(wide.div(2.75).add(0.5)), 1);
  const bay = wide.div(bays);
  const column = floor(x.div(bay));
  const beside = f(x.sub(column.add(0.5).mul(bay)));
  const own = dice(f(column.add(seed.mul(91))), f(level.add(seed.mul(17))));
  const roll = dice(f(own.mul(37)), seed);
  const exists = f(step(level.mul(FLOOR).add(GROUND_FLOOR - 0.5), tall).mul(step(0, y)));

  // Upper windows: tall, with a frame, shutters on both sides, and a stone sill.
  const window = f(max(isFront, max(isShop, isSide.mul(step(own, 0.42)))).mul(exists));
  const middle = f(above.sub(1.62));
  const opening = stripe(beside, 0.5, px).mul(stripe(middle, 0.86, py));
  const frame = stripe(beside, 0.58, px).mul(stripe(middle, 0.94, py)).sub(opening);
  const bars = max(stripe(beside, 0.032, px), stripe(f(middle.sub(0.36)), 0.028, py)).mul(opening);
  const surround = stripe(beside, 0.7, px).mul(stripe(middle, 1.06, py)).sub(opening).sub(frame).max(0);
  const closed = step(roll, 0.13);
  const leaf = f(abs(beside).sub(mix(float(0.86), float(0.26), closed)));
  const shutters = stripe(leaf, 0.245, px).mul(stripe(middle, 0.92, py)).mul(step(0.25, seed));
  const sill = stripe(beside, 0.74, px).mul(stripe(f(above.sub(0.64)), 0.05, py));

  // The ground floor of a house has a door in one bay and windows in the others. A shop is mostly glass.
  const doorBay = floor(dice(seed, f(float(3))).mul(bays));
  const isDoor = f(step(level, 0.5).mul(isFront).mul(f(select(abs(column.sub(doorBay)).lessThan(0.5), 1, 0))));
  const door = stripe(beside, 0.55, px).mul(stripe(f(y.sub(1.15)), 1.15, py)).mul(isDoor);
  const doorway = stripe(beside, 0.72, px).mul(stripe(f(y.sub(1.24)), 1.24, py)).mul(isDoor).sub(door).max(0);
  const isStore = f(step(level, 0.5).mul(isShop));
  const pane = stripe(beside, f(bay.mul(0.5).sub(0.2)), px).mul(stripe(f(y.sub(1.52)), 1.1, py)).mul(isStore);
  const mullion = max(stripe(beside, 0.035, px), stripe(f(y.sub(2.18)), 0.03, py)).mul(pane);
  const board = stripe(f(y.sub(3.12)), 0.24, py).mul(isStore).mul(stripe(f(x.sub(wide.mul(0.5))), f(wide.mul(0.5).sub(0.25)), px));

  const plainWindow = f(window.mul(isDoor.oneMinus()).mul(isStore.oneMinus()));
  // Church windows are narrow, with a round top.
  const lancet = f(max(step(1.35, abs(beside).mul(2.2).add(max(y.sub(5.6), 0).mul(1.1))).oneMinus(), 0).mul(step(2.6, y)).mul(step(y, 6.6)).mul(isChurch).mul(step(6, wide)));
  const cab = f(isGlass.mul(stripe(f(x.sub(wide.mul(0.5))), f(wide.mul(0.5).sub(0.05)), px)));

  const glass = f(max(opening.mul(plainWindow).mul(shutters.mul(closed).oneMinus()), max(pane, max(lancet.mul(0.9), cab))).mul(bars.mul(plainWindow).oneMinus()).mul(mullion.oneMinus()));
  const white = f(max(frame, bars).mul(plainWindow));
  const slatted = f(shutters.mul(plainWindow));

  // What the walls are made of.
  const grime = texture(noise, vec2(x.add(seed.mul(57)), y).div(9)).r.sub(0.5);
  const fine = texture(noise, vec2(x, y).div(1.7).add(seed)).g.sub(0.5);
  const streak = texture(noise, vec2(y.div(26), x.div(3.1).add(seed.mul(3)))).b.sub(0.5);
  const foot = smoothstep(0.9, 0.05, y.add(grime));
  const paint = choose(PLASTER, dice(seed, f(float(11))));
  const plaster = paint.mul(grime.mul(0.34).add(fine.mul(0.14)).add(streak.mul(0.2)).add(1)).mul(foot.mul(0.32).oneMinus());
  const ribs = sin(x.mul((2 * Math.PI) / 0.33));
  const rust = smoothstep(0.12, 0.34, grime.add(streak.mul(0.7)));
  const metal = mix(mix(vec3(0.36, 0.38, 0.38), vec3(0.3, 0.16, 0.1), step(0.9, seed)), vec3(0.24, 0.12, 0.06), rust.mul(0.6)).mul(ribs.mul(0.1).mul(smoothstep(0.16, 0.05, px)).add(0.95));
  const stone = vec3(0.45, 0.42, 0.36);
  const wood = choose(SHUTTER, dice(seed, f(float(23))));

  const base = mix(plaster, metal, isMetal);
  let color = v3(mix(base, stone.mul(grime.mul(0.3).add(1)), clamp(surround.add(sill).mul(plainWindow).add(doorway), 0, 1)));
  color = v3(mix(color, vec3(0.6, 0.59, 0.55), white));
  color = v3(mix(color, wood, clamp(slatted.add(door), 0, 1)));
  color = v3(mix(color, choose(SHUTTER, dice(seed, f(float(31)))).mul(1.2), board));
  color = v3(mix(color, vec3(0.03), mullion));
  // Behind the glass there is a room as deep as it is wide. The line of sight goes on until it meets one of its walls.
  const out = facing();
  const along = vec3(out.z.negate(), 0, out.x);
  const sight = positionWorld.sub(cameraPosition).normalize();
  const inward = max(sight.dot(out).negate(), 0.05);
  const [aside, rise] = [f(sight.dot(along).div(inward)), f(sight.y.div(inward))];
  const [roomTall, roomDeep] = [3, 3.6];
  // Wall coordinates run along `along` or against it, whichever way the wall was drawn.
  const way = f(select(fwidth(uv().x.sub(positionWorld.dot(along))).lessThan(fwidth(uv().x.add(positionWorld.dot(along)))), 1, -1));
  const across = f(aside.mul(way));
  // A shop is one room behind all of its panes.
  const [place, half] = [f(mix(beside, x.sub(wide.mul(0.5)), isStore)), f(mix(bay.mul(0.5), wide.mul(0.5), isStore))];
  const toSide = f(select(across.greaterThan(0), half.sub(place), half.add(place)).div(max(abs(across), 1e-3)));
  const toFlat = f(select(rise.greaterThan(0), float(roomTall).sub(above), above).div(max(abs(rise), 1e-3)));
  const far = f(min(min(toSide, toFlat), roomDeep));
  const hit = vec2(place.add(across.mul(far)), above.add(rise.mul(far)));
  const onBack = f(step(roomDeep - 0.01, far));
  const onFloor = f(step(hit.y, 0.03).mul(onBack.oneMinus()));
  // Shelves with goods along the back of a shop, a picture or a door in a room upstairs.
  const goods = choose(CLOTHS, dice(f(floor(hit.x.div(0.23)).add(seed.mul(70))), f(floor(hit.y.div(0.48)))));
  const shelf = step(0.14, fract(hit.y.div(0.48))).mul(step(hit.y, 2.35)).mul(step(0.12, fract(hit.x.div(0.23))));
  const walls = mix(vec3(0.36, 0.31, 0.23), vec3(0.3, 0.32, 0.3), roll);
  const back = mix(walls, goods, shelf.mul(isStore));
  const inside = mix(mix(walls.mul(0.75), back, onBack), vec3(0.17, 0.11, 0.07), onFloor);
  // Daylight only reaches the front of the room.
  const daylight = f(float(0.42).div(far.mul(far).mul(0.7).add(1)));
  const curtain = stripe(f(abs(beside).sub(0.42)), 0.17, px).mul(step(0.4, own)).mul(plainWindow);
  const room = v3(mix(inside.mul(daylight), vec3(0.32, 0.3, 0.26).mul(0.75), curtain));
  // Rain darkens plaster from the ground up and below every sill.
  color = v3(color.mul(wetness.mul(smoothstep(5, 0, y.add(streak.mul(7))).mul(0.3).add(0.14)).oneMinus()));
  color = v3(mix(color, room, glass));
  const seen = color.toVar() as unknown as Vec3Node;

  const material = new MeshStandardNodeMaterial();
  material.name = 'walls';
  material.colorNode = seen;
  material.roughnessNode = mix(mix(float(0.9), float(0.45), isMetal), float(0.06), glass);
  // The reveal of a window lies in shade, more so at the top.
  const recess = clamp(opening.sub(stripe(beside, 0.44, px).mul(stripe(f(middle.add(0.07)), 0.79, py))), 0, 1).mul(plainWindow);
  material.aoNode = recess.mul(0.6).oneMinus().mul(smoothstep(-0.3, 1.2, y).mul(0.25).add(0.75));
  const slats = sin(y.mul((2 * Math.PI) / 0.07)).mul(slatted).mul(smoothstep(0.03, 0.01, py)).mul(0.5);
  material.normalNode = transformNormalToView(normalize(out.add(vec3(0, slats.add(fine.mul(0.05)), 0)).add(along.mul(ribs.mul(isMetal).mul(0.3).mul(smoothstep(0.16, 0.05, px))))));

  // Lights in the evening: about half of the windows, each a little different, and every shop.
  const awake = f(step(0.5, dice(f(own.mul(71)), f(seed.add(0.3)))));
  const lamp = mix(vec3(1, 0.62, 0.28), vec3(1, 0.8, 0.55), roll).mul(own.mul(0.6).add(0.5));
  const lit = f(glass.mul(max(max(awake.mul(window), isStore), isGlass.mul(0.35))).mul(curtain.mul(0.45).oneMinus()));
  material.emissiveNode = night.shine(v3(seen.mul(glass.oneMinus())), { toCar: 0.12 }).add(lamp.mul(lit).mul(night.on).mul(mix(inside.mul(4.2).add(0.25), vec3(1), isGlass)).mul(1.15)).add(v3(inside.mul(vec3(1, 0.8, 0.55))).mul(isStore).mul(glass).mul(0.55));
  return material;
}

/** Clay tiles in rows, each a little different. */
export function createRoofMaterial(noise: Texture, night: NightLights): MeshStandardNodeMaterial {
  const roof = about();
  const [x, y] = [f(uv().x), f(uv().y)];
  const pixel = max(fwidth(uv()), 1e-4);
  const [wideTile, longTile] = [0.235, 0.36];
  const near = f(smoothstep(0.11, 0.03, max(pixel.x, pixel.y.mul(0.6))));
  const row = floor(y.div(longTile));
  const column = floor(x.div(wideTile));
  const own = dice(f(column), f(row.add(roof.z.mul(53))));
  const round = f(fract(x.div(wideTile)).sub(0.5));
  const step_ = f(fract(y.div(longTile)));
  const moss = smoothstep(0.1, 0.34, texture(noise, vec2(x.add(roof.z.mul(91)), y).div(7)).r.sub(0.5).add(texture(noise, vec2(x, y).div(1.3)).g.sub(0.5).mul(0.4)));
  const clay = mix(mix(vec3(0.33, 0.135, 0.07), vec3(0.44, 0.24, 0.13), own), vec3(0.22, 0.1, 0.065), dice(f(own.mul(9.1))).mul(0.6));
  const flat = vec3(0.36, 0.165, 0.088);
  const valley = smoothstep(0.32, 0.5, abs(round));
  const lap = smoothstep(0.14, 0, step_);
  const seen = mix(flat, clay, near.mul(0.85).add(0.15)).mul(roof.z.mul(0.3).add(0.85)).mul(mix(float(0.86), valley.mul(0.5).add(lap.mul(0.35)).oneMinus(), near));
  const color = v3(mix(seen, vec3(0.13, 0.135, 0.085), moss.mul(0.45))).toVar() as unknown as Vec3Node;

  const material = new MeshStandardNodeMaterial({ roughness: 0.86 });
  material.name = 'roofs';
  material.colorNode = color;
  const out = facing();
  const along = normalize(vec3(out.z.negate(), 0, out.x));
  material.normalNode = transformNormalToView(normalize(out.add(along.mul(round.mul(1.7).mul(near)))));
  material.emissiveNode = night.shine(color, { toCar: 0.1 });
  return material;
}

/** Things of one color each: stone, iron, cloth, painted wood and steel. */
export function createPaintedMaterial(night: NightLights): MeshStandardNodeMaterial {
  const paint = about();
  const material = new MeshStandardNodeMaterial();
  material.name = 'painted';
  material.side = DoubleSide;
  material.colorNode = paint.rgb;
  material.roughnessNode = paint.a;
  material.normalNode = transformNormalToView(normalize(facing()));
  material.emissiveNode = night.shine(v3(paint.rgb), { toCar: 0.2 });
  return material;
}
