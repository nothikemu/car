import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Node } from 'three/webgpu';
import { attribute, cameraPosition, clamp, cross, float, length, max, mix, mod, normalize, positionGeometry, positionWorld, smoothstep, step, uv, varying, vec3, vec4 } from 'three/tsl';
import { send } from './send';
import { uniform } from './uniforms';
import type { Vec3 } from '../core/math';
import { createGroundPoint } from '../sim/ground';
import type { Land } from '../world/island/land';
import type { NightLights } from './night';
import { outsideLight } from './materials/through-glass';
import type { WorldOrigin } from './world-origin';
import { NEAR_LAYER } from './world-place';

type Float = Node<'float'>;
type Vec3Node = Node<'vec3'>;

/** Two curtains of rain around the camera: how many drops, in a box of what size in meters, how wide they look, and how much they hide. */
const CURTAINS = [
  { drops: 5200, box: [17, 11, 17], wide: 0.0022, solid: 0.3 },
  { drops: 3600, box: [62, 30, 62], wide: 0.0055, solid: 0.15 },
] as const;
/** Speed of a big drop in m/s, and the seconds a picture is exposed for, which turns drops into streaks. */
const FALL = 9.3;
const SHUTTER = 1 / 42;
/** Splashes on the ground at a time, how long one lasts in seconds, and how far away they still show in meters. */
const SPLASHES = 900;
const SPLASH_LASTS = 0.16;
const SPLASH_REACH = 15;

/** Rain in the air and where it lands. Follows the camera, and stays out of the cabin. */
export class RainView {
  readonly group = new Group();
  private readonly time = uniform(0);
  private readonly rain = uniform(0);
  /** The camera on the map, its speed, and the wind, all in meters and m/s. */
  private readonly eye = uniform(new Vector3());
  private readonly pace = uniform(new Vector3());
  private readonly wind = uniform(new Vector3());
  /** Turns the renderer's coordinates into the cabin's, where no rain falls. Zero when the camera is outside. */
  private readonly toCabin = uniform(new Matrix4());
  private readonly sheltered = uniform(0);
  private readonly splashes: InstancedBufferAttribute;
  private readonly splashMesh: Mesh;
  private next = 0;
  private owed = 0;
  private last: Vec3 | null = null;
  private readonly spot = createGroundPoint();

  constructor(
    private readonly land: Land,
    private readonly night: NightLights,
  ) {
    this.group.name = 'rain';
    for (const curtain of CURTAINS) this.group.add(this.curtain(curtain));
    this.splashes = new InstancedBufferAttribute(new Float32Array(SPLASHES * 4).fill(-1e3), 4);
    this.splashMesh = this.splash();
    this.group.add(this.splashMesh);
    this.group.visible = false;
  }

  /** What a drop shows: the light of the sky around it, and whatever lamps shine on it. */
  private lit(): Vec3Node {
    return (outsideLight as unknown as Vec3Node).mul(1.25).add(this.night.shine(vec3(0.85) as unknown as Vec3Node, { toCar: 0.9, normal: normalize(cameraPosition.sub(positionWorld)) as unknown as Vec3Node })) as unknown as Vec3Node;
  }

  /** No rain falls inside the car: 1 outside of it. */
  private open(at: Vec3Node): Float {
    const p = this.toCabin.mul(vec4(at, 1)).xyz;
    const inside = step(p.x.abs(), 0.86).mul(step(0.1, p.y)).mul(step(p.y, 1.36)).mul(step(-1.02, p.z)).mul(step(p.z, 1.9));
    return inside.mul(this.sheltered).oneMinus() as unknown as Float;
  }

