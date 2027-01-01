import { AdditiveBlending, BufferAttribute, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Material, type Node, type Texture } from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, max, positionGeometry, screenSize, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { headingOf, type Quat, type Vec3 } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';
import { CATALOG, type CarId } from '../garage/catalog';
import type { Damage } from '../sim/damage';
import { DentedFleet, LAMPS_FROM, WHOLE } from './dents';
import type { FleetModel, FleetModels, FleetShape, ModelName } from './fleet-model';
import { createFleetMaterial, createSpokeHazeMaterial } from './materials/fleet';
import { bowl, dissolved, hazeOf } from './spokes';
import type { NightLights } from './night';
import { SHADOW_LAYER } from '../world/sky';
import type { WorldOrigin } from './world-origin';

export type Rgb = readonly [number, number, number];

/** What the picture needs to know about a car: where it is, and what its wheels and lamps do. */
export type Pose = Pick<VehicleState, 'position' | 'orientation' | 'slope' | 'brake'> & { wheels: readonly { steer: number; spin: number; travel: number }[] };

/** A car that is not the player's. */
export interface Stranger {
  model: ModelName;
  paint: Rgb;
  /** Metal flakes in the paint, 0 to 1. */
  flakes: number;
  /** Second color and race number. Zero for none. */
  stripe: Rgb;
  number: number;
  pose: Pose;
  /** Where it will be in a moment, for the time a shutter is open. Meters, by seconds. */
  going?: Readonly<Vec3>;
  /** Turn signals, 0 or 1 at this moment. */
  left: number;
  right: number;
  /** Who is at the wheel: 0 for nobody, 1 for the one everybody knows, or any other number. */
  who?: number;
  /** Whether its engine is off, and its lamps with it. */
  off?: boolean;
  /** What it has been through. */
  damage?: Pick<Damage, 'blows' | 'count'>;
}

/** Up to these distances a car is drawn in its finer models, and at all, in meters. */
const LEVELS = [17, 62, 1100] as const;
/** Cars of one model in one level of detail. */
const MOST = 40;
/** Numbers each car hands to the graphics card. */
const STRIDE = 36;
/** Size of the baked shading under the coupe, in meters. Others stretch it. Must match models/coupe.py. */
const SHADE = { width: 4, length: 8 };
const COUPE = { halfWidth: 0.95, halfLength: 2.27 };

/**
 * Where a race number sits on each car that races, in meters: how far back and how high its middle is on the doors, how far
 * back on the roof, and the height that tells a roof from a door.
 */
const NUMBERS: Partial<Record<ModelName, readonly [number, number, number, number]>> = {
  coupe: [0.02, 0.585, 0.42, 1.1],
  finch: [-0.2, 0.62, 0.42, 1.25],
  kite: [-0.24, 0.62, 0.62, 1.28],
  condor: [0.02, 0.62, 0.52, 1.15],
  gheppio: [-0.18, 0.5, 0.2, 1.0],
  osprey: [-0.58, 0.95, 0.22, 1.7],
};
const NOWHERE = [0, 0, 0, 1e3] as const;
/** What one sees through their windows, as in `Offer.room`. */
const ROOMS: Record<ModelName, readonly [number, number, number, number]> = {
  ...(Object.fromEntries(CATALOG.map(({ id, room }) => [id, room])) as Record<CarId, readonly [number, number, number, number]>),
  hatch: [0.94, 1.43, 0.2, 0.7],
  sedan: [0.92, 1.41, 0.2, 0.74],
  suv: [1.07, 1.66, 0.22, 0.78],
  van: [1.34, 2.3, -0.95, 0.86],
  pickup: [1.19, 1.82, -0.28, 0.8],
  truck: [1.52, 2.42, -2.25, 0.95],
};

/** One mesh drawn for many cars at once. */
class Crowd {
  readonly mesh: Mesh;
  count = 0;
  private readonly cars: InstancedInterleavedBuffer;

