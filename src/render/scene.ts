import { Color, Group, PerspectiveCamera, Quaternion, RenderPipeline, Scene, Vector3, type Node, type Object3D, type RenderTarget } from 'three/webgpu';
import { mix, pass, pmremTexture, texture, uniform, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { CarSpec } from '../sim/car-spec';
import type { VehicleState } from '../sim/vehicle-state';
import { IslandView } from '../world/island/island-view';
import { LAMP_LIGHT, passingLight } from '../world/island/lamps';
import type { Land } from '../world/island/land';
import { createLandMaps, sunAt } from '../world/island/maps';
import { createSky, TO_SUN, type Sky } from '../world/sky';
import type { Assets } from './assets';
import { cabinShade, CarView } from './car-view';
import type { CarKit } from './car-model';
import { offerOf, type Offer } from '../garage/catalog';
import type { Look } from '../garage/paint';
import { outsideLight } from './materials/through-glass';
import type { ShowCamera } from './show-camera';
import { fitFov, type ChaseCamera } from './chase-camera';
import { CockpitView } from './cockpit/cockpit-view';
import { CABIN_LAYER } from './cockpit/light';
import { DriverCamera } from './driver-camera';
import { DETAILS, type Detail } from './picture-scale';
import { develop, exposeForNight } from './film';
import { FleetView, type Stranger } from './fleet-view';
import { mapUv } from './materials/land';
import { sunThrough } from './materials/trees';
import { LAMPS, LAMPS_REACH, LAMP_COLOR, NightLights } from './night';
import { resizePicture, type Graphics } from './renderer';
import { WorldOrigin } from './world-origin';
import { NEAR_LAYER } from './world-place';

/** Share of light that spills, how far, and the brightness it starts from. White paint in the sun is about 3. */
const GLARE = 0.11;
const GLARE_SPREAD = 0.62;
const GLARE_FROM = 3.6;
const GLARE_FROM_AT_NIGHT = 0.7;
/** Headlights of other cars light the road up to this far from the player, in meters. */
const BEAMS_REACH = 130;

/** What one sees of the world through the windows of a car, by day and by night. */
const OUTSIDE = { day: [0.62, 0.68, 0.74], night: [0.004, 0.005, 0.008] } as const;

/** Everything that is drawn. Takes the car's state and a camera pose, both in world meters. */
export class GameScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 30000);
  private readonly origin = new WorldOrigin();
  /** Holds everything that stands still in the world. Moves opposite to the origin. */
  private readonly world = new Group();
  private readonly sky: Sky;
  private readonly car: CarView;
  private readonly cockpit: CockpitView;
  private readonly housings: Group;
  readonly night = new NightLights();
  readonly island: IslandView;
  /** Every car but the player's. Whoever moves them keeps this list. */
  others: readonly Stranger[] = [];
  private readonly fleet: FleetView;
  private readonly maps;
  private readonly environment;
  private readonly glareFrom = uniform(GLARE_FROM);
  private isNight = false;
  /** Seconds since the last picture. */
  private passed = 0;
  private readonly pipeline: RenderPipeline;
  private readonly toSun = new Vector3();
  private readonly sunlight = new Color();

  constructor(
    private readonly graphics: Graphics,
    assets: Assets,
    land: Land,
  ) {
    const { renderer } = graphics;
    this.sky = createSky(renderer, this.night);
    this.car = new CarView(assets.undercarOcclusion, this.night);
    this.maps = createLandMaps(land.data, assets, TO_SUN);
    // Mountains shade whatever is behind them. At night the moon stands elsewhere, and higher.
    this.sky.shadows.mountains = mix(texture(this.maps.cover, mapUv(this.maps)).b, 1, this.night.on) as unknown as Node<'float'>;
    this.cockpit = new CockpitView(renderer, assets.cockpit, assets.hands, assets.cockpitTextures, this.sky.environment, land);
    this.car.root.add(this.cockpit.root);
    this.cockpit.root.add(cabinShade(assets.coupe.outside));
    const { mirror_left, mirror_right } = assets.cockpit.mirrors;
    this.housings = this.car.housings([mirror_left, mirror_right]);
    this.cockpit.root.add(this.housings);
    const first = offerOf('coupe');
    this.setCar(assets.coupe, first, first.look);
    this.camera.layers.enable(CABIN_LAYER);
    this.camera.layers.enable(NEAR_LAYER);

    this.island = new IslandView(land, assets, this.maps, this.night);
    this.world.add(this.island.group);
    this.fleet = new FleetView(assets.fleet, assets.undercarOcclusion, this.night);
    this.scene.add(this.fleet.group, this.world, this.island.sea.mesh, this.car.root, this.car.shade, this.sky.mesh, this.sky.nightDome, this.sky.sun, this.sky.sun.target);
    // One node whose picture changes, so that nightfall does not rebuild every shader.
    this.environment = pmremTexture(this.sky.environment);
    this.scene.environmentNode = this.environment;
    this.scene.fogNode = this.sky.haze;

    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    // Bright things spill light over the picture inside any lens, and inside an eye.
    const seen = pass(this.scene, this.camera, { samples: 4 }).getTextureNode('output');
    const spill = bloom(seen, GLARE, GLARE_SPREAD, this.glareFrom as never);
    this.pipeline.outputNode = develop(vec4(seen.rgb.add(spill.rgb), 1));
    this.setNight(false);
  }

  /** Where the driver's eyes rest, in the car's frame. */
  get driverEye() {
    return this.cockpit.eye;
  }

  /** Fits the picture to an area of the page. `scale` below 1 draws fewer pixels and stretches them. */
  resize(width: number, height: number, scale = 1): void {
    if (width === 0 || height === 0) return;
    resizePicture(this.graphics.renderer, width, height, scale);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.sky.shadows.updateFrustums();
  }

  /** Puts the player in another car. */
  setCar({ outside, wheel }: CarKit, offer: Offer, look: Look): void {
    const own = offer.id === 'coupe';
    this.car.show(outside, offer, own);
    this.cockpit.dress(offer.id, wheel);
    this.setDials(offer.spec);
    this.housings.visible = !own;
    const { up, ahead } = offer.cabin;
    this.cockpit.root.position.set(0, up, -ahead);
    this.night.lampsAt.set(0, offer.lamps.up, -offer.lamps.ahead);
    this.paint(look);
  }

  paint(look: Look): void {
    this.car.paint(look);
    this.cockpit.match(look);
  }

  /** Makes the dials fit what the car can do. */
  setDials(spec: CarSpec): void {
    this.cockpit.setDials(spec);
  }

  /** Day or night. */
  setNight(night: boolean): void {
    this.isNight = night;
    this.night.on.value = night ? 1 : 0;
    this.sky.setNight(night);
    const { sun } = this.sky;
    sunThrough.toward.value.copy(sun.position).normalize();
    sunThrough.light.value.copy(sun.color).multiplyScalar(night ? 0 : sun.intensity);
    const sky = night ? this.sky.nightEnvironment : this.sky.environment;
    this.environment.value = sky;
    this.cockpit.setNight(night, sky);
    exposeForNight(night);
    this.glareFrom.value = night ? GLARE_FROM_AT_NIGHT : GLARE_FROM;
    const [r, g, b] = night ? OUTSIDE.night : OUTSIDE.day;
    outsideLight.value.setRGB(r, g, b);
  }

  /** How much there is to draw: grass, how far trees are models, and how often the mirrors catch up. */
  setDetail(detail: Detail): void {
    const { grass, trees, forest, mirrors } = DETAILS[detail];
    this.island.setDetail(grass, trees, forest);
    this.cockpit.mirrors.every = mirrors;
  }

  setHeadlights(on: boolean): void {
    this.night.headlights.value = on ? 1 : 0;
  }

  /** Adds things that stand still, in world meters. */
  addToWorld(...things: Object3D[]): void {
    this.world.add(...things);
  }

  /** Moves everything in the cockpit that has a life of its own on by `dt` seconds. */
  advance(dt: number, state: VehicleState): void {
    this.cockpit.advance(dt, state);
    this.passed += dt;
  }

  /** Makes the land around the car at once, for when it was put somewhere. */
  arrive(state: VehicleState): void {
    this.island.settle({ ...state.position, y: state.position.y + 1 });
  }

  render(state: VehicleState, view: ChaseCamera | DriverCamera | ShowCamera, target: RenderTarget | null = null): void {
    const { origin, camera } = this;
    origin.update(state.position.x, state.position.z);
    this.world.position.set(-origin.x, 0, -origin.z);
    this.car.update(state, origin);
    this.car.root.updateMatrixWorld();
    if (this.isNight) {
      const { x, z } = state.position;
      this.night.update(this.island.lamps.around(x, z, LAMPS, LAMPS_REACH), origin, this.car.root, x, z);
    }

    const inside = view instanceof DriverCamera;
    this.cockpit.root.visible = inside;
    this.car.setInside(inside);
    if (inside) {
      // Everything in the cabin is measured from where the first car has its middle.
      const { root } = this.cockpit;
      this.lightCabin(state);
      this.cockpit.update(state, root, this.toSun, this.sunlight);
      camera.position.copy(view.position).applyMatrix4(root.matrixWorld);
      camera.rotation.set(view.pitch, view.yaw, view.roll, 'YXZ');
      camera.quaternion.premultiply(this.car.root.quaternion);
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
    this.sky.nightDome.position.copy(camera.position);
    const { x: ex, y: ey, z: ez } = camera.position;
    this.island.update({ x: ex + origin.x, y: ey, z: ez + origin.z }, origin, this.passed, camera);
    this.passed = 0;
    this.fleet.update(this.others, { x: ex + origin.x, y: ey, z: ez + origin.z }, origin, this.isNight ? 1 : 0);
    if (this.isNight) this.night.setStrangers(this.beamsNear(state));

    const { renderer } = this.graphics;
    renderer.setRenderTarget(target);
    this.pipeline.render();
    renderer.setRenderTarget(null);
    if (inside) this.drawMirror(view);
  }

  /** The other cars whose headlights matter most here: near ones, and those that shine this way. */
  private beamsNear({ position }: VehicleState): { at: Vector3; ahead: Vector3; strength: number }[] {
    const { origin } = this;
    const out: { at: Vector3; ahead: Vector3; strength: number; away: number }[] = [];
    for (const { pose } of this.others) {
      const { position: p, orientation: q } = pose;
      const away = Math.hypot(p.x - position.x, p.z - position.z);
      if (away > BEAMS_REACH) continue;
      const ahead = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(q.x, q.y, q.z, q.w));
      const at = new Vector3(p.x - origin.x, p.y + 0.66, p.z - origin.z).addScaledVector(ahead, 2);
      out.push({ at, ahead, strength: Math.min((BEAMS_REACH - away) / 30, 1), away });
    }
    return out.sort((a, b) => a.away - b.away);
  }

  /** Finds the one light that shines straight into the cabin: the sun, or at night the street lamp being passed. */
  private lightCabin({ position }: VehicleState): void {
    const { sun } = this.sky;
    if (!this.isNight) {
      this.toSun.copy(sun.position).normalize();
      const { sun: reaches, span } = this.maps;
      const past = sunAt(reaches, span, position.x, position.z) * this.island.forest.lightAt({ ...position, y: position.y + 1 }, TO_SUN);
      this.sunlight.copy(sun.color).multiplyScalar(sun.intensity * past);
      return;
    }
    const { toward, strength } = passingLight(this.island.lamps.around(position.x, position.z, 2, 200), position.x, position.y + 1, position.z);
    this.toSun.set(toward.x, toward.y, toward.z);
    this.sunlight.copy(LAMP_COLOR).multiplyScalar(LAMP_LIGHT * strength);
  }

  /** Draws every mirror now instead of one per frame. For loading, and for pictures that must be complete. */
  drawMirrors(view: DriverCamera): void {
    for (let i = 0; i < 4; i++) this.drawMirror(view, true);
  }

  /** Draws the next mirror's picture, for the coming frame. */
  private drawMirror(view: DriverCamera, now = false): void {
    const shadows = [this.sky.sun, this.cockpit.light.sun, ...this.sky.shadows.lights].flatMap(({ shadow }) => shadow ?? []);
    const { x, y, z } = view.position;
    this.cockpit.mirrors.update(this.scene, this.cockpit.root, new Vector3(x, y, z), this.camera, shadows, now);
  }
}
