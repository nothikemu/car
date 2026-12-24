import { Color, Group, PerspectiveCamera, RenderPipeline, Scene, Vector3, type Mesh, type RenderTarget } from 'three/webgpu';
import { pass, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { VehicleState } from '../sim/vehicle-state';
import { createGround, createHills } from '../world/ground-scene';
import { createRoadScene } from '../world/road-scene';
import type { RoadPath } from '../world/road-path';
import { createSky, type Sky } from '../world/sky';
import type { Assets } from './assets';
import { CarView } from './car-view';
import { fitFov, type ChaseCamera } from './chase-camera';
import { CockpitView } from './cockpit/cockpit-view';
import { CABIN_LAYER } from './cockpit/light';
import { DriverCamera } from './driver-camera';
import { develop } from './film';
import { resizePicture, type Graphics } from './renderer';
import { WorldOrigin } from './world-origin';

/** Share of light that spills, how far, and the brightness it starts from. White paint in the sun is about 3. */
const GLARE = 0.11;
const GLARE_SPREAD = 0.62;
const GLARE_FROM = 3.6;

/** Everything that is drawn. Takes the car's state and a camera pose, both in world meters. */
export class GameScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 30000);
  private readonly origin = new WorldOrigin();
  /** Holds everything that stands still in the world. Moves opposite to the origin. */
  private readonly world = new Group();
  private readonly ground: Mesh;
  private readonly sky: Sky;
  private readonly car: CarView;
  private readonly cockpit: CockpitView;
  private readonly pipeline: RenderPipeline;
  private readonly toSun = new Vector3();
  private readonly sunlight = new Color();

  constructor(
    private readonly graphics: Graphics,
    assets: Assets,
    highway: RoadPath,
  ) {
    const { renderer } = graphics;
    this.sky = createSky(renderer);
    this.car = new CarView(assets);
    this.cockpit = new CockpitView(renderer, assets.cockpit, assets.hands, assets.cockpitTextures, this.sky.environment, highway);
    this.car.root.add(this.cockpit.root);
    this.camera.layers.enable(CABIN_LAYER);

    const middle = centerOf(highway);
    this.world.add(createRoadScene(highway, assets), createHills(middle.x, middle.z));
    this.ground = createGround(assets);
    this.scene.add(this.world, this.ground, this.car.root, this.car.shade, this.sky.mesh, this.sky.sun, this.sky.sun.target);
    this.scene.environment = this.sky.environment;
    this.scene.fogNode = this.sky.haze;

    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    // Bright things spill light over the picture inside any lens, and inside an eye.
    const seen = pass(this.scene, this.camera, { samples: 4 }).getTextureNode('output');
    const spill = bloom(seen, GLARE, GLARE_SPREAD, GLARE_FROM);
    this.pipeline.outputNode = develop(vec4(seen.rgb.add(spill.rgb), 1));
  }

  /** Where the driver's eyes rest, in the car's frame. */
  get driverEye() {
    return this.cockpit.eye;
  }

  resize(width: number, height: number): void {
    if (width === 0 || height === 0) return;
    resizePicture(this.graphics.renderer, width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.sky.shadows.updateFrustums();
  }

  /** Moves everything in the cockpit that has a life of its own on by `dt` seconds. */
  advance(dt: number, state: VehicleState): void {
    this.cockpit.advance(dt, state);
  }

  render(state: VehicleState, view: ChaseCamera | DriverCamera, target: RenderTarget | null = null): void {
    const { origin, camera } = this;
    origin.update(state.position.x, state.position.z);
    this.world.position.set(-origin.x, 0, -origin.z);
    this.car.update(state, origin);

    const inside = view instanceof DriverCamera;
    this.cockpit.root.visible = inside;
    this.car.setInside(inside);
    if (inside) {
      const { root } = this.car;
      root.updateMatrixWorld();
      this.toSun.copy(this.sky.sun.position).normalize();
      this.sunlight.copy(this.sky.sun.color).multiplyScalar(this.sky.sun.intensity);
      this.cockpit.update(state, root, this.toSun, this.sunlight);
      camera.position.copy(view.position).applyMatrix4(root.matrixWorld);
      camera.rotation.set(view.pitch, view.yaw, view.roll, 'YXZ');
      camera.quaternion.premultiply(root.quaternion);
    } else {
      camera.position.set(view.position.x - origin.x, view.position.y, view.position.z - origin.z);
      camera.lookAt(view.target.x - origin.x, view.target.y, view.target.z - origin.z);
    }
    const fov = fitFov(view.fov, camera.aspect);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    this.sky.mesh.position.copy(camera.position);
    this.ground.position.x = camera.position.x;
    this.ground.position.z = camera.position.z;

    const { renderer } = this.graphics;
    renderer.setRenderTarget(target);
    this.pipeline.render();
    renderer.setRenderTarget(null);
    if (inside) this.drawMirror(view);
  }

  /** Draws every mirror now instead of one per frame. For loading, and for pictures that must be complete. */
  drawMirrors(view: DriverCamera): void {
    for (let i = 0; i < 4; i++) this.drawMirror(view);
  }

  /** Draws the next mirror's picture, for the coming frame. */
  private drawMirror(view: DriverCamera): void {
    const shadows = [this.sky.sun, this.cockpit.light.sun, ...this.sky.shadows.lights].flatMap(({ shadow }) => shadow ?? []);
    const { x, y, z } = view.position;
    this.cockpit.mirrors.update(this.scene, this.car.root, new Vector3(x, y, z), this.camera, shadows);
  }
}

function centerOf(path: RoadPath): { x: number; z: number } {
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let s = 0; s < path.length; s += 50) {
    const { x, z } = path.pointAt(s);
    [minX, maxX, minZ, maxZ] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minZ, z), Math.max(maxZ, z)];
  }
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
}