  /** `shadow` tells whether these cars throw one, or are there for nothing else. */
  constructor(shape: FleetShape, material: Material, readonly most: number, shadow: 'yes' | 'no' | 'only') {
    const geometry = new InstancedBufferGeometry();
    const fixed = new InterleavedBuffer(shape.vertices, 8);
    geometry.setAttribute('position', new InterleavedBufferAttribute(fixed, 3, 0));
    geometry.setAttribute('normal', new InterleavedBufferAttribute(fixed, 3, 3));
    geometry.setAttribute('look', new InterleavedBufferAttribute(fixed, 2, 6));
    geometry.setIndex(new BufferAttribute(shape.index, 1));
    this.cars = new InstancedInterleavedBuffer(new Float32Array(most * STRIDE), STRIDE);
    ['row0', 'row1', 'row2', 'paint', 'livery', 'signal', 'spots', 'room', 'bent'].forEach((name, i) => geometry.setAttribute(name, new InterleavedBufferAttribute(this.cars, 4, i * 4)));
    geometry.instanceCount = 0;
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow !== 'no';
    this.mesh.receiveShadow = shadow !== 'only';
    if (shadow === 'only') this.mesh.layers.set(SHADOW_LAYER);
    this.mesh.visible = false;
  }

  /** `rim` is how large the rim is, for a wheel, whose `lights` tell how much of its spokes has become a haze. */
  add({ elements: m }: Matrix4, { model, paint, flakes, stripe, number, pose, left, right, who = 1, off }: Stranger, lights: number, bent: readonly number[], rim = 0): void {
    if (this.count >= this.most) return;
    const { array } = this.cars;
    let k = this.count++ * STRIDE;
    for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) array[k++] = m[column * 4 + row]!;
    for (const value of [...paint, flakes, ...stripe, number, pose.brake, left, right, off ? -1 : lights, ...(rim ? [rim, 0, 0, 1e3] : (NUMBERS[model] ?? NOWHERE)), ...ROOMS[model], ...bent]) array[k++] = value;
    array[k - 5]! += who * 2;
  }

  send(): void {
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    this.cars.clearUpdateRanges();
    this.cars.addUpdateRange(0, this.count * STRIDE);
    this.cars.needsUpdate = true;
    this.count = 0;
  }
}

/** Every car but the player's: rivals and traffic, in a few draw calls however many there are. */
export class FleetView {
  readonly group = new Group();
  /** For each model its levels of detail, and a lighter one of those that throw shadows close by. */
  private readonly crowds: Record<string, { model: FleetModel; body: Crowd[]; wheel: Crowd[]; shadow: Crowd; haze: Crowd; rim: number }> = {};
  private readonly dents = new DentedFleet();
  private readonly shades: Crowd;
  private readonly glows: Glows;
  private readonly car = new Matrix4();
  private readonly part = new Matrix4();

  constructor(models: FleetModels, occlusion: Texture, night: NightLights) {
    this.group.name = 'fleet';
    const material = createFleetMaterial(models.kinds, night, this.dents);
    const spinning = createSpokeHazeMaterial();
    const isRim = models.kinds.indexOf('rim');
    for (const [name, model] of Object.entries(models.models)) {
      const crowd = (shape: FleetShape, most: number, shadow: 'yes' | 'no' | 'only') => {
        const one = new Crowd(shape, material, most, shadow);
        this.group.add(one.mesh);
        return one;
      };
      const all = (shapes: FleetShape[], most: number, near: 'yes' | 'no') => shapes.map((shape, level) => crowd(shape, most, level < 2 ? near : 'yes'));
      const { vertices: v, index } = model.wheel[0]!;
      const spokes = hazeOf((i) => [v[i * 8]!, v[i * 8 + 1]!, v[i * 8 + 2]!], (index as Uint16Array).filter((_, k) => v[index[k - (k % 3)]! * 8 + 7] === isRim));
      const haze = new Crowd(bowl(spokes, 1), spinning, MOST * 4, 'no');
      haze.mesh.renderOrder = 2;
      this.group.add(haze.mesh);
      this.crowds[name] = { model, body: all(model.body, MOST, 'no'), wheel: all(model.wheel, MOST * 4, 'no'), shadow: crowd(model.body[2]!, MOST, 'only'), haze, rim: spokes.radius };
    }
    this.shades = new Crowd(ground(), createShadeMaterial(occlusion), MOST * 2, 'no');
    this.shades.mesh.renderOrder = 1;
    this.glows = new Glows();
    this.group.add(this.shades.mesh, this.glows.mesh);
  }

