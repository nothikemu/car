import { Color, DataTexture, DataUtils, HalfFloatType, NearestFilter, RGBAFormat, TempNode, Vector2, Vector3, type Node, type NodeBuilder } from 'three/webgpu';
import { abs, atan, clamp, dot, float, floor, Fn, fract, If, int, ivec2, max, mix, positionWorld, sin, smoothstep, step, textureLoad, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from './uniforms';
import { clamp as limit, type Vec3 } from '../core/math';
import { FLOOR, GROUND_FLOOR, WALL } from '../world/island/mason';
import type { Land } from '../world/island/land';
import { Ring, ROW, ROWS, WIDE, type Falling } from '../world/ring';
import type { NightLights } from './night';

type Float = Node<'float'>;
type Int = Node<'int'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;
type Triple = readonly [number, number, number];

/** Rougher surfaces than this mirror nothing that one could tell from the sky. */
const ROUGH = 0.42;
/** Houses are only known around the car. Farther from it than this their mirror images fade, in meters. */
const KNOWN = { all: 42, none: 75 };
/** Roofs rise this far above the walls, as far as one sees from below. */
const ROOF = 1.3;
/** What lies beside a road, as shares of light. */
const GROUNDS: Record<string, Triple> = { asphalt: [0.07, 0.07, 0.072], concrete: [0.36, 0.35, 0.32], grass: [0.075, 0.1, 0.032], gravel: [0.24, 0.21, 0.17], dirt: [0.2, 0.15, 0.1], sand: [0.5, 0.42, 0.3], rock: [0.22, 0.19, 0.16], water: [0.03, 0.05, 0.06] };

/** Light from all around, as surfaces ask for it: the sky, and for smooth ones also what stands in front of it. */
class MirroredLandNode extends TempNode {
  static get type(): string {
    return 'MirroredLandNode';
  }

  constructor(
    private readonly sky: Node,
    private readonly around: (direction: Vec3Node, rough: Float) => Vec4Node,
  ) {
    super('vec3');
  }

  override setup(builder: NodeBuilder): Node {
    const context = builder.context as { getUV?: (node: Node) => Vec3Node; getTextureLevel?: (node: Node) => Float & { isConstNode?: boolean } };
    const [direction, rough] = [context.getUV?.(this), context.getTextureLevel?.(this)];
    // Light that comes from everywhere at once was worked out without the land, and stays as it is.
    if (!direction || !rough || rough.isConstNode) return this.sky;
    const sky = this.sky as Vec3Node;
    return Fn(() => {
      const out = vec3(sky).toVar();
      If(rough.lessThan(ROUGH), () => {
        const seen = this.around(direction, rough).toVar();
        const share = smoothstep(ROUGH, ROUGH * 0.55, rough);
        out.assign(out.mul(seen.w.mul(share).oneMinus()).add(seen.rgb.mul(share)));
      });
      return out;
    })();
  }
}

/** Houses, trees and hills as paint, glass and puddles mirror them. */
export class MirroredLand {
  /** For `scene.environmentNode`. */
  readonly node: Vec3Node;
  private readonly ring: Ring;
  private readonly half: Uint16Array;
  private readonly table: DataTexture;
  private readonly center = uniform(new Vector3());
  private readonly across = uniform(new Vector2(1, 0));
  /** How far right of its middle the road lies under the car, and half its width. */
  private readonly lane = uniform(new Vector2(0, 5));
  private readonly road = uniform(new Color());
  private readonly verges = [uniform(new Color()), uniform(new Color())] as const;
  private readonly leaves = uniform(new Color());
  private readonly spot = { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never as { name: string } };

  constructor(
    private readonly land: Land,
    sky: Node,
    private readonly night: NightLights,
  ) {
    this.ring = new Ring(land);
    this.half = new Uint16Array(WIDE * ROWS * 4);
    this.table = new DataTexture(this.half, WIDE, ROWS, RGBAFormat, HalfFloatType);
    this.table.minFilter = this.table.magFilter = NearestFilter;
    this.node = new MirroredLandNode(sky, (direction, rough) => this.around(direction, rough)) as unknown as Vec3Node;
  }

  /** Looks around again. `position` is the car's on the map, and `origin` where the renderer's coordinates start. */
  update(position: Vec3, origin: { x: number; z: number }, light: Falling, sunny: number, wet: number): void {
    const { ring, half, land, spot } = this;
    const hit = land.nearestRoad(position.x, position.z, 14);
    ring.fill({ x: position.x, y: position.y, z: position.z }, light, sunny);
    const { data } = ring;
    for (let i = 0; i < data.length; i++) half[i] = DataUtils.toHalfFloat(limit(data[i]!, -60000, 60000));
    this.table.needsUpdate = true;
    this.center.value.set(position.x - origin.x, position.y, position.z - origin.z);

    const level = (light.direct[1] * Math.max(light.from.y, 0) * sunny + light.sky) / Math.PI;
    const paint = (out: Color, name: string, more = 1) => out.setRGB(...(GROUNDS[name] ?? GROUNDS.grass!)).multiplyScalar(level * more);
    // Rain darkens the ground.
    const dark = 1 - 0.45 * wet;
    if (hit) {
      const { heading, half: wide } = hit.point;
      this.across.value.set(Math.cos(heading), -Math.sin(heading));
      this.lane.value.set(hit.lateral, wide);
      const beside = (side: number) => {
        const at = hit.road.offsetAt(hit.s, side * (wide + 3));
        return land.at(at.x, at.z, at.y + 1, spot as never).surface.name;
      };
      paint(this.road.value, hit.road.kind === 'dirt' ? 'dirt' : hit.road.kind === 'runway' ? 'concrete' : 'asphalt', dark);
      paint(this.verges[0].value, beside(-1), dark);
      paint(this.verges[1].value, beside(1), dark);
    } else {
      const { name } = land.at(position.x, position.z, position.y + 1, spot as never).surface;
      for (const one of [this.road, ...this.verges]) paint(one.value, name, dark);
    }
    this.leaves.value.setRGB(0.032, 0.05, 0.018).multiplyScalar(level);
  }

  private read(row: number, column: Int): Vec4Node {
    return textureLoad(this.table, ivec2(column, row) as never) as unknown as Vec4Node;
  }

  /** What stands in a direction, seen from the surface being drawn: its color, and how much of the sky it covers. */
  private around(direction: Vec3Node, rough: Float): Vec4Node {
    const { center } = this;
    return Fn(() => {
      const d = vec3(direction).toVar();
      const q = positionWorld.sub(center).toVar() as unknown as Vec3Node;
      const level = max(d.xz.length(), 0.001).toVar();
      const dir = d.xz.div(level).toVar() as unknown as Vec2Node;
      const slope = d.y.div(level).toVar() as unknown as Float;
      const turned = (way: Vec2Node) => atan(way.y, way.x).div(2 * Math.PI).add(0.5).mul(WIDE).toVar() as unknown as Float;
      const column = (way: Vec2Node) => int(clamp(floor(turned(way)), 0, WIDE - 1)) as unknown as Int;
      /** Everything so far, with the sky it covers in the last place. */
      const out = vec4(0).toVar();
      const cover = (color: Vec3Node, share: Float) => void out.assign(mix(out, vec4(color, 1), share));

      // Hills are too far away for it to matter where one stands.
      const at = turned(dir).sub(0.5);
      const [left, right] = [int(floor(at)).add(WIDE).mod(WIDE), int(floor(at)).add(WIDE + 1).mod(WIDE)] as unknown as [Int, Int];
      const far = mix(this.read(ROW.far, left), this.read(ROW.far, right), fract(at)).toVar();
      const blur = rough.mul(0.5).add(0.004);
      cover(far.rgb as unknown as Vec3Node, smoothstep(far.w.add(blur), far.w.sub(blur), slope) as unknown as Float);

      const known = smoothstep(KNOWN.none, KNOWN.all, q.xz.length()).toVar();
      /** How far away whatever is nearest stands. */
      const nearest = float(1e5).toVar();
      If(known.greaterThan(0.01), () => {
        // From the car one sees this in that direction. Seen from here it may be something else: look where that would be.
        const first = this.read(ROW.near, column(dir)).toVar();
        const plane = this.read(ROW.plane, int(max(first.x, 0)) as unknown as Int);
        const toward = dot(plane.xy, dir);
        const guess = first.x.greaterThan(-0.5).and(toward.lessThan(-0.03)).select(clamp(plane.z.sub(dot(plane.xy, q.xz)).div(toward.min(-0.03)), 0.5, 90), 16);
        const near = this.read(ROW.near, column(q.xz.add(dir.mul(guess)) as unknown as Vec2Node)).toVar();

        If(near.y.greaterThan(0.5), () => {
          const away = max(near.y.sub(dot(q.xz, dir)), 1.5).toVar();
          const height = q.y.add(slope.mul(away));
          const edge = turned(dir).mul(0.42);
          const leafy = sin(edge.mul(3.1)).mul(1.1).add(sin(edge.mul(7.7).add(1.3)).mul(0.9)).add(sin(edge.mul(19)).mul(0.5));
          const soft = away.mul(blur).add(0.5);
          const top = near.z.add(leafy);
          // Darker below, where leaves stand in each other's shade.
          cover(this.leaves.mul(smoothstep(0, 1, height.div(max(near.z, 1))).mul(1.1).add(0.35)) as unknown as Vec3Node, smoothstep(top.add(soft), top.sub(soft), height).mul(known) as unknown as Float);
          nearest.assign(away);
        });
        If(near.x.greaterThan(-0.5), () => {
          const n = int(near.x) as unknown as Int;
          const side = this.read(ROW.plane, n).toVar();
          const into = dot(side.xy, dir).toVar();
          If(into.lessThan(-0.01), () => {
            const away = side.z.sub(dot(side.xy, q.xz)).div(into).toVar();
            const heights = this.read(ROW.heights, n).toVar();
            const [color, cloth] = [this.read(ROW.color, n).toVar(), this.read(ROW.cloth, n).toVar()];
            const along = dot(q.xz.add(dir.mul(away)), vec2(side.y.negate(), side.x).mul(heights.w)).add(side.w).toVar();
            const height = q.y.add(slope.mul(away)).toVar();
            const soft = away.mul(blur).add(0.015).toVar();
            const wide = color.w;
            const within = smoothstep(soft.negate(), soft, along).mul(smoothstep(wide.add(soft), wide.sub(soft), along)).mul(smoothstep(heights.x.add(ROOF).add(soft), heights.x.add(ROOF).sub(soft), height)).mul(step(0, away));
            cover(this.front(along as unknown as Float, height.sub(heights.y) as unknown as Float, soft as unknown as Float, color, cloth, heights, near.x as unknown as Float), within.mul(known) as unknown as Float);
            nearest.assign(mix(nearest, away, step(0.5, within)));
          });
        });
      });

      // Below the horizon there is the road, and what lies beside it.
      If(slope.lessThan(-0.004).and(q.y.greaterThan(0.06)), () => {
        const away = q.y.div(slope.negate()).toVar();
        const lateral = dot(q.xz.add(dir.mul(away)), this.across).add(this.lane.x).toVar();
        const soft = away.mul(blur).add(0.03);
        const beside = mix(this.verges[0], this.verges[1], step(0, lateral));
        const ground = mix(this.road, beside, smoothstep(this.lane.y.sub(soft), this.lane.y.add(soft), abs(lateral)));
        cover(ground as unknown as Vec3Node, step(away, nearest).mul(smoothstep(-0.004, -0.02, slope)) as unknown as Float);
      });
      return out;
    })() as unknown as Vec4Node;
  }

  /** The front of a house at a spot `along` it and `up` from its foot: paint, windows, a shop and its awning. */
  private front(along: Float, up: Float, soft: Float, color: Vec4Node, cloth: Vec4Node, heights: Vec4Node, which: Float): Vec3Node {
    const { night } = this;
    const wide = color.w;
    const light = max(cloth.w, 1e-5);
    const shows = heights.z;
    const isShop = step(abs(shows.sub(WALL.shop)), 0.5);
    const hasWindows = step(0.5, shows).mul(step(shows, WALL.side + 0.5));
    const bays = max(floor(wide.div(2.75).add(0.5)), 1);
    const bay = wide.div(bays);
    const number = floor(along.div(bay));
    const beside = abs(along.sub(number.add(0.5).mul(bay)));
    const upstairs = step(GROUND_FLOOR, up);
    const floors = floor(up.sub(GROUND_FLOOR).div(FLOOR)).add(1).mul(upstairs);
    const above = mix(up, fract(up.sub(GROUND_FLOOR).div(FLOOR)).mul(FLOOR), upstairs);
    const edge = max(soft, 0.02);
    const within = (x: Float, half: number | Float) => smoothstep(float(half as never).add(edge), float(half as never).sub(edge), abs(x)) as unknown as Float;
    const store = isShop.mul(upstairs.oneMinus());
    const chance = fract(sin(number.mul(12.99).add(floors.mul(78.2)).add(which.mul(37.7))).mul(437.58));
    // Blank walls at the sides of houses have only some.
    const there = mix(float(1), step(chance, 0.42), step(WALL.side - 0.5, shows));
    const window = within(beside as unknown as Float, 0.5).mul(within(above.sub(1.62) as unknown as Float, 0.86)).mul(hasWindows).mul(store.oneMinus()).mul(there);
    const pane = within(beside as unknown as Float, bay.mul(0.5).sub(0.2) as unknown as Float).mul(within(up.sub(1.52) as unknown as Float, 1.1)).mul(store);
    const inside = vec3(0.05, 0.052, 0.055).mul(light);
    const out = mix(color.rgb, inside, max(window, pane)).toVar();
    // Shutters, darker than the wall, left and right of each window.
    out.assign(mix(out, color.rgb.mul(0.42), within(beside.sub(0.86) as unknown as Float, 0.24).mul(within(above.sub(1.62) as unknown as Float, 0.92)).mul(hasWindows).mul(store.oneMinus()).mul(there)));
    const striped = mix(cloth.rgb, vec3(0.6).mul(light), smoothstep(0.5 - 0.06, 0.5 + 0.06, abs(fract(along.mul(0.91)).sub(0.5)).mul(2)));
    out.assign(mix(out, striped, within(up.sub(2.72) as unknown as Float, 0.43).mul(isShop)));
    out.assign(mix(out, vec3(0.34, 0.16, 0.085).mul(light), smoothstep(heights.x.sub(heights.y).sub(edge), heights.x.sub(heights.y).add(edge), up)));
    // After dark every shop is lit, and every other window. Street lamps light the lower part of the walls.
    const lit = window.mul(step(0.5, chance)).mul(0.75).add(pane.mul(1.05));
    const lamps = color.rgb.div(light).mul(vec3(1, 0.72, 0.42)).mul(smoothstep(8, 1, up)).mul(0.14);
    return out.add(vec3(1, 0.7, 0.38).mul(lit).add(lamps).mul(night.on)) as unknown as Vec3Node;
  }
}
