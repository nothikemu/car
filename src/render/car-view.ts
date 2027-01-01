import { FrontSide, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BufferAttribute } from 'three/webgpu';
import { headingOf } from '../core/math';
import type { Offer } from '../garage/catalog';
import type { Look } from '../garage/paint';
import type { VehicleState } from '../sim/vehicle-state';
import type { Texture } from 'three/webgpu';
import type { CarModel } from './car-model';
import type { Damage } from '../sim/damage';
import { SHADE_LAYER } from './cockpit/light';
import { DentedBody } from './dents';
import type { MirrorPane } from './cockpit/model';
import { dissolved, type Haze } from './spokes';
import { createCarMaterials, createOcclusionMaterial } from './materials/car';
import type { NightLights } from './night';
import type { WorldOrigin } from './world-origin';

const CORNERS = ['FL', 'FR', 'RL', 'RR'] as const;

/** Size of the baked shading under the first car, in meters, and of that car. Others stretch it. Must match models/coupe.py. */
const OCCLUSION = { width: 4, length: 8, halfWidth: 0.95, halfLength: 2.27 };

const UP = new Vector3(0, 1, 0);
const up = new Vector3();
const turn = new Quaternion();

/** The player's car on screen. Reads the vehicle state and nothing else. */
export class CarView {
  readonly root = new Group();
  /** Lies flat on the road under the car, whichever way the body leans. */
  readonly shade: Mesh;
  /** What belongs to the car that is shown now. */
  private readonly outside = new Group();
  /** Never seen from the driver's seat: the cabin brings its own windows, doors and roof, and nobody sees the wheels. */
  private hidden: Object3D[] = [];
  private readonly materials;
  private wheels: { spinning: Object3D; fixed: Object3D; height: number; rims: Mesh[]; spun: number }[] = [];
  private inside = false;
  /** Dents and broken lamps. */
  readonly body = new DentedBody();
  /** Ends of the exhaust pipes, in the car's frame. */
  pipes: readonly [number, number, number][] = [];
  /** How dirty it is, 0 to 1. */
  dirt = 0;
  private readonly soil: [number, number, number] = [0.2, 0.16, 0.11];

  constructor(
    occlusion: Texture,
    private readonly night: NightLights,
  ) {
    this.materials = createCarMaterials(night, this.body);
    this.shade = new Mesh(new PlaneGeometry(OCCLUSION.width, OCCLUSION.length).rotateX(-Math.PI / 2), createOcclusionMaterial(occlusion));
    this.shade.renderOrder = 1;
    this.root.name = 'car';
    this.root.add(this.outside);
  }

  /** Shows a car. `own` is the one that the cabin was built into, whose doors and mirrors fit it from the inside too. */
  show(model: CarModel, { spec, room, lamps }: Offer, own: boolean): void {
    const { outside, materials } = this;
    materials.setRoom(room);
    this.body.fit(spec.size, lamps);
    this.pipes = pipesOf(model);
    this.dirt = 0;
    outside.clear();
    this.hidden = [];
    const nodes = new Map<string, Group>();
    for (const { node, material: name, at, geometry } of model) {
      const material = materials.byName[name];
      if (!material) throw new Error(`The car model uses an unknown material "${name}"`);
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = name !== 'lens';
      mesh.receiveShadow = true;
      if (name === 'lens') mesh.renderOrder = 2;
      let holder = nodes.get(node);
      if (!holder) {
        holder = new Group();
        holder.name = node;
        holder.position.set(...at);
        nodes.set(node, holder);
        outside.add(holder);
      }
      holder.add(mesh);
      if (name === 'glass') this.hidden.push(mesh);
    }
    if (!own) this.hidden.push(nodes.get('body')!);
    /** Spokes of the left wheels, front and rear. The right ones mirror them. */
    const measured: Haze[][] = [];
    this.wheels = CORNERS.map((corner, i) => {
      const [spinning, fixed] = [nodes.get(`wheel_${corner}`), nodes.get(`hub_${corner}`)];
      if (!spinning || !fixed) throw new Error(`The car model has no ${corner} wheel`);
      spinning.rotation.order = 'YXZ';
      this.hidden.push(spinning, fixed);
      const rims = spinning.children.filter((part): part is Mesh => part instanceof Mesh && part.material === materials.byName.rim);
      const side = i % 2 ? 1 : -1;
      const spokes = (measured[i >> 1] ??= rims.map((rim) => materials.haze.measure(rim.geometry, side)));
      for (const [k, rim] of [...rims].entries()) {
        const haze = materials.haze.over(spokes[k]!, side);
        rim.userData.rim = haze.userData.rim;
        fixed.add(haze);
        rims.push(haze);
      }
      return { spinning, fixed, height: spinning.position.y, rims, spun: 0 };
    });
    const { halfLength, halfWidth } = spec.size;
    this.shade.scale.set(halfWidth / OCCLUSION.halfWidth, 1, halfLength / OCCLUSION.halfLength);
    this.setInside(this.inside);
  }

  paint(look: Look): void {
    this.materials.setLook(look);
  }

  /** Shows what happened to the body. */
  bend(damage: Pick<Damage, 'blows' | 'count'>): void {
    this.body.update(damage);
    const { x, y } = this.body.lamps.value;
    this.night.sides.set(x, y);
  }

