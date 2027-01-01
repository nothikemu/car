import { AdditiveBlending, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Node } from 'three/webgpu';
import { attribute, cameraPosition, clamp, cross, exp, float, fract, length, max, mix, normalize, positionGeometry, select, smoothstep, step, sin, uniform, uv, varying, vec3 } from 'three/tsl';
import { NEAR_LAYER } from './world-place';

type Vec3Node = Node<'vec3'>;

const MOST = 900;
const STRIDE = 16;
/** Seconds of its flight that a spark is smeared over, as in a photo. */
const SHUTTER = 1 / 55;

/** One glowing thing at the moment it is born. */
export interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  /** Height of the ground below, where it bounces. */
  floor: number;
  /** In meters. */
  width: number;
  color: readonly [number, number, number];
  /** Length and direction of a flame, which hangs on to its pipe. Sparks have none and are smeared along their flight. */
  flame?: readonly [number, number, number];
}

/** Sparks and flames. As with the puffs, the graphics card works out by itself where they fly. */
export class Sparks {
  readonly mesh: Mesh;
  private readonly time = uniform(0);
  private readonly shift = uniform(new Vector3());
  private readonly data = new InstancedInterleavedBuffer(new Float32Array(MOST * STRIDE).fill(-1e4), STRIDE);
  private next = 0;
  private fresh = false;

  constructor() {
    const card = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', card.getAttribute('position'));
    geometry.setAttribute('uv', card.getAttribute('uv'));
    geometry.setIndex(card.index);
    geometry.instanceCount = MOST;
    this.data.setUsage(DynamicDrawUsage);
    for (const [i, name] of ['born', 'going', 'axis', 'look'].entries()) geometry.setAttribute(name, new InterleavedBufferAttribute(this.data, 4, i * 4));
    this.mesh = new Mesh(geometry, this.createMaterial());
    this.mesh.name = 'sparks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.layers.set(NEAR_LAYER);
  }

  private createMaterial(): MeshBasicNodeMaterial {
    const [born, going, axis, look] = (['born', 'going', 'axis', 'look'] as const).map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
    const age = this.time.sub(born.w);
    const t = age.div(max(going.w, 0.001));
    const alive = step(0, age).mul(step(t, 1));
    const isFlame = step(look.w, 0);
    const drag = mix(float(1.1), float(0.02), isFlame);
    const way = exp(drag.mul(age).negate()).oneMinus().div(drag);
    const fall = float(-9.8).mul(isFlame.oneMinus());
    const free = born.xyz.add(going.xyz.mul(way)).add(vec3(0, fall.mul(age).mul(age).mul(0.5), 0));
    // They bounce once, and lose most of their height.
    const floor = axis.x;
    const under = max(floor.sub(free.y), 0).mul(isFlame.oneMinus());
    const at = vec3(free.x, free.y.add(under.mul(1.32)), free.z);
    const speed = going.xyz.mul(exp(drag.mul(age).negate())).add(vec3(0, fall.mul(age).mul(select(under.greaterThan(0), float(-0.32), float(1))), 0));
    const smear = select(isFlame.greaterThan(0.5), axis.xyz, speed.mul(SHUTTER)) as unknown as Vec3Node;
    const toEye = cameraPosition.sub(at.add(this.shift));
    const width = max(axis.w, length(toEye).mul(0.0011).mul(isFlame.oneMinus())).mul(alive);
    const across = normalize(cross(smear, toEye)).mul(positionGeometry.x).mul(width);
    const along = smear.mul(positionGeometry.y.add(mix(float(-0.5), float(0.5), isFlame))).mul(alive);

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    material.positionNode = at.add(across).add(along);
    const [when, flame, seed] = [varying(t), varying(isFlame), varying(fract(sin(born.w.mul(57.3).add(born.x)).mul(4375.85)))];
    const [x, y] = [uv().x.sub(0.5).abs().mul(2), uv().y];
    const streak = smoothstep(1, 0.1, x).mul(smoothstep(0, 0.3, y)).mul(smoothstep(1, 0.75, y));
    // A flame is blue at the pipe and yellow at its ragged tip.
    const edge = mix(float(0.55), float(1), smoothstep(0, 0.25, y)).mul(smoothstep(1, 0.35, y)).mul(sin(y.mul(21).add(seed.mul(40))).mul(0.16).add(0.92));
    const tongue = smoothstep(edge, edge.mul(0.2), x).mul(smoothstep(0, 0.06, y)).mul(smoothstep(0.96, 0.55, y));
    const color = varying(look.xyz) as unknown as Vec3Node;
    // Sparks cool down from white over orange to red.
    const cooling = mix(vec3(1.3, 1.15, 0.9), vec3(1, 0.3, 0.06), smoothstep(0.05, 0.9, when)).mul(smoothstep(1, 0.55, when));
    const burning = mix(vec3(0.22, 0.4, 1.5), vec3(1.3, 0.72, 0.28), smoothstep(0.05, 0.4, y)).mul(smoothstep(1, 0.4, when));
    material.colorNode = color.mul(mix(cooling, burning, flame)).mul(clamp(mix(streak, tongue, flame), 0, 1));
    material.fog = false;
    return material;
  }

  readonly add = ({ x, y, z, vx, vy, vz, life, floor, width, color, flame }: Readonly<Spark>): void => {
    const [ax, ay, az] = flame ?? [floor, 0, 0];
    (this.data.array as Float32Array).set([x, y, z, this.time.value, vx, vy, vz, life, ax, ay, az, width, color[0], color[1], color[2], flame ? 0 : 1], this.next * STRIDE);
    this.next = (this.next + 1) % MOST;
    this.fresh = true;
  };

  advance(dt: number): void {
    this.time.value += dt;
    if (this.time.value < 2000) return;
    this.time.value = 0;
    (this.data.array as Float32Array).fill(-1e4);
    this.fresh = true;
  }

  /** Call right before drawing. */
  flush(originX: number, originZ: number): void {
    this.shift.value.set(-originX, 0, -originZ);
    this.data.needsUpdate = this.fresh;
    this.fresh = false;
  }
}