  /** `eye` is the camera in world meters. `lights` is 1 when cars have their lights on. `smears` is false while the shutter itself catches how wheels turn. */
  update(cars: readonly Stranger[], eye: Vec3, origin: WorldOrigin, lights: number, smears = true): void {
    this.dents.begin();
    for (const stranger of cars) {
      const { pose } = stranger;
      const { position: p, orientation: q } = pose;
      const away = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      const level = LEVELS.findIndex((far) => away < far);
      if (level < 0) continue;
      const { model, body, wheel, shadow, haze, rim } = this.crowds[stranger.model]!;
      if (away < 260) this.addShade(stranger, model, origin);
      this.car.compose(place.set(p.x - origin.x, p.y, p.z - origin.z), turn.set(q.x, q.y, q.z, q.w), ONE);
      // From far away nobody sees dents.
      const bent = level < 2 ? this.dents.of(stranger.damage, model.size) : WHOLE;
      body[level]!.add(this.car, stranger, lights, bent);
      if (level < 2) shadow.add(this.car, stranger, 0, bent);
      const { going } = stranger;
      const spun = smears && going && level < 2 ? dissolved(Math.hypot(going.x, going.z) / model.radius) : 0;
      this.addWheels(stranger, model, wheel[level]!, haze, spun, rim);
      if (lights > 0 && !stranger.off) this.glows.add(this.car, model, pose.brake, eye, origin, Math.floor(bent[3]! / LAMPS_FROM));
    }
    for (const { body, wheel, shadow, haze } of Object.values(this.crowds)) for (const crowd of [...body, ...wheel, shadow, haze]) crowd.send();
    this.shades.send();
    this.glows.send();
  }

  private addWheels(stranger: Stranger, { wheelbase, track, radius }: FleetModel, crowd: Crowd, haze: Crowd, spun: number, rim: number): void {
    for (let i = 0; i < 4; i++) {
      const { steer, spin, travel } = stranger.pose.wheels[i]!;
      const front = i < 2;
      const side = i % 2 ? 1 : -1;
      // The left wheels are right ones turned around, so they spin the other way.
      turn.setFromAxisAngle(UP, steer + (side < 0 ? Math.PI : 0)).multiply(other.setFromAxisAngle(RIGHT, -spin * side));
      place.set((side * track[front ? 0 : 1]) / 2, radius + travel, (front ? -0.5 : 0.5) * wheelbase);
      this.part.compose(place, turn, ONE).premultiply(this.car);
      crowd.add(this.part, stranger, spun, WHOLE, rim);
      if (spun > 0) haze.add(this.part, stranger, spun, WHOLE, rim);
    }
  }

  private addShade(stranger: Stranger, { size }: FleetModel, origin: WorldOrigin): void {
    const { position: p, slope, orientation } = stranger.pose;
    up.set(slope.x, slope.y, slope.z);
    turn.setFromUnitVectors(UP, up).multiply(other.setFromAxisAngle(UP, headingOf(orientation as Quat)));
    this.part.compose(place.set(p.x - origin.x, p.y, p.z - origin.z).addScaledVector(up, 0.012), turn, scale.set(size[1] / COUPE.halfWidth, 1, size[0] / COUPE.halfLength));
    this.shades.add(this.part, stranger, 0, WHOLE);
  }
}

const UP = new Vector3(0, 1, 0);
const RIGHT = new Vector3(1, 0, 0);
const ONE = new Vector3(1, 1, 1);
const [place, up, scale] = [new Vector3(), new Vector3(), new Vector3()];
const [turn, other] = [new Quaternion(), new Quaternion()];

/** A flat patch of road, in the form of a mesh of the fleet. */
function ground(): FleetShape {
  const [w, l] = [SHADE.width / 2, SHADE.length / 2];
  return { vertices: new Float32Array([[-w, -l], [w, -l], [-w, l], [w, l]].flatMap(([x, z]) => [x!, 0, z!, 0, 1, 0, 1, 0])), index: new Uint16Array([0, 2, 1, 1, 2, 3]) };
}

/** Puts a point of a car's own frame into the renderer's coordinates. */
function placed(): Node<'vec3'> {
  const [row0, row1, row2] = ['row0', 'row1', 'row2'].map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
  const at = positionGeometry;
  return vec3(row0.xyz.dot(at).add(row0.w), row1.xyz.dot(at).add(row1.w), row2.xyz.dot(at).add(row2.w)) as unknown as Node<'vec3'>;
}

