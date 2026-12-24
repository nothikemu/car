import { Group, PerspectiveCamera, RenderPipeline, Scene, type Mesh, type RenderTarget } from 'three/webgpu';
import { pass } from 'three/tsl';
import type { VehicleState } from '../sim/vehicle-state';
import { createGround, createHills } from '../world/ground-scene';
import { createRoadScene } from '../world/road-scene';
import type { RoadPath } from '../world/road-path';
import { createSky, type Sky } from '../world/sky';
import type { Assets } from './assets';
import { CarView } from './car-view';
import { fitFov, type ChaseCamera } from './chase-camera';
import { develop } from './film';
import { resizePicture, type Graphics } from './renderer';
import { WorldOrigin } from './world-origin';

/** Everything that is drawn. Takes the car's state and a camera pose, both in world meters. */
export class GameScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.1, 30000);
  private readonly origin = new WorldOrigin();
  /** Holds everything that stands still in the world. Moves opposite to the origin. */
  private readonly world = new Group();
  private readonly ground: Mesh;
  private readonly sky: Sky;
  private readonly car: CarView;
  private readonly pipeline: RenderPipeline;

  constructor(
    private readonly graphics: Graphics,
    assets: Assets,
    highway: RoadPath,
  ) {
    const { renderer } = graphics;
    this.sky = createSky(renderer);
    this.car = new CarView(assets);

    const middle = centerOf(highway);
    this.world.add(createRoadScene(highway, assets), createHills(middle.x, middle.z));
    this.ground = createGround(assets);
    this.scene.add(this.world, this.ground, this.car.root, this.sky.mesh, this.sky.sun, this.sky.sun.target);
    this.scene.environment = this.sky.environment;
    this.scene.fogNode = this.sky.haze;

    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    this.pipeline.outputNode = develop(pass(this.scene, this.camera, { samples: 4 }));
  }

  resize(width: number, height: number): void {
    if (width === 0 || height === 0) return;
    resizePicture(this.graphics.renderer, width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.sky.shadows.updateFrustums();
  }

  render(state: VehicleState, view: ChaseCamera, target: RenderTarget | null = null): void {
    const { origin, camera } = this;
    origin.update(state.position.x, state.position.z);
    this.world.position.set(-origin.x, 0, -origin.z);
    this.car.update(state, origin);

    camera.position.set(view.position.x - origin.x, view.position.y, view.position.z - origin.z);
    camera.lookAt(view.target.x - origin.x, view.target.y, view.target.z - origin.z);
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
