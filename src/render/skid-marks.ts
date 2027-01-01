import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { attribute, clamp, float, fract, fwidth, max, mix, sin, smoothstep, uniform, varying, vec2, vec3 } from 'three/tsl';
import { smoothstep as ease } from '../core/math';
import type { Chassis } from '../sim/chassis';

/** Pieces of marks on the ground at a time. The oldest give way. */
const MOST = 7000;
/** A mark is drawn in pieces about this long, in meters. */
const PIECE = 0.3;
/** Height above the road, in meters. */
const LIFT = 0.006;
/** Seconds a mark stays, in the dry and on a soaked road. */
const STAYS = { dry: 150, wet: 14 };
/** Half the width of a tire in meters, in front and behind. */
const HALF = [0.115, 0.14] as const;

interface Trace {
  on: boolean;
  /** The two edges of the mark where it has got to, and the strength there. */
  edge: [number, number, number, number, number, number];
  strength: number;
  along: number;
  x: number;
  z: number;
}

/** Black rubber on the road and torn up ground beside it, wherever tires slid. */
export class SkidMarks {
  readonly mesh: Mesh;
  private readonly place = new Float32Array(MOST * 4 * 3);
  /** Strength, seconds since the start, meters along the mark, and -1 or 1 for its edges. Dug ground has a negative strength. */
  private readonly look = new Float32Array(MOST * 4 * 4);
  private readonly time = uniform(0);
  private readonly stays = uniform(STAYS.dry);
  private readonly traces = new WeakMap<Chassis, Trace[]>();
  private next = 0;
  private fresh = 0;
  private readonly attributes: BufferAttribute[];

  constructor() {
    const geometry = new BufferGeometry();
    const index = new Uint32Array(MOST * 6);
    for (let i = 0; i < MOST; i++) index.set([0, 1, 2, 1, 3, 2].map((k) => i * 4 + k), i * 6);
    this.attributes = [new BufferAttribute(this.place, 3).setUsage(DynamicDrawUsage), new BufferAttribute(this.look, 4).setUsage(DynamicDrawUsage)];
    geometry.setAttribute('position', this.attributes[0]!);
    geometry.setAttribute('look', this.attributes[1]!);
    geometry.setIndex(new BufferAttribute(index, 1));
    this.mesh = new Mesh(geometry, this.createMaterial());
    this.mesh.name = 'skid marks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  private createMaterial(): MeshBasicNodeMaterial {
    const look = varying(attribute<'vec4'>('look', 'vec4')) as unknown as Node<'vec4'>;
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const age = this.time.sub(look.y);
    const dug = smoothstep(0, -0.02, look.x);
    const strength = look.x.abs();
    // The grooves of the tread, and rubber that only sticks to the tops of the stones.
    const grooves = smoothstep(0.06, 0.2, fract(look.w.mul(2).add(0.5)).sub(0.5).abs()).mul(0.34).add(0.66);
    // Grains of a few millimeters. From afar they melt into an even gray.
    const at = vec2(look.z.mul(210), look.w.mul(26));
    const dust = fract(sin(at.x.floor().mul(127.1).add(at.y.floor().mul(311.7))).mul(43758.5453));
    const near = smoothstep(1.2, 0.35, max(fwidth(at.x), fwidth(at.y)));
    // The rubber comes off unevenly along the way.
    const uneven = sin(look.z.mul(1.9)).mul(sin(look.z.mul(4.3).add(1))).mul(0.14).add(0.9);
    const grain = mix(float(0.84), dust.mul(0.62).add(0.53), near).mul(uneven);
    const edge = smoothstep(1, 0.82, look.w.abs());
    const fading = smoothstep(this.stays, this.stays.mul(0.5), age);
    material.colorNode = mix(vec3(0), vec3(0.018, 0.012, 0.007), dug);
    material.opacityNode = clamp(strength.mul(mix(grooves, float(1), dug)).mul(grain).mul(edge).mul(fading).mul(mix(float(0.78), float(0.62), dug)), 0, 0.86).mul(max(age.sign(), 0));
    material.fog = false;
    return material;
  }

