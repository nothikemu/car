import { DynamicDrawUsage, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { abs, attribute, cos, float, floor, Fn, fract, mix, normalLocal, positionGeometry, select, sin, smoothstep, step, uniform, varying, vec3 } from 'three/tsl';
import type { Vec3 } from '../../core/math';
import type { NightLights } from '../../render/night';
import { KINDS, type Body, type Kind, type Level } from './people-model';
import type { Murmur } from '../../audio/gathering';
import { MOODS, type Person } from './site';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;

/** Up to these distances people have fingers' worth of detail, and are seen at all, in meters. */
const FINE = 24;
const SEEN = 430;
/** Numbers per person. */
const STRIDE = 12;
/** What people wear, as shares of light: tops, and what they have on their legs. */
const TOPS: readonly (readonly [number, number, number])[] = [
  [0.72, 0.72, 0.7], [0.03, 0.032, 0.036], [0.42, 0.045, 0.03], [0.05, 0.13, 0.32], [0.62, 0.38, 0.04], [0.05, 0.22, 0.16], [0.5, 0.5, 0.52], [0.4, 0.16, 0.24], [0.1, 0.35, 0.42], [0.22, 0.2, 0.17], [0.6, 0.22, 0.05], [0.16, 0.08, 0.28],
];
/** Steps of a hundredth of a meter that a person moves out of the way, see `dodge`. */
const SCARED = { near: 7, leap: 3.2, back: 0.35 };

/** Turns a point around a line along x or z through a pivot. */
const around = (p: Vec3Node, pivot: Vec3Node, angle: Float, axis: 'x' | 'z'): Vec3Node => {
  const q = p.sub(pivot);
  const [c, s] = [cos(angle), sin(angle)];
  const turned = axis === 'z' ? vec3(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c)), q.z) : vec3(q.x, q.y.mul(c).sub(q.z.mul(s)), q.y.mul(s).add(q.z.mul(c)));
  return turned.add(pivot) as unknown as Vec3Node;
};

interface One extends Person {
  kind: Kind;
  top: readonly [number, number, number];
  skin: number;
  hair: number;
  legs: number;
  phase: number;
  size: number;
  /** How far it jumped out of the way. */
  aside: { x: number; z: number };
}

/** People who stand about, dance, clap and film. All of one kind are drawn in one go, near ones in more detail. */
export class Crowd {
  readonly group = new Group();
  private readonly time = uniform(0);
  /** Beats of the music since it began. */
  readonly beat = uniform(0);
  private readonly people: One[] = [];
  private readonly meshes: { kind: Kind; level: Level; mesh: Mesh; geometry: InstancedBufferGeometry; data: InstancedInterleavedBuffer }[] = [];
  private looked: Vec3 | null = null;
  private wait = 0;

  /** `most` is how many there can be of each kind. */
  constructor(
    bodies: Record<Kind, Body>,
    night: NightLights,
    private readonly most = 420,
  ) {
    this.group.name = 'people';
    for (const kind of KINDS) {
      const material = this.createMaterial(bodies[kind], night);
      for (const level of ['fine', 'coarse'] as const) {
        const geometry = new InstancedBufferGeometry();
        for (const name of ['position', 'normal', 'what']) geometry.setAttribute(name, bodies[kind][level].getAttribute(name));
        geometry.setIndex(bodies[kind][level].index);
        const data = new InstancedInterleavedBuffer(new Float32Array(most * STRIDE), STRIDE).setUsage(DynamicDrawUsage) as InstancedInterleavedBuffer;
        for (const [i, name] of ['spot', 'dress', 'nature'].entries()) geometry.setAttribute(name, new InterleavedBufferAttribute(data, 4, i * 4));
        geometry.instanceCount = 0;
        const mesh = new Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.castShadow = level === 'fine';
        this.group.add(mesh);
        this.meshes.push({ kind, level, mesh, geometry, data });
      }
    }
  }

