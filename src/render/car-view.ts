import { Group, Mesh, PlaneGeometry, Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { headingOf } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';
import type { Assets } from './assets';
import { SHADE_LAYER } from './cockpit/light';
import { createCarMaterials, createOcclusionMaterial } from './materials/car';
import type { NightLights } from './night';
import type { WorldOrigin } from './world-origin';

const CORNERS = ['FL', 'FR', 'RL', 'RR'] as const;

/** Size of the baked shading under the car, in meters. Must match models/coupe.py. */
const OCCLUSION_WIDTH = 4;
const OCCLUSION_LENGTH = 8;

const UP = new Vector3(0, 1, 0);
const up = new Vector3();
const turn = new Quaternion();

/** The car on screen. Reads the vehicle state and nothing else. */
export class CarView {
  readonly root = new Group();
  /** Lies flat on the road under the car, whichever way the body leans. */
  readonly shade: Mesh;
  private readonly glass: Mesh[] = [];
  private readonly materials;
  private readonly wheels: { spinning: Object3D; fixed: Object3D; height: number }[];

  constructor(assets: Assets, night: NightLights) {
    this.materials = createCarMaterials(night);
    const model = assets.coupe;
    model.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      const name = Array.isArray(part.material) ? '' : part.material.name;
      const material = this.materials.byName[name];
      if (!material) throw new Error(`The car model uses an unknown material "${name}"`);
      part.material = material;
      part.castShadow = part.receiveShadow = true;
      if (name === 'glass') this.glass.push(part);
      // The shell shades the cabin. Its glass lets the sun in, and the wheels are out of the way.
      else if (part.parent?.name === 'body' || part.name.startsWith('body')) part.layers.enable(SHADE_LAYER);
    });

    this.wheels = CORNERS.map((corner) => {
      const spinning = model.getObjectByName(`wheel_${corner}`);
      const fixed = model.getObjectByName(`hub_${corner}`);
      if (!spinning || !fixed) throw new Error(`The car model has no ${corner} wheel`);
      spinning.rotation.order = 'YXZ';
      return { spinning, fixed, height: spinning.position.y };
    });

    const occlusion = new Mesh(
      new PlaneGeometry(OCCLUSION_WIDTH, OCCLUSION_LENGTH).rotateX(-Math.PI / 2),
      createOcclusionMaterial(assets.undercarOcclusion),
    );
    occlusion.renderOrder = 1;
    this.shade = occlusion;

    this.root.name = 'car';
    this.root.add(model);
  }

  /** From outside the windows are dark glass. From inside the cockpit brings its own, and nobody sees the wheels. */
  setInside(inside: boolean): void {
    for (const pane of this.glass) pane.visible = !inside;
    for (const { spinning, fixed } of this.wheels) spinning.visible = fixed.visible = !inside;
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