  private curtain({ drops, box, wide, solid }: (typeof CURTAINS)[number]): Mesh {
    const geometry = quads(drops);
    const seeds = new Float32Array(drops * 4);
    for (let i = 0; i < drops; i++) seeds.set([halton(i, 2), halton(i, 3), halton(i, 5), halton(i, 7)], i * 4);
    geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));

    const seed = attribute<'vec4'>('seed', 'vec4');
    const size = vec3(...box);
    const fall = vec3(this.wind.x, seed.w.mul(0.35).add(0.82).mul(-FALL), this.wind.z);
    // Each drop has its place on the map, and comes back at the other side of the box when the camera leaves it behind.
    const place = mod(seed.xyz.mul(size).add(fall.mul(this.time)).sub(this.eye).add(size.mul(0.5)), size).sub(size.mul(0.5));
    const smear = fall.sub(this.pace).mul(SHUTTER);
    const head = cameraPosition.add(place);
    const along = head.sub(smear.mul(positionGeometry.y.add(0.5)));
    const away = max(length(place), 0.3);
    const across = normalize(cross(smear, place)).mul(positionGeometry.x).mul(max(float(wide), away.mul(0.00085)).mul(2));

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.positionNode = along.add(across);
    material.color.setScalar(1);
    material.colorNode = this.lit();
    // A streak twice as long is half as bright.
    const spread = clamp(float(0.24).div(max(length(smear), 0.08)), 0.16, 1);
    const edge = smoothstep(0.5, 0.42, max(place.x.abs().div(box[0]), place.z.abs().div(box[2])));
    const near = smoothstep(0.35, 1.1, away);
    const some = step(seed.w, this.rain.mul(0.92).add(0.08));
    const seen = varying(spread.mul(edge).mul(near).mul(some).mul(this.open(head as unknown as Vec3Node)).mul(this.open(along as unknown as Vec3Node)));
    const shape = smoothstep(0.5, 0.1, uv().x.sub(0.5).abs()).mul(smoothstep(0, 0.25, uv().y)).mul(smoothstep(1, 0.6, uv().y));
    material.opacityNode = seen.mul(shape).mul(solid);
    material.fog = false;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    // Before the glass of the car, which bends the picture behind it.
    mesh.renderOrder = 1;
    mesh.layers.set(NEAR_LAYER);
    return mesh;
  }

  /** Small crowns that jump up where drops land, flat and wide at first. */
  private splash(): Mesh {
    const geometry = quads(SPLASHES);
    geometry.setAttribute('landed', this.splashes);
    const landed = attribute<'vec4'>('landed', 'vec4');
    const age = this.time.sub(landed.w).div(SPLASH_LASTS);
    const alive = step(0, age).mul(step(age, 1));
    const at = landed.xyz;
    const toEye = cameraPosition.sub(at);
    const right = normalize(vec3(toEye.z, 0, toEye.x.negate()));
    const size = mix(float(0.016), float(0.042), age.sqrt()).mul(alive);
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.positionNode = at.add(right.mul(positionGeometry.x).mul(size).mul(2.1)).add(vec3(0, positionGeometry.y.add(0.5).mul(size).mul(age.mul(-0.5).add(1.1)), 0));
    material.colorNode = this.lit();
    // Three jets that lean away from each other, low at the sides.
    const [x, y] = [uv().x.sub(0.5), uv().y];
    const jet = (at: number, lean: number, high: number) => smoothstep(0.085, 0.01, x.sub(y.mul(lean).add(at)).abs()).mul(smoothstep(high, high * 0.3, y));
    const rim = max(max(jet(-0.13, -0.42, 0.62), jet(0.02, 0.06, 1)), jet(0.14, 0.4, 0.7)).add(smoothstep(0.34, 0.1, x.abs()).mul(smoothstep(0.16, 0.02, y)).mul(0.7));
    const gone = varying(age.oneMinus().mul(smoothstep(SPLASH_REACH, SPLASH_REACH * 0.6, length(toEye))).mul(alive));
    material.opacityNode = rim.mul(gone).mul(0.5);
    material.fog = false;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.layers.set(NEAR_LAYER);
    return mesh;
  }

  /** Call each frame. `cabin` is the way into the cabin's frame while the camera sits in it, else null. */
  update(dt: number, rain: number, wind: number, camera: Vec3, origin: WorldOrigin, cabin: Matrix4 | null): void {
    this.group.visible = rain > 0.005;
    const { last } = this;
    this.last = { ...camera };
    if (!this.group.visible) return;
    this.time.value = (this.time.value + dt) % 600;
    this.rain.value = rain;
    this.eye.value.set(camera.x, camera.y, camera.z);
    this.wind.value.set(wind * 0.42, 0, -wind * 0.13);
    if (last && dt > 0) {
      const moved = new Vector3(camera.x - last.x, camera.y - last.y, camera.z - last.z).divideScalar(dt);
      // A camera that jumps has no speed.
      if (moved.length() < 130) this.pace.value.lerp(moved, Math.min(dt * 12, 1));
    }
    this.sheltered.value = cabin ? 1 : 0;
    if (cabin) this.toCabin.value.copy(cabin);

    this.owed += dt * (SPLASHES / SPLASH_LASTS) * Math.sqrt(rain) * 0.9;
    const count = Math.min(Math.floor(this.owed), SPLASHES);
    this.owed -= Math.floor(this.owed);
    const array = this.splashes.array as Float32Array;
    for (let i = 0; i < count; i++) {
      // More of them close by, where they are large enough to see.
      const [angle, far] = [Math.random() * 2 * Math.PI, 1 + (SPLASH_REACH - 1) * Math.random() ** 1.4];
      const [x, z] = [camera.x + Math.cos(angle) * far, camera.z + Math.sin(angle) * far];
      const { height } = this.land.at(x, z, camera.y, this.spot);
      array.set([x - origin.x, Math.max(height, 0) + 0.004, z - origin.z, this.time.value - Math.random() * dt], this.next * 4);
      send(this.splashes, this.next * 4, 4);
      this.next = (this.next + 1) % SPLASHES;
    }
  }
}

/** So many copies of a square from -0.5 to 0.5. */
function quads(count: number): InstancedBufferGeometry {
  const card = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', card.getAttribute('position'));
  geometry.setAttribute('uv', card.getAttribute('uv'));
  geometry.setIndex(card.index);
  geometry.instanceCount = count;
  return geometry;
}

/** Numbers that fill the space from 0 to 1 evenly, without rows. */
function halton(index: number, base: number): number {
  let [f, r] = [1, 0];
  for (let i = index + 1; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
}
