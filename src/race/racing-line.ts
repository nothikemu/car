import { clamp, smoothstep } from '../core/math';
import { STEP } from '../world/island/road';
import type { Ability } from './ability';
import type { Route } from './route';

const G = 9.80665;
/** Kept free between the car's side and the edge of the pavement, and half the width of a car, in meters. */
const EDGE = 0.45;
const HALF_CAR = 0.95;

/** On a soaked road fast bends may hide puddles: this much less speed there, from the first speed on and fully at the second, in m/s. */
const PUDDLES = { less: 0.07, from: 20, full: 42 };

/** How much of its weight a crest may take away. */
const LIGHTEST = 0.75;

/** The fastest way along a route: how far beside its middle to drive, and how fast at most. */
export class RacingLine {
  /** Meters right of the route's middle, for each point of the route. */
  readonly lateral: Float32Array;
  /** Left positive, in 1/m. */
  readonly curvature: Float32Array;
  /** The most a brave driver can carry at each point and still make every bend after it, in m/s. */
  readonly speed: Float32Array;
  /** The same for a car that has to keep to its lane, on the middle of the route. */
  readonly laneSpeed: Float32Array;
  /** What a perfect lap takes, in seconds, from a rolling start on a dry road. */
  readonly time: number;
  /** How wet the road is right now, 0 to 1. Whoever runs the race keeps it up to date. */
  wet = 0;
  /** Both speeds on a soaked road, worked out when it first rains. */
  private soaked: { speed: Float32Array; laneSpeed: Float32Array } | null = null;
  private readonly laneBends: Float32Array;

  /** `known` is the line of another car on the same route. The way is the same, only the speed is not. */
  constructor(
    readonly route: Route,
    readonly ability: Ability,
    known?: RacingLine,
  ) {
    this.lateral = known?.lateral ?? straighten(route);
    this.curvature = known?.curvature ?? bends(route, this.lateral);
    this.speed = this.limits(this.curvature);
    this.laneBends = known?.laneBends ?? bends(route, new Float32Array(route.count));
    this.laneSpeed = this.limits(this.laneBends);
    this.time = this.lap();
  }

  private index(k: number): number {
    const { count, closed } = this.route;
    return closed ? ((k % count) + count) % count : clamp(k, 0, count - 1);
  }

  /** A value between the route's points. */
  private read(values: Float32Array, s: number): number {
    const at = this.route.path.wrap(s) / STEP;
    const k = Math.floor(at);
    const [a, b] = [values[this.index(k)]!, values[this.index(k + 1)]!];
    return a + (b - a) * (at - k);
  }

  lateralAt(s: number): number {
    return this.read(this.lateral, s);
  }

  curvatureAt(s: number): number {
    return this.read(this.curvature, s);
  }

  speedAt(s: number): number {
    return this.now(s, 'speed');
  }

  /** A speed for the road as it is now. */
  private now(s: number, which: 'speed' | 'laneSpeed'): number {
    const dry = this.read(this[which], s);
    if (this.wet === 0) return dry;
    this.soaked ??= { speed: this.limits(this.curvature, 1), laneSpeed: this.limits(this.laneBends, 1) };
    return dry + (this.read(this.soaked[which], s) - dry) * this.wet;
  }

  /**
   * The speed to carry `aside` meters off the line. A lane has none of the line's wide sweep, so its corners are tighter,
   * and tighter still on the inside.
   */
  speedOff(s: number, lateral: number): number {
    const aside = Math.abs(lateral - this.lateralAt(s));
    const best = this.speedAt(s);
    if (aside < 0.4) return best;
    const bend = this.route.path.pointAt(s).curvature;
    const lane = this.now(s, 'laneSpeed') * Math.sqrt(clamp(1 + bend * lateral, 0.5, 1.4));
    return best + (Math.min(lane, best) - best) * smoothstep(0.4, 2.2, aside);
  }

  /** Share of a dry road's grip that this car finds at a point of the route. */
  gripOn(k: number, wet = this.wet): number {
    const grip = this.route.grip[k]!;
    const own = grip < 0.9 ? grip + (1 - grip) * 0.5 * this.ability.loose : grip;
    return own * this.holdOn(k, wet);
  }

  /** What the rain leaves of it. Gravel minds less. */
  holdOn(k: number, wet = this.wet): number {
    return 1 - wet * (1 - this.ability.wet) * (this.route.grip[k]! < 0.9 ? 0.6 : 1.06);
  }

