import { Color, Group, Matrix4, PerspectiveCamera, Quaternion, RenderPipeline, Scene, Vector3, type Node, type Object3D, type RenderTarget } from 'three/webgpu';
import { pass, pmremTexture, uniform, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smoothstep } from '../core/math';
import type { CarSpec } from '../sim/car-spec';
import type { Chassis } from '../sim/chassis';
import type { VehicleState } from '../sim/vehicle-state';
import { IslandView } from '../world/island/island-view';
import { LAMP_LIGHT, passingLight } from '../world/island/lamps';
import type { Land } from '../world/island/land';
import { createLandMaps, MountainShade } from '../world/island/maps';
import { daylightAt, type Daylight } from '../world/daylight';
import { Sky } from '../world/sky';
import { HOURS } from '../world/sun';
import { flashOf, Weather } from '../world/weather';
import type { Assets } from './assets';
import { cabinShade, CarView } from './car-view';
import type { CarKit } from './car-model';
import { offerOf, type Offer } from '../garage/catalog';
import type { Look } from '../garage/paint';
import { outsideLight } from './materials/through-glass';
import { Puffs } from './puffs';
import { RainView } from './rain-view';
import { WheelEffects, type Passerby } from './wheel-effects';
import { puddles, rainfall, rainTime, wetness } from './materials/wet';
import type { ShowCamera } from './show-camera';
import { fitFov, type ChaseCamera } from './chase-camera';
import { CockpitView } from './cockpit/cockpit-view';
import { CABIN_LAYER } from './cockpit/light';
import { DriverCamera } from './driver-camera';
import { DETAILS, type Detail } from './picture-scale';
import { develop, exposure } from './film';
import { FleetView, type Stranger } from './fleet-view';
import { sunThrough } from './materials/trees';
import { LAMPS, LAMPS_REACH, LAMP_COLOR, NightLights } from './night';
import { resizePicture, type Graphics } from './renderer';
import { WorldOrigin } from './world-origin';
import { NEAR_LAYER } from './world-place';

/** Share of light that spills, how far, and the brightness it starts from. White paint in the sun is about 3. */
const GLARE = 0.11;
const GLARE_SPREAD = 0.62;
/** The same as the film sees it: what is this bright in the picture, whatever the time of day. */
const GLARE_FROM = 1.45;
/** Nothing spills more than something this many times as bright as that would. */
const MOST_GLARE = 2.1;
/** Light weaker than this throws no shadows that anyone would see. */
const FAINT = 0.004;
/** Headlights of other cars light the road up to this far from the player, in meters. */
const BEAMS_REACH = 130;