  add(people: readonly Person[], seed = 5): void {
    let state = seed;
    const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
    random();
    for (const person of people) {
      const roll = random();
      this.people.push({
        ...person,
        kind: roll < 0.4 ? 'a' : roll < 0.78 ? 'b' : 'c',
        top: TOPS[Math.floor(random() * TOPS.length)]!,
        skin: random(), hair: random(), legs: random(), phase: random(), size: 0.94 + random() * 0.12,
        aside: { x: 0, z: 0 },
      });
    }
    this.looked = null;
  }

  private createMaterial({ shoulder: [x, y, z] }: Body, night: NightLights): MeshStandardNodeMaterial {
    const spot = attribute<'vec4'>('spot', 'vec4') as unknown as Vec4Node;
    const dress = attribute<'vec4'>('dress', 'vec4') as unknown as Vec4Node;
    const nature = attribute<'vec4'>('nature', 'vec4') as unknown as Vec4Node;
    const what = attribute<'float'>('what', 'float');
    const limb = what.sub(floor(what.div(4)).mul(4));
    const part = varying(floor(what.div(4)));
    const mood = dress.w;
    const is = (value: number) => step(abs(mood.sub(value)), 0.5) as unknown as Float;
    const phase = fract(nature.w).mul(6.283);
    const size = floor(nature.w).div(1000);

    const material = new MeshStandardNodeMaterial({ roughness: 0.85 });
    material.positionNode = Fn(() => {
      const t = this.time;
      // Down on every beat. Nobody is quite on it.
      const beat = this.beat.mul(Math.PI).add(phase.mul(0.16));
      const arm = step(0.5, limb);
      const left = step(limb, 1.5);
      const side = select(left.greaterThan(0.5), float(-1), float(1));
      const pivot = vec3(side.mul(x), y, z) as unknown as Vec3Node;
      const wave = sin(t.mul(0.9).add(phase));
      // Outward and up, and forward and up, in radians.
      const outward = is(0).mul(wave.mul(0.03).add(0.05)).add(is(1).mul(sin(beat).mul(0.3).add(2.45))).add(is(2).mul(-0.28)).add(is(3).mul(0.1));
      const clapping = abs(sin(beat)).mul(0.34);
      const forward = is(2).mul(1.25).add(is(3).mul(left.oneMinus().mul(2.05).add(0.08))).add(is(1).mul(0.25));
      const turn = (p: Vec3Node): Vec3Node => around(around(p, pivot, outward.sub(is(2).mul(clapping)).mul(side) as unknown as Float, 'z'), pivot, forward as unknown as Float, 'x');
      const bare = positionGeometry as unknown as Vec3Node;
      const body = mix(bare, turn(bare), arm).toVar();
      const facing = mix(normalLocal, turn(pivot.add(normalLocal) as unknown as Vec3Node).sub(pivot), arm).toVar();
      // Dancers bounce in the knees, everybody else shifts their weight.
      const high = smoothstep(0, 1.5, bare.y);
      const lively = is(1).add(is(2).mul(0.5));
      body.y.addAssign(abs(sin(beat)).mul(0.07).mul(lively).mul(smoothstep(0, 0.5, bare.y)));
      body.x.addAssign(mix(wave.mul(0.018), sin(beat.mul(0.5)).mul(0.055), lively).mul(high));
      const scaled = body.mul(size);
      const [c, s] = [cos(spot.w), sin(spot.w)];
      normalLocal.assign(vec3(facing.x.mul(c).add(facing.z.mul(s)), facing.y, facing.z.mul(c).sub(facing.x.mul(s))));
      return vec3(scaled.x.mul(c).add(scaled.z.mul(s)), scaled.y, scaled.z.mul(c).sub(scaled.x.mul(s))).add(spot.xyz);
    })();

    const skin = mix(vec3(0.07, 0.035, 0.02), vec3(0.52, 0.31, 0.21), varying(nature.x));
    const hair = mix(vec3(0.008, 0.006, 0.005), vec3(0.32, 0.19, 0.07), varying(nature.y).pow(3));
    const legs = mix(vec3(0.02, 0.026, 0.04), vec3(0.2, 0.19, 0.17), smoothstep(0.35, 1, varying(nature.z)));
    const on = (value: number) => step(abs(part.sub(value)), 0.5);
    const color = skin.mul(on(0)).add(varying(dress.xyz).mul(on(1))).add(legs.mul(on(2))).add(vec3(0.3).mul(on(3))).add(hair.mul(on(4))).toVar() as unknown as Vec3Node;
    material.colorNode = color;
    // Light from the stage and from the strings of lamps around them.
    material.emissiveNode = night.shine(color, { toCar: 0.3 }).add(color.mul(vec3(0.5, 0.36, 0.26)).mul(night.on).mul(0.35));
    return material;
  }