  private limits(curvature: Float32Array, wet = 0): Float32Array {
    const { route, ability } = this;
    const { count, closed } = route;
    const { y } = route.path.record;
    const out = new Float32Array(count);
    for (let k = 0; k < count; k++) {
      const mu = ability.cornering * this.gripOn(k, wet);
      // How sharply the road goes over a crest (negative) or through a dip, over 24 meters.
      const [a, b, c] = [y[this.index(k - 3)]!, y[k]!, y[this.index(k + 3)]!];
      const bow = (a - 2 * b + c) / (3 * STEP) ** 2;
      const corner = Math.abs(curvature[k]!) - mu * (Math.min(bow, 0.004) + ability.downforce);
      let most = corner > 1e-6 ? Math.sqrt((mu * G) / corner) : ability.top;
      if (wet > 0 && most < ability.top) most *= 1 - wet * PUDDLES.less * smoothstep(PUDDLES.from, PUDDLES.full, most);
      if (bow < 0) most = Math.min(most, Math.sqrt((LIGHTEST * G) / -bow));
      out[k] = Math.min(most, ability.top);
    }
    // From the back: slow enough here to be slow enough there. A tire that corners has less left for braking.
    const rounds = closed ? 2 : 1;
    for (let k = rounds * count - 2; k >= 0; k--) {
      const [here, next] = [this.index(k), this.index(k + 1)];
      const v = out[next]!;
      const used = Math.min((v * v * Math.abs(curvature[here]!)) / (ability.cornering * this.gripOn(here, wet) * G), 1);
      const slope = (y[next]! - y[here]!) / STEP;
      const brake = G * (ability.braking * this.gripOn(here, wet) * Math.sqrt(1 - used * used) + slope) + ability.wind * v * v;
      out[here] = Math.min(out[here]!, Math.sqrt(v * v + 2 * Math.max(brake, 0.5) * STEP));
    }
    return out;
  }

  private lap(): number {
    const { speed, route, ability } = this;
    const { y } = route.path.record;
    let v = Math.min(speed[0]!, 30);
    let time = 0;
    for (let k = 1; k < route.count; k++) {
      const slope = (y[k]! - y[k - 1]!) / STEP;
      const pull = Math.min(ability.pull * this.gripOn(k, 0), ability.power / Math.max(v, 5)) - ability.wind * v * v - G * slope;
      const next = Math.min(Math.sqrt(Math.max(v * v + 2 * pull * STEP, 9)), speed[k]!);
      time += (2 * STEP) / (v + next);
      v = next;
    }
    return time;
  }
}

/** Finds the path with the least bending inside the pavement, from long sweeps down to the last few meters. */
function straighten({ path, left, right, count, closed }: Route): Float32Array {
  const { x, z } = path.record;
  const [nx, nz] = [new Float64Array(count), new Float64Array(count)];
  const [low, high] = [new Float64Array(count), new Float64Array(count)];
  for (let k = 0; k < count; k++) {
    const { heading } = path.pointAt(k * STEP);
    nx[k] = Math.cos(heading);
    nz[k] = -Math.sin(heading);
    low[k] = -(left[k]! - EDGE - HALF_CAR);
    high[k] = right[k]! - EDGE - HALF_CAR;
    if (low[k]! > high[k]!) low[k] = high[k] = (low[k]! + high[k]!) / 2;
  }
  const n = new Float64Array(count);
  const index = (k: number) => (closed ? ((k % count) + count) % count : clamp(k, 0, count - 1));
  for (let gap = 32; gap >= 1; gap /= 2) {
    const px = (k: number) => x[k]! + nx[k]! * n[k]!;
    const pz = (k: number) => z[k]! + nz[k]! * n[k]!;
    const rounds = gap > 1 ? 60 : 160;
    for (let round = 0; round < rounds; round++) {
      for (let k = 0; k < count; k += gap) {
        const [a, b, c, d] = [index(k - 2 * gap), index(k - gap), index(k + gap), index(k + 2 * gap)];
        // The spot that bends the least, given its four neighbors.
        const ex = (4 * (px(b) + px(c)) - px(a) - px(d)) / 6 - px(k);
        const ez = (4 * (pz(b) + pz(c)) - pz(a) - pz(d)) / 6 - pz(k);
        n[k] = clamp(n[k]! + (ex * nx[k]! + ez * nz[k]!) * 1.25, low[k]!, high[k]!);
      }
    }
    // The spots between get the middle of their neighbors as a start for the next, finer round.
    if (gap > 1) for (let k = gap / 2; k < count; k += gap) n[k] = clamp((n[index(k - gap / 2)]! + n[index(k + gap / 2)]!) / 2, low[k]!, high[k]!);
  }
  return Float32Array.from(n);
}

/** How sharply the path bends at each point. */
function bends({ path, count, closed }: Route, lateral: Float32Array): Float32Array {
  const spots = Array.from({ length: count }, (_, k) => path.offsetAt(k * STEP, lateral[k]!));
  const index = (k: number) => (closed ? ((k % count) + count) % count : clamp(k, 0, count - 1));
  let out = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const [a, b, c] = [spots[index(k - 1)]!, spots[k]!, spots[index(k + 1)]!];
    const [ux, uz, vx, vz] = [b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z];
    const area = ux * vz - uz * vx;
    const sides = Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(c.x - a.x, c.z - a.z);
    out[k] = sides > 1e-6 ? (-2 * area) / sides : 0;
  }
  for (let round = 0; round < 2; round++) out = out.map((v, k) => (out[index(k - 1)]! + 2 * v + out[index(k + 1)]!) / 4);
  return out;
}
