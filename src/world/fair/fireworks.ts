import { AdditiveBlending, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Node } from 'three/webgpu';
import { attribute, cameraPosition, cross, exp, float, fract, max, normalize, positionGeometry, sin, smoothstep, step, uv, varying, vec3 } from 'three/tsl';
import { send } from '../../render/send';
import { uniform } from '../../render/uniforms';
import type { Triple } from './kit';

type Vec3Node = Node<'vec3'>;
type Vec4Node = Node<'vec4'>;

const MOST = 2600;
const STRIDE = 12;
/** Stars in one shell, how fast they fly apart in m/s, and how long they burn in seconds. */
const SHELL = { stars: 190, speed: 36, lasts: 2.6 };
/** Seconds of its flight that a star's tail shows. */
const TAIL = 0.24;
const COLORS: readonly Triple[] = [[1, 0.32, 0.12], [0.2, 0.85, 1], [1, 0.72, 0.22], [0.85, 0.25, 1], [0.35, 1, 0.4], [1, 0.9, 0.75]];
/** Seconds between two shells. */
const EVERY = [1.6, 5.5] as const;

/** Fireworks over the festival on clear nights. */
export class Fireworks {
  readonly mesh: Mesh;
  private readonly time = uniform(0);
  private readonly data = new InstancedInterleavedBuffer(new Float32Array(MOST * STRIDE).fill(-1e4), STRIDE);
  private next = 0;
  private wait = 2;
  /** From the map to the renderer's own coordinates. */
  private readonly shift = uniform(new Vector3());
  /** Shells that are still on their way up. */
  private readonly rising: { at: number; x: number; y: number; z: number; color: Triple }[] = [];

  constructor() {
    const card = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', card.getAttribute('position'));
    geometry.setAttribute('uv', card.getAttribute('uv'));
    geometry.setIndex(card.index);
    geometry.instanceCount = MOST;
    for (const [i, name] of ['born', 'going', 'look'].entries()) geometry.setAttribute(name, new InterleavedBufferAttribute(this.data, 4, i * 4));
    this.mesh = new Mesh(geometry, this.createMaterial());
    this.mesh.name = 'fireworks';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
  }

  private createMaterial(): MeshBasicNodeMaterial {
    const [born, going, look] = (['born', 'going', 'look'] as const).map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Vec4Node, Vec4Node, Vec4Node];
    const age = this.time.sub(born.w);
    const t = age.div(max(going.w, 0.001));
    const alive = step(0, age).mul(step(t, 1));
    // Air stops them quickly, and then they sink.
    const drag = 1.35;
    const way = exp(age.mul(-drag)).oneMinus().div(drag);
    const at = born.xyz.add(going.xyz.mul(way)).sub(vec3(0, age.sub(way).mul(5.2), 0));
    // Each star draws its last moments behind it as a tail.
    const pace = going.xyz.mul(exp(age.mul(-drag))).sub(vec3(0, exp(age.mul(-drag)).oneMinus().mul(5.2), 0));
    const tail = pace.mul(TAIL).mul(smoothstep(0, 0.12, age)).add(vec3(0, 0.02, 0));
    const toEye = cameraPosition.sub(at.add(this.shift)) as unknown as Vec3Node;
    const size = look.w.mul(alive);
    const across = normalize(cross(tail, toEye)).mul(positionGeometry.x).mul(size);
    const ends = normalize(tail).mul(size.mul(0.5));
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    material.positionNode = at.add(across).add(tail.add(ends).mul(positionGeometry.y.sub(0.5)).add(ends.mul(0.5)).mul(alive));
    const [when, chance] = [varying(t), varying(fract(sin(going.x.mul(12.9).add(going.y.mul(78.2)).add(going.z.mul(37.7))).mul(43758.5)))];
    const thin = smoothstep(0.5, 0.05, uv().x.sub(0.5).abs());
    const glow = thin.pow(1.6).mul(smoothstep(0, 0.9, uv().y).pow(1.8)).mul(smoothstep(1, 0.94, uv().y));
    // They crackle before they go out.
    const crackle = smoothstep(0.55, 0.8, when).mul(step(0.5, fract(chance.mul(7).add(this.time.mul(9)))));
    const light = smoothstep(1, 0.35, when).mul(crackle.oneMinus()).add(smoothstep(0.06, 0, when).mul(3));
    material.colorNode = (varying(look.xyz) as unknown as Vec3Node).mul(light).mul(glow).mul(float(15));
    material.fog = false;
    return material;
  }

  private star(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, color: Triple, size: number): void {
    (this.data.array as Float32Array).set([x, y, z, this.time.value, vx, vy, vz, life, ...color, size], this.next * STRIDE);
    send(this.data, this.next * STRIDE, STRIDE);
    this.next = (this.next + 1) % MOST;
  }

  /** Where shells have burst that nobody has heard yet. */
  readonly heard: { x: number; y: number; z: number }[] = [];

  private burst(x: number, y: number, z: number, color: Triple): void {
    this.heard.push({ x, y, z });
    const second = COLORS[Math.floor(Math.random() * COLORS.length)]!;
    const ring = Math.random() < 0.3;
    for (let i = 0; i < SHELL.stars; i++) {
      // Evenly over a ball, or a flat ring.
      const up = ring ? (Math.random() - 0.5) * 0.12 : 1 - (2 * (i + 0.5)) / SHELL.stars;
      const angle = i * 2.39996;
      const flat = Math.sqrt(1 - up * up);
      const speed = SHELL.speed * (0.86 + Math.random() * 0.2);
      this.star(x, y, z, Math.cos(angle) * flat * speed, up * speed, Math.sin(angle) * flat * speed, SHELL.lasts * (0.75 + Math.random() * 0.4), i % 3 ? color : second, 0.62);
    }
  }

  /** `on` lets new shells go up, from around a place on the map. `origin` is the renderer's. */
  update(dt: number, on: boolean, from: { x: number; y: number; z: number }, origin: { x: number; z: number }): void {
    this.shift.value.set(-origin.x, 0, -origin.z);
    this.time.value += dt;
    const t = this.time.value;
    if (t > 2000) {
      this.time.value = 0;
      (this.data.array as Float32Array).fill(-1e4);
      this.rising.length = 0;
    }
    if (on && (this.wait -= dt) < 0) {
      this.wait = EVERY[0] + (EVERY[1] - EVERY[0]) * Math.random();
      const [x, z] = [from.x + (Math.random() - 0.5) * 90, from.z + (Math.random() - 0.5) * 90];
      const high = 95 + Math.random() * 60;
      this.rising.push({ at: t + 1.5, x, y: from.y + high, z, color: COLORS[Math.floor(Math.random() * COLORS.length)]! });
      this.star(x, from.y, z, 0, (high + 5.2 * 0.85) * 1.55, 0, 1.5, [1, 0.6, 0.3], 0.6);
    }
    for (const shell of this.rising.filter(({ at }) => at <= t)) {
      this.burst(shell.x, shell.y, shell.z, shell.color);
      this.rising.splice(this.rising.indexOf(shell), 1);
      this.mesh.userData.last = t;
    }
    this.mesh.visible = on || t - ((this.mesh.userData.last as number | undefined) ?? -99) < 4 || this.rising.length > 0;
  }
}