/** Darkens the road under a car, where hardly any sky is visible. */
function createShadeMaterial(map: Texture): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  material.positionNode = placed();
  const at = varying(vec2(positionGeometry.x.div(SHADE.width).add(0.5), positionGeometry.z.div(SHADE.length).negate().add(0.5)));
  material.opacityNode = texture(map, at).r.oneMinus().mul(0.94);
  return material;
}

/** Glows of head and tail lamps at night, so that a car far away is still a pair of lights. */
class Glows {
  readonly mesh: Mesh;
  private count = 0;
  private readonly data: InstancedInterleavedBuffer;
  private static readonly MOST = 240;

  constructor() {
    const geometry = new InstancedBufferGeometry();
    const card = new PlaneGeometry(2, 2);
    geometry.setAttribute('position', card.getAttribute('position'));
    geometry.setAttribute('uv', card.getAttribute('uv'));
    geometry.setIndex(card.index);
    this.data = new InstancedInterleavedBuffer(new Float32Array(Glows.MOST * 8), 8);
    geometry.setAttribute('spot', new InterleavedBufferAttribute(this.data, 4, 0));
    geometry.setAttribute('tint', new InterleavedBufferAttribute(this.data, 4, 4));
    geometry.instanceCount = 0;

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    material.fog = false;
    const spot = attribute<'vec4'>('spot', 'vec4');
    const middle = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(spot.xyz, 1)) as unknown as Node<'vec4'>;
    /** How much a meter at one meter's distance takes up of the picture's height. */
    const zoom = (cameraProjectionMatrix as unknown as { element(i: number): Node<'vec4'> }).element(1).y;
    // Never smaller than a few pixels, however far away.
    const least = float(5).div(screenSize.y).mul(middle.w);
    const size = max(spot.w.mul(zoom), least);
    const aspect = screenSize.y.div(screenSize.x);
    material.vertexNode = middle.add(vec4(positionGeometry.x.mul(size).mul(aspect), positionGeometry.y.mul(size), 0, 0)) as never;
    const tint = varying(attribute<'vec4'>('tint', 'vec4'));
    const from = uv().sub(0.5).length().mul(2);
    const soft = smoothstep(1, 0, from);
    material.colorNode = tint.rgb.mul(soft.mul(soft).mul(soft)).mul(tint.w);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** The bits of `broken` say which lamps are: left and right in front, then behind. */
  add(car: Matrix4, { size }: FleetModel, brake: number, eye: Vec3, origin: WorldOrigin, broken = 0): void {
    const [length, width] = size;
    for (const front of [true, false]) {
      forward.set(-car.elements[8]!, -car.elements[9]!, -car.elements[10]!).multiplyScalar(front ? 1 : -1);
      for (const side of [-1, 1]) {
        if (this.count >= Glows.MOST) return;
        if (broken & ((front ? 1 : 4) * (side < 0 ? 1 : 2))) continue;
        spot.set(side * width * 0.72, front ? 0.68 : 0.86, (front ? -1 : 1) * length * 0.97).applyMatrix4(car);
        const [dx, dy, dz] = [eye.x - origin.x - spot.x, eye.y - spot.y, eye.z - origin.z - spot.z];
        const away = Math.hypot(dx, dy, dz);
        // Head lamps throw their light forward. One sees them glare only from there.
        const facing = Math.max((dx * forward.x + dy * forward.y + dz * forward.z) / Math.max(away, 0.1), 0);
        const strength = front ? facing ** 6 * 0.9 + facing * 0.08 : facing * (0.14 + brake * 0.35);
        if (strength < 0.004) continue;
        // A little toward the eye, or the bodywork would cut it in half.
        spot.x += (dx / away) * 0.3;
        spot.y += (dy / away) * 0.3;
        spot.z += (dz / away) * 0.3;
        const k = this.count++ * 8;
        this.data.array.set([spot.x, spot.y, spot.z, front ? 0.26 + 0.3 * facing ** 8 : 0.24, ...(front ? [0.92, 0.96, 1] : [1, 0.03, 0.015]), strength], k);
      }
    }
  }

  send(): void {
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count > 0) {
      this.data.clearUpdateRanges();
      this.data.addUpdateRange(0, this.count * 8);
      this.data.needsUpdate = true;
    }
    this.count = 0;
  }
}

const [forward, spot] = [new Vector3(), new Vector3()];
