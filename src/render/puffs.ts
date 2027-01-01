import { Color, DynamicDrawUsage, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Node, type Texture } from 'three/webgpu';
import { attribute, cameraPosition, cameraWorldMatrix, clamp, cos, dot, exp, float, fract, length, max, mix, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, sqrt, step, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { NightLights } from './night';
import type { Puff } from './wheel-effects';
import { NEAR_LAYER } from './world-place';

type Vec3Node = Node<'vec3'>;

/** Puffs in the air at a time. When there are more, the oldest give way. */
const MOST = 2800;
/** Numbers per puff. */
const STRIDE = 16;

/**
 * Smoke, dust and spray. Each puff is written once, when it is born. From then on the graphics card works out by itself
 * where it is and what it looks like.
 */
export class Puffs {
  readonly mesh: Mesh;
  /** Light of the sky on them, and of the sun or moon where the player is. Shares of white. */
  readonly sky = uniform(new Color());
  readonly sun = uniform(new Color());
  readonly toSun = uniform(new Vector3(0, 1, 0));
  private readonly time = uniform(0);
  private readonly wind = uniform(new Vector3());
  private readonly data = new InstancedInterleavedBuffer(new Float32Array(MOST * STRIDE).fill(-1e4), STRIDE);
  private next = 0;
  /** Puffs written since the last picture. */
  private fresh = 0;

  constructor(
    private readonly night: NightLights,
    /** Three shapes of smoke, from models/smoke_texture.py. */
    private readonly shapes: Texture,
  ) {
    const card = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', card.getAttribute('position'));
    geometry.setAttribute('uv', card.getAttribute('uv'));
    geometry.setIndex(card.index);
    geometry.instanceCount = MOST;
    this.data.setUsage(DynamicDrawUsage);
    for (const [i, name] of ['born', 'going', 'shape', 'look'].entries()) geometry.setAttribute(name, new InterleavedBufferAttribute(this.data, 4, i * 4));
    this.mesh = new Mesh(geometry, this.createMaterial());
    this.mesh.name = 'puffs';
    this.mesh.frustumCulled = false;
    // Behind the glass of the car, and after everything solid.
    this.mesh.renderOrder = 2;
    this.mesh.layers.set(NEAR_LAYER);
  }

  private createMaterial(): MeshBasicNodeMaterial {
    const [born, going, shape, look] = (['born', 'going', 'shape', 'look'] as const).map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
    const age = this.time.sub(born.w);
    const t = age.div(max(going.w, 0.001));
    const alive = step(0, age).mul(step(t, 1));
    // Air slows it down until it only drifts with the wind, while something pulls it up or down.
    const drag = max(shape.z, 0.01);
    const way = exp(drag.mul(age).negate()).oneMinus().div(drag);
    const settled = age.sub(way);
    const size = shape.x.add(shape.y.mul(sqrt(clamp(t, 0, 1)))).mul(alive);
    const free = born.xyz.add(going.xyz.mul(way)).add(this.wind.mul(settled).mul(0.6)).add(vec3(0, shape.w.div(drag).mul(settled), 0));
    const center = vec3(free.x, max(free.y, born.y.add(size.mul(0.24))), free.z);

    const luck = fract(sin(born.w.mul(91.3).add(born.x.mul(7.7)).add(born.z.mul(3.1))).mul(43758.5453));
    const turn = luck.mul(6.283).add(luck.sub(0.5).mul(age).mul(1.3));
    const [c, s] = [cos(turn), sin(turn)];
    const corner = positionGeometry.xy;
    const turned = vec2(corner.x.mul(c).sub(corner.y.mul(s)), corner.x.mul(s).add(corner.y.mul(c)));
    const [right, up] = [cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz, cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz] as unknown as [Vec3Node, Vec3Node];

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.positionNode = center.add(right.mul(turned.x).mul(size)).add(up.mul(turned.y).mul(size));

    // One of three wisps of smoke, which wears away from its thin parts.
    const [at, spun] = [uv().mul(2).sub(1), varying(turned.mul(2))];
    const round = clamp(dot(at, at).oneMinus(), 0, 1);
    const [when, chance] = [varying(t), varying(luck)];
    const small = varying(step(shape.y, 0.001));
    const wisps = texture(this.shapes, uv());
    const pick = fract(chance.mul(17.3)).mul(3);
    const thick = pick.lessThan(1).select(wisps.r, pick.lessThan(2).select(wisps.g, wisps.b));
    const worn = when.mul(0.24);
    const puffy = smoothstep(worn, worn.add(0.72), thick).mul(1.7);
    const body = mix(puffy, smoothstep(0, 0.3, round), small);
    // Drops and smoke are thick from the start. Mist only shows once it has spread.
    const misty = varying(step(shape.w, 0).mul(step(-5, shape.w)));
    const fading = mix(smoothstep(0, mix(float(0.07), float(0.34), misty), when).mul(pow(when.oneMinus(), 1.35)), float(1), small);
    const seen = look.w.mul(smoothstep(0.5, 2.4, length(center.add(this.place()).sub(cameraPosition))).mul(0.96).add(small.mul(0.04)));
    // Where it meets the ground it must not end in a line.
    const lowest = varying(born.y.sub(0.05));
    const soft = smoothstep(0, varying(size.mul(0.3).add(0.02)), positionWorld.y.sub(lowest));
    material.opacityNode = clamp(body.mul(fading).mul(varying(seen)).mul(soft), 0, 1);

    const view = normalize(positionWorld.sub(cameraPosition)) as unknown as Vec3Node;
    const normal = normalize(varying(right).mul(spun.x).add(varying(up).mul(spun.y)).sub(view.mul(sqrt(round).add(0.15)))) as unknown as Vec3Node;
    const facing = smoothstep(-0.8, 1, dot(normal, this.toSun)).mul(0.75).add(0.25);
    // Thin smoke and spray blaze when the sun stands behind them.
    const through = pow(max(dot(view, this.toSun), 0), 7).mul(1.6).add(1);
    const color = varying(look.xyz) as unknown as Vec3Node;
    const light = this.sky.mul(normal.y.mul(0.3).add(0.78)).add(this.sun.mul(facing).mul(through));
    material.colorNode = color.mul(light).add(this.night.shine(color, { toCar: 0.55, normal }));
    material.fog = false;
    return material;
  }

  /** From the map to the renderer's own coordinates. Set each frame. */
  private readonly shift = uniform(new Vector3());
  private place(): Vec3Node {
    return this.shift as unknown as Vec3Node;
  }

  readonly add = ({ x, y, z, vx, vy, vz, life, size, grow, drag, lift, color, density }: Readonly<Puff>): void => {
    const array = this.data.array as Float32Array;
    array.set([x, y, z, this.time.value, vx, vy, vz, life, size, grow, drag, lift, color[0], color[1], color[2], density], this.next * STRIDE);
    this.next = (this.next + 1) % MOST;
    this.fresh++;
  };

  /** Moves them on by `dt` seconds. `wind` is in m/s, and comes from the west. */
  advance(dt: number, wind: number): void {
    this.time.value += dt;
    this.wind.value.set(wind * 0.5, 0, -wind * 0.15);
    // Numbers this large get too coarse for short lives. Whoever is in the air then is gone.
    if (this.time.value > 2000) {
      this.time.value = 0;
      this.clear();
    }
  }

  clear(): void {
    (this.data.array as Float32Array).fill(-1e4);
    this.data.clearUpdateRanges();
    this.data.needsUpdate = true;
    this.fresh = 0;
  }

  /** Call right before drawing. */
  flush(originX: number, originZ: number): void {
    this.shift.value.set(-originX, 0, -originZ);
    if (this.fresh === 0) return;
    const count = Math.min(this.fresh, MOST);
    const from = (this.next - count + MOST) % MOST;
    this.data.clearUpdateRanges();
    this.data.addUpdateRange(from * STRIDE, Math.min(count, MOST - from) * STRIDE);
    if (from + count > MOST) this.data.addUpdateRange(0, (from + count - MOST) * STRIDE);
    this.data.needsUpdate = true;
    this.fresh = 0;
  }
}