/** What one sees of the world through the windows of a car: shares of the sky's light and of all light on the ground. */
const OUTSIDE = { sky: 0.12, total: 0.018, tint: [0.94, 1.01, 1.08] } as const;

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
  private readonly rain: RainView;
  private readonly puffs: Puffs;
  private readonly effects: WheelEffects;
  /** Share of the sun that mountains, clouds and trees leave at the car. */
  private sunny = 1;
  private readonly cabinSpray = { amount: 0 };
  private readonly cabinInside = new Matrix4();
  private readonly mountains: MountainShade;
  private readonly glareFrom = uniform(3);
  private weather = new Weather();
  private light: Daylight = daylightAt(HOURS.afternoon, this.weather.now);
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
    this.sky = new Sky(renderer, assets.clouds);
    this.sky.set(this.light, this.weather);
    this.sky.advance(0, this.light, this.weather, true);
    this.car = new CarView(assets.undercarOcclusion, this.night);
    const maps = createLandMaps(land.data, assets);
    // Mountains and clouds shade whatever is behind them.
    this.mountains = new MountainShade(land.data.land, maps);
    this.sky.shadows.beyond = this.mountains.node.mul(this.sky.cloudShade) as unknown as Node<'float'>;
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

    this.island = new IslandView(land, assets, maps, this.night);
    this.world.add(this.island.group);
    this.fleet = new FleetView(assets.fleet, assets.undercarOcclusion, this.night);
    this.rain = new RainView(land, this.night);
    this.puffs = new Puffs(this.night, assets.clouds);
    this.effects = new WheelEffects(this.puffs.add);
    this.world.add(this.puffs.mesh);
    this.scene.add(this.rain.group, this.fleet.group, this.world, this.island.sea.mesh, this.car.root, this.car.shade, this.sky.dome, this.sky.sun, this.sky.sun.target);
    // The same texture all day long. Only what is drawn in it changes.
    this.scene.environmentNode = pmremTexture(this.sky.environment);
    this.scene.fogNode = this.sky.haze;

    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    // Bright things spill light over the picture inside any lens, and inside an eye.
    const seen = pass(this.scene, this.camera, { samples: 4 }).getTextureNode('output');
    // The sky around the sun is so bright that its spill would lie over everything like milk.
    const dazzling = vec4(seen.rgb.min(this.glareFrom.mul(MOST_GLARE)), 1);
    const spill = bloom(dazzling as never, GLARE, GLARE_SPREAD, this.glareFrom as never);
    this.pipeline.outputNode = develop(vec4(seen.rgb.add(spill.rgb), 1));
    this.setMoment(HOURS.afternoon, this.weather, true);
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

  /**
   * Lights the island for an hour of the day under some weather. Call it each frame. `atOnce` is for jumps in time, and lets
   * nothing lag behind.
   */
  setMoment(hour: number, weather: Weather, atOnce = false): void {
    this.weather = weather;
    const light = (this.light = daylightAt(hour, weather.now));
    const { sky, night } = this;
    sky.set(light, weather);
    night.on.value = light.lamps;
    sunThrough.toward.value.copy(sky.sun.position).normalize();
    sunThrough.light.value.copy(sky.sun.color).multiplyScalar(sky.sun.intensity);
    this.cockpit.setLamps(light.lamps, hour);
    // A hidden sun throws no shadows, so there are none to draw.
    for (const { shadow } of sky.shadows.lights) if (shadow) shadow.autoUpdate = sky.sun.intensity > FAINT;
    const flash = flashOf(weather.bolt);
    exposure.value = light.exposure * (1 - 0.25 * flash);
    this.glareFrom.value = GLARE_FROM / light.exposure;
    const through = light.sky * OUTSIDE.sky + light.total * OUTSIDE.total + flash * 0.3;
    outsideLight.value.setRGB(...OUTSIDE.tint).multiplyScalar(through);
    this.island.setWind(weather.now.wind);
    [wetness.value, puddles.value, rainfall.value] = [weather.wet, weather.puddles, weather.now.rain];
    if (atOnce) this.settleLight();
  }

  /** How fast the wipers run, from -1 on the way back to 1 on the way out. */
  get wipers(): number {
    return this.cockpit.wiping.pace;
  }

  /** How dark it is, 0 to 1, and how strongly the sun shines on the ground. */
  get darkness(): number {
    return Math.max(this.light.dark, 1 - smoothstep(0.1, 1.4, this.light.total));
  }
  get sunshine(): number {
    return this.light.moonlit ? 0 : Math.min((this.light.total - this.light.sky) / 12, 1);
  }

  /** Everything that follows the light slowly catches up with it. */
  private settleLight(): void {
    this.sky.advance(0, this.light, this.weather, true);
    this.mountains.update(0, this.light.from, true);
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
    const { rain, wind } = this.weather.now;
    this.cockpit.setRain(dt, Math.min(rain + this.cabinSpray.amount * 0.8, 1), this.weather.wet, state.speed);
    this.puffs.advance(dt, wind);
    this.sky.advance(dt, this.light, this.weather);
    this.mountains.update(dt, this.light.from);
    rainTime.value = (rainTime.value + dt) % 3600;
    this.passed += dt;
  }

  /** Lets wheels throw up smoke, dust and spray. `cars` are those with real physics, the player's first. */
  stir(dt: number, cars: readonly Chassis[], traffic: readonly Passerby[]): void {
    const { wet } = this.weather;
    const [me] = cars as [Chassis];
    this.effects.update(dt, cars, traffic, wet, me.body.position);
    const { back } = me.body;
    const around = [...cars.slice(1).map(({ body }) => body), ...traffic];
    this.cabinSpray.amount = this.effects.spray(me.body.position, Math.atan2(back.x, back.z), around, wet);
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
    const { lamps } = this.light;
    if (lamps > 0) {
      const { x, z } = state.position;
      this.night.update(this.island.lamps.around(x, z, LAMPS, LAMPS_REACH), origin, this.car.root, x, z);
    }

    this.sunny = this.sunAt(state.position);
    this.lightPuffs();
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
    this.sky.dome.position.copy(camera.position);
    const { x: ex, y: ey, z: ez } = camera.position;
    this.island.update({ x: ex + origin.x, y: ey, z: ez + origin.z }, origin, this.passed, camera);
    const eye = { x: ex + origin.x, y: ey, z: ez + origin.z };
    this.rain.update(this.passed, this.weather.now.rain, this.weather.now.wind, eye, origin, inside ? this.cabinInside.copy(this.cockpit.root.matrixWorld).invert() : null);
    this.passed = 0;
    this.fleet.update(this.others, { x: ex + origin.x, y: ey, z: ez + origin.z }, origin, lamps);
    if (lamps > 0) this.night.setStrangers(this.beamsNear(state));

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

  private sunAt({ x, y, z }: VehicleState['position']): number {
    return this.mountains.at(x, z) * this.sky.sunThroughClouds(x, z, y) * this.island.forest.lightAt({ x, y: y + 1, z }, this.light.from);
  }

  private lightPuffs(): void {
    const { puffs, light, sky, origin } = this;
    puffs.sky.value.setRGB(...OUTSIDE.tint).multiplyScalar((light.sky + 2 * flashOf(this.weather.bolt)) / Math.PI);
    puffs.sun.value.copy(sky.sun.color).multiplyScalar((sky.sun.intensity * this.sunny) / Math.PI);
    puffs.toSun.value.copy(sky.sun.position).normalize();
    puffs.flush(origin.x, origin.z);
  }

  /** Finds the one light that shines straight into the cabin: the sun or the moon, or the street lamp being passed if that is stronger. */
  private lightCabin({ position }: VehicleState): void {
    const { light, sky } = this;
    const { sun } = sky;
    const past = this.sunny;
    this.toSun.copy(sun.position).normalize();
    this.sunlight.copy(sun.color).multiplyScalar(sun.intensity * past);
    let isLamp = false;
    if (light.lamps > 0) {
      const { toward, strength } = passingLight(this.island.lamps.around(position.x, position.z, 2, 200), position.x, position.y + 1, position.z);
      const lamp = LAMP_LIGHT * strength * light.lamps;
      if (lamp > sun.intensity * past) {
        isLamp = true;
        this.toSun.set(toward.x, toward.y, toward.z);
        this.sunlight.copy(LAMP_COLOR).multiplyScalar(lamp);
      }
    }
    this.cockpit.sunIsLamp = isLamp;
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