  /** Loose ground makes it dirty, mud more than dust, and rain washes it. `color` is the ground's. */
  soilWith(dt: number, { speed, loose, wet, rain, color }: { speed: number; loose: number; wet: number; rain: number; color: readonly [number, number, number] | null }): void {
    if (color && loose > 0) {
      const gain = (Math.min(Math.abs(speed), 30) / 30) * loose * (0.014 + 0.03 * wet) * dt;
      this.dirt = Math.min(this.dirt + gain, 1);
      // Mud is darker than the dust it dries to.
      color.forEach((c, i) => (this.soil[i]! += (c * (0.62 - 0.3 * wet) - this.soil[i]!) * Math.min(dt * 0.2, 1)));
    }
    this.dirt = Math.max(this.dirt - rain * dt * 0.012 * (1 + Math.min(Math.abs(speed), 30) / 15), 0);
    this.materials.setDirt(this.dirt, this.soil);
  }

  /** From outside the windows are dark glass. From inside the cockpit brings its own. */
  setInside(inside: boolean): void {
    this.inside = inside;
    for (const part of this.hidden) part.visible = !inside;
  }

  /** What the outside of a car looks like around its door mirrors, for cabins that sit in another car than their own. */
  housings(panes: readonly MirrorPane[]): Group {
    const group = new Group();
    for (const { center, axes, size } of panes) {
      const [x, y, z] = axes.map((axis) => new Vector3(...axis)) as [Vector3, Vector3, Vector3];
      const shape = new RoundedBoxGeometry(size[0] * 1.24, size[1] * 1.3, 0.085, 4, 0.034);
      shape.setAttribute('sky', new BufferAttribute(new Float32Array(shape.getAttribute('position').count).fill(0.9), 1));
      const housing = new Mesh(shape, this.materials.byName.paint);
      housing.matrixAutoUpdate = false;
      housing.matrix.makeBasis(x, y, z).setPosition(new Vector3(...center).addScaledVector(z, -0.05));
      group.add(housing);
    }
    return group;
  }

  /** `since` is how long ago the last picture was, in seconds, or null for one whose shutter catches the spokes as they are. */
  update(state: VehicleState, origin: WorldOrigin, since: number | null = null): void {
    const { position: p, orientation: q } = state;
    this.root.position.set(p.x - origin.x, p.y, p.z - origin.z);
    this.root.quaternion.set(q.x, q.y, q.z, q.w);
    // Flat on the road, a finger above it.
    const { slope } = state;
    this.shade.position.copy(this.root.position).addScaledVector(up.set(slope.x, slope.y, slope.z), 0.012);
    this.shade.quaternion.setFromUnitVectors(UP, up).multiply(turn.setFromAxisAngle(UP, headingOf(q)));
    this.materials.setBrake(state.brake);
    this.materials.setGround(p.y);

    this.wheels.forEach((one, i) => {
      const { spinning, fixed, height, rims } = one;
      const wheel = state.wheels[i]!;
      // While time stands still the spokes stay as they were.
      if (since === null || since > 0) for (const rim of rims) rim.userData.dissolved = since === null ? 0 : dissolved((wheel.spin - one.spun) / since);
      for (const rim of rims) if (rim.parent === fixed) rim.visible = !this.inside && (rim.userData.dissolved as number) > 0;
      one.spun = wheel.spin;
      spinning.rotation.set(-wheel.spin, wheel.steer, 0);
      fixed.rotation.y = wheel.steer;
      spinning.position.y = fixed.position.y = height + wheel.travel;
    });
  }
}

/** Finds the ends of the exhaust pipes: the rearmost points of everything made of it, gathered around their middles. */
export function pipesOf(model: CarModel): [number, number, number][] {
  const ends: { x: number; y: number; z: number; n: number }[] = [];
  for (const { material, geometry } of model) {
    if (material !== 'exhaust') continue;
    const at = geometry.getAttribute('position');
    let last = -Infinity;
    for (let i = 0; i < at.count; i++) last = Math.max(last, at.getZ(i));
    for (let i = 0; i < at.count; i++) {
      if (at.getZ(i) < last - 0.025) continue;
      const near = ends.find(({ x, y, n }) => Math.hypot(x / n - at.getX(i), y / n - at.getY(i)) < 0.075);
      if (near) [near.x, near.y, near.n] = [near.x + at.getX(i), near.y + at.getY(i), near.n + 1];
      else ends.push({ x: at.getX(i), y: at.getY(i), z: last, n: 1 });
    }
  }
  return ends.map(({ x, y, z, n }) => [x / n, y / n, z]);
}

/** The shell that the cabin was built into, seen by nothing but the cabin's own sun. It shades the cabin in whatever car it sits. */
export function cabinShade(model: CarModel): Group {
  const group = new Group();
  const material = new MeshBasicNodeMaterial();
  material.shadowSide = FrontSide;
  for (const { node, material: name, geometry } of model) {
    // Glass lets the sun in, and the wheels are out of the way.
    if (!['hood', 'body', 'tail'].includes(node) || name === 'glass' || name === 'lens') continue;
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.layers.set(SHADE_LAYER);
    group.add(mesh);
  }
  return group;
}