  /** Somebody in the way of a car leaps aside. Nobody here ever gets hurt. */
  private dodge(dt: number, cars: readonly { position: Vec3; velocity: Vec3 }[]): boolean {
    let moved = false;
    for (const one of this.people) {
      const { aside } = one;
      let [wx, wz] = [0, 0];
      for (const { position: p, velocity: v } of cars) {
        const [dx, dz] = [one.x - p.x, one.z - p.z];
        const pace = Math.hypot(v.x, v.z);
        if (Math.abs(dx) + Math.abs(dz) > 60 || pace < 1.5) continue;
        const ahead = (dx * v.x + dz * v.z) / pace;
        const beside = (-dx * v.z + dz * v.x) / pace;
        // A second and a bit before it gets there.
        if (ahead < -3 || ahead > SCARED.near + pace * 1.1 || Math.abs(beside) > SCARED.leap) continue;
        const way = Math.sign(beside) || 1;
        const need = SCARED.leap - Math.abs(beside);
        [wx, wz] = [wx - (v.z / pace) * way * need, wz + (v.x / pace) * way * need];
      }
      if (wx === 0 && wz === 0 && aside.x === 0 && aside.z === 0) continue;
      const quick = 1 - Math.exp(-(wx || wz ? 7 : SCARED.back) * dt);
      aside.x += (wx - aside.x) * quick;
      aside.z += (wz - aside.z) * quick;
      if (Math.hypot(aside.x, aside.z) < 0.01 && !wx && !wz) aside.x = aside.z = 0;
      moved = true;
    }
    return moved;
  }

  /** How loud all these people are together from somewhere, and where most of it comes from. */
  murmur({ x, z }: { x: number; z: number }): Murmur {
    const out = { loud: 0, x: 0, z: 0 };
    for (const one of this.people) {
      const power = 1 / ((one.x - x) ** 2 + (one.z - z) ** 2 + 9);
      out.loud += power;
      out.x += one.x * power;
      out.z += one.z * power;
    }
    if (out.loud > 0) Object.assign(out, { x: out.x / out.loud, z: out.z / out.loud, loud: 0.7 * Math.sqrt(out.loud) });
    return out;
  }

  update(dt: number, eye: Vec3, cars: readonly { position: Vec3; velocity: Vec3 }[]): void {
    this.time.value = (this.time.value + dt) % 3600;
    const moved = this.dodge(dt, cars);
    const { looked } = this;
    if (!moved && looked && Math.hypot(eye.x - looked.x, eye.y - looked.y, eye.z - looked.z) < 3 && (this.wait -= dt) > 0) return;
    this.wait = 1;
    this.looked = { ...eye };
    for (const one of this.meshes) one.geometry.instanceCount = 0;
    for (const { x, y, z, heading, mood, kind, top, skin, hair, legs, phase, size, aside } of this.people) {
      const away = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
      if (away > SEEN) continue;
      const level = away < FINE ? 'fine' : 'coarse';
      const { geometry, data } = this.meshes.find((m) => m.kind === kind && m.level === level)!;
      if (geometry.instanceCount >= this.most) continue;
      (data.array as Float32Array).set([x + aside.x, y, z + aside.z, heading, ...top, MOODS[mood], skin, hair, legs, Math.round(size * 1000) + phase * 0.999], geometry.instanceCount++ * STRIDE);
    }
    for (const { mesh, geometry, data } of this.meshes) {
      mesh.visible = geometry.instanceCount > 0;
      data.needsUpdate = mesh.visible;
    }
  }
}
