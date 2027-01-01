import { FrontSide, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BufferAttribute } from 'three/webgpu';
import { headingOf } from '../core/math';
import type { Offer } from '../garage/catalog';
import type { Look } from '../garage/paint';
import type { VehicleState } from '../sim/vehicle-state';
import type { Texture } from 'three/webgpu';
import type { CarModel } from './car-model';
import { SHADE_LAYER } from './cockpit/light';
import type { MirrorPane } from './cockpit/model';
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
  private wheels: { spinning: Object3D; fixed: Object3D; height: number }[] = [];
  private inside = false;

  constructor(occlusion: Texture, night: NightLights) {
    this.materials = createCarMaterials(night);
    this.shade = new Mesh(new PlaneGeometry(OCCLUSION.width, OCCLUSION.length).rotateX(-Math.PI / 2), createOcclusionMaterial(occlusion));
    this.shade.renderOrder = 1;
    this.root.name = 'car';
    this.root.add(this.outside);
  }

  /** Shows a car. `own` is the one that the cabin was built into, whose doors and mirrors fit it from the inside too. */
  show(model: CarModel, { spec, room }: Offer, own: boolean): void {
    const { outside, materials } = this;
    materials.setRoom(room);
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
    this.wheels = CORNERS.map((corner) => {
      const [spinning, fixed] = [nodes.get(`wheel_${corner}`), nodes.get(`hub_${corner}`)];
      if (!spinning || !fixed) throw new Error(`The car model has no ${corner} wheel`);
      spinning.rotation.order = 'YXZ';
      this.hidden.push(spinning, fixed);
      return { spinning, fixed, height: spinning.position.y };
    });
    const { halfLength, halfWidth } = spec.size;
    this.shade.scale.set(halfWidth / OCCLUSION.halfWidth, 1, halfLength / OCCLUSION.halfLength);
    this.setInside(this.inside);
  }

  paint(look: Look): void {
    this.materials.setLook(look);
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

  update(state: VehicleState, origin: WorldOrigin): void {
    const { position: p, orientation: q } = state;
    this.root.position.set(p.x - origin.x, p.y, p.z - origin.z);
    this.root.quaternion.set(q.x, q.y, q.z, q.w);
    // Flat on the road, a finger above it.
    const { slope } = state;
    this.shade.position.copy(this.root.position).addScaledVector(up.set(slope.x, slope.y, slope.z), 0.012);
    this.shade.quaternion.setFromUnitVectors(UP, up).multiply(turn.setFromAxisAngle(UP, headingOf(q)));
    this.materials.setBrake(state.brake);
    this.materials.setGround(p.y);

    this.wheels.forEach(({ spinning, fixed, height }, i) => {
      const wheel = state.wheels[i]!;
      spinning.rotation.set(-wheel.spin, wheel.steer, 0);
      fixed.rotation.y = wheel.steer;
      spinning.position.y = fixed.position.y = height + wheel.travel;
    });
  }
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