  /** Draws on where tires slide. Call each frame. */
  update(dt: number, cars: readonly Chassis[], wet: number): void {
    this.time.value += dt;
    this.stays.value = STAYS.dry + (STAYS.wet - STAYS.dry) * wet;
    for (const car of cars) {
      let traces = this.traces.get(car);
      if (!traces) this.traces.set(car, (traces = car.wheels.map(() => ({ on: false, edge: [0, 0, 0, 0, 0, 0], strength: 0, along: 0, x: 0, z: 0 }))));
      car.wheels.forEach((wheel, i) => this.draw(car, wheel, traces[i]!, HALF[i > 1 ? 1 : 0], wet));
    }
  }

  private draw({ body, slope }: Chassis, wheel: Chassis['wheels'][number], trace: Trace, half: number, wet: number): void {
    const { right, up, back, position: o, velocity: v } = body;
    const { tire, surface, radius } = wheel;
    const pace = Math.max(Math.hypot(v.x, v.z), Math.abs(wheel.speed * radius));
    const slip = pace * Math.hypot(tire.along, tire.across);
    const soft = surface.loose > 0 && surface.name !== 'water';
    const slides = ease(soft ? 0.5 : 0.98, soft ? 1.3 : 1.75, tire.strain) * Math.min(slip / 2.5, 1);
    // Soft ground keeps the track of every wheel.
    let strength = wheel.load > 300 ? (soft ? -(0.16 + 0.5 * slides) * Math.min(pace / 2, 1) : slides * (1 - 0.75 * wet) * Math.min(wheel.load / 3800, 1.2)) : 0;
    if (surface.name === 'rock' || surface.name === 'water') strength = 0;
    if (Math.abs(strength) < 0.05) {
      trace.on = false;
      return;
    }
    const low = wheel.y + wheel.travel - radius;
    const [x, y, z] = [
      o.x + right.x * wheel.x + up.x * low + back.x * wheel.z + slope.x * LIFT,
      o.y + right.y * wheel.x + up.y * low + back.y * wheel.z + slope.y * LIFT,
      o.z + right.z * wheel.x + up.z * low + back.z * wheel.z + slope.z * LIFT,
    ];
    const moved = Math.hypot(x - trace.x, z - trace.z);
    if (trace.on && moved < PIECE) return;
    // Across the way it slid, flat on the ground. A wheel that spins on the spot goes by the car's own side.
    let [ax, az] = trace.on && moved < 6 ? [-(z - trace.z) / moved, (x - trace.x) / moved] : [right.x, right.z];
    if (ax * right.x + az * right.z < 0) [ax, az] = [-ax, -az];
    // A tire that goes sideways leaves a mark as wide as it is long on the ground.
    const sideways = Math.abs(ax * back.x + az * back.z);
    const wide = half * (1 - sideways) + 0.09 * sideways;
    const rise = -(ax * slope.x + az * slope.z) / Math.max(slope.y, 0.3);
    const edge: Trace['edge'] = [x - ax * wide, y - rise * wide, z - az * wide, x + ax * wide, y + rise * wide, z + az * wide];
    if (trace.on && moved < 6) this.add(trace, edge, strength, trace.along + moved);
    Object.assign(trace, { on: true, edge, strength, along: (trace.along + Math.min(moved, 6)) % 1000, x, z });
  }

  private add({ edge: a, strength, along }: Trace, b: Trace['edge'], now: number, to: number): void {
    const i = this.next * 4;
    this.place.set([...a, ...b], i * 3);
    const t = this.time.value;
    this.look.set([strength, t, along, -1, strength, t, along, 1, now, t, to, -1, now, t, to, 1], i * 4);
    this.next = (this.next + 1) % MOST;
    this.fresh++;
  }

  clear(): void {
    this.look.fill(0);
    for (const attribute of this.attributes) {
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    }
    this.fresh = 0;
  }

  /** Call right before drawing. */
  flush(): void {
    if (this.fresh === 0) return;
    const count = Math.min(this.fresh, MOST);
    const from = (this.next - count + MOST) % MOST;
    for (const attribute of this.attributes) {
      const step = attribute.itemSize * 4;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(from * step, Math.min(count, MOST - from) * step);
      if (from + count > MOST) attribute.addUpdateRange(0, (from + count - MOST) * step);
      attribute.needsUpdate = true;
    }
    this.fresh = 0;
  }
}
