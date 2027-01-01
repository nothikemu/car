import { Color, Group, Light, Matrix4, PerspectiveCamera, Quaternion, RenderPipeline, Scene, Vector3, type Node, type Object3D, type RenderTarget } from 'three/webgpu';
import { pass, pmremTexture, vec4 } from 'three/tsl';
import { uniform } from './uniforms';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smoothstep, type Vec3 } from '../core/math';
import type { RoadCar } from '../core/road-car';
import type { CarSpec } from '../sim/car-spec';
import type { Chassis } from '../sim/chassis';
import { createGroundPoint } from '../sim/ground';
import type { VehicleState } from '../sim/vehicle-state';
import { IslandView } from '../world/island/island-view';
import { LAMP_LIGHT, passingLight } from '../world/island/lamps';
import type { Land } from '../world/island/land';
import type { Murmur, StageSpot } from '../audio/gathering';
import { MirroredLand } from './mirrored-land';
import { Breakables, type Knock } from '../world/breakables';
import { PropsView } from '../world/town/props-view';
import { quay } from '../world/town/quay';
import { walks } from '../world/town/sidewalks';
import { chats, strollers } from '../world/town/walkers';
import type { Screens } from './cockpit/screens';
import { FairView } from '../world/fair/fair-view';
import { Site } from '../world/fair/site';
import { spectators } from '../world/fair/spectators';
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
import { Darkroom } from './darkroom';
import { PhotoCamera } from './photo-camera';
import { Puffs } from './puffs';
import type { Director } from './tv-director';
import { RainView } from './rain-view';
import { BodyEffects } from './body-effects';
import { SkidMarks } from './skid-marks';
import { Sparks } from './sparks';
import { DUST, WheelEffects, type Passerby } from './wheel-effects';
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
import { MotionBlur } from './motion-blur';
import { LAMPS, LAMPS_REACH, LAMP_COLOR, NightLights } from './night';
import { resizePicture, type Graphics } from './renderer';
import { WorldOrigin } from './world-origin';
import { stir } from './still';
import { NEAR_LAYER } from './world-place';

/** How far the camera sees, in meters. */
export const SIGHT = 30000;
/** A place so high up that nothing is in sight. */
const HEAVEN = 2 * SIGHT;
/** Share of light that spills, how far, and the brightness it starts from. White paint in the sun is about 3. */
const GLARE = 0.11;
const GLARE_SPREAD = 0.62;
/** The same as the film sees it: what is this bright in the picture, whatever the time of day. */
const GLARE_FROM = 1.45;
/** Nothing spills more than something this many times as bright as that would. */
const MOST_GLARE = 2.1;
/** Radius of a wheel in meters, for how far it turns while a shutter is open. */
const WHEEL = 0.34;
/** Light weaker than this throws no shadows that anyone would see. */
const FAINT = 0.004;
/** Headlights of other cars light the road up to this far from the player, in meters. */
const BEAMS_REACH = 130;

/** What one sees of the world through the windows of a car: shares of the sky's light and of all light on the ground. */
const OUTSIDE = { sky: 0.12, total: 0.018, tint: [0.94, 1.01, 1.08] } as const;

/** Everything that is drawn. Takes the car's state and a camera pose, both in world meters. */
export class GameScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, SIGHT);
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
  private readonly sparks = new Sparks();
  private fair: FairView | null = null;
  /** Everything that a car can knock over, and the picture of it. */
  readonly things: Breakables;
  private readonly props: PropsView;
  private readonly mirrored: MirroredLand;
  private readonly people: Assets['people'];
  /** Whoever moves, so that people can get out of the way. */
  private movers: readonly { position: Vec3; velocity: Vec3 }[] = [];
  private readonly skids = new SkidMarks();
  private readonly bumps: BodyEffects;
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
  /** The same picture before it is developed, for photos. */
  private readonly raw: RenderPipeline;
  readonly darkroom: Darkroom;
  readonly motion = new MotionBlur();
  /** Where the origin was for the last picture. */
  private readonly lastOrigin = { x: 0, z: 0 };
  private lastView: object | null = null;
  private readonly toSun = new Vector3();
  private readonly sunlight = new Color();

  constructor(
    private readonly graphics: Graphics,
    assets: Assets,
    private readonly land: Land,
  ) {
    const { renderer } = graphics;
    this.people = assets.people;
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
    this.things = new Breakables(land);
    this.props = new PropsView(this.things, this.night);
    for (const { thing, parts, lamp } of this.island.loose) {
      const prop = this.things.add(thing);
      for (const { mesh, index, glass } of parts) this.props.bind(prop, mesh, index, glass);
      if (lamp) this.props.light(prop, lamp);
    }
    land.solid.push(this.things.solid);
    this.world.add(this.props.group);
    this.fleet = new FleetView(assets.fleet, assets.undercarOcclusion, this.night);
    this.rain = new RainView(land, this.night);
    this.puffs = new Puffs(this.night, assets.smoke);
    this.effects = new WheelEffects(this.puffs.add);
    this.bumps = new BodyEffects(this.sparks.add, this.puffs.add);
    this.world.add(this.skids.mesh, this.puffs.mesh, this.sparks.mesh);
    this.scene.add(this.rain.group, this.fleet.group, this.world, this.island.sea.mesh, this.car.root, this.car.shade, this.sky.dome, this.sky.sun, this.sky.sun.target);
    // The same texture all day long. Only what is drawn in it changes.
    this.mirrored = new MirroredLand(land, pmremTexture(this.sky.environment), this.night);
    this.scene.environmentNode = this.mirrored.node;
    this.scene.fogNode = this.sky.haze;

    this.pipeline = new RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    // Bright things spill light over the picture inside any lens, and inside an eye.
    const world = pass(this.scene, this.camera, { samples: 4 });
    const seen = world.getTextureNode('output');
    // The sky around the sun is so bright that its spill would lie over everything like milk.
    const dazzling = vec4(seen.rgb.min(this.glareFrom.mul(MOST_GLARE)), 1);
    const spill = bloom(dazzling as never, GLARE, GLARE_SPREAD, this.glareFrom as never);
    const light = vec4(seen.rgb.add(spill.rgb), 1);
    this.pipeline.outputNode = develop(vec4(this.motion.apply(seen, world.getTextureNode('depth')).rgb.add(spill.rgb), 1));
    this.raw = new RenderPipeline(renderer);
    this.raw.outputColorTransform = false;
    this.raw.outputNode = light;
    this.darkroom = new Darkroom(renderer);
    this.setMoment(HOURS.afternoon, this.weather, true);
  }

  /** Where the driver's eyes rest, in the car's frame. */
  get driverEye() {
    return this.cockpit.eye;
  }

  /** Fits the picture to an area of the page. `scale` below 1 draws fewer pixels and stretches them. */
  resize(width: number, height: number, scale = 1, pixels?: number): void {
    if (width === 0 || height === 0) return;
    resizePicture(this.graphics.renderer, width, height, scale, pixels);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.sky.shadows.updateFrustums();
    stir();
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
    stir();
  }

  setHeadlights(on: boolean): void {
    this.night.headlights.value = on ? 1 : 0;
  }

  /** Brings the town to life: a market and a cafe on the square, and people everywhere. */
  private openTown(): void {
    const { land } = this;
    let state = 99;
    const random = () => ((state = (state * 48271) % 2147483647), state / 2147483647);
    const { things, people } = quay(land);
    this.props.furnish(things);
    const paths = walks(land);
    this.fair!.invite([...people, ...strollers(paths, random), ...chats(paths, random)]);
  }

  /** Poles and signs, which nobody parks on. */
  get poles(): readonly { x: number; z: number }[] {
    return this.island.loose.map(({ thing }) => thing);
  }

  /** What was knocked over since somebody asked last. */
  knocks(): Knock[] {
    return this.things.knocks.splice(0);
  }

  /** Sets up the festival, and people at the start lines of the races. */
  openFair(lines: Parameters<typeof spectators>[1]): void {
    const { land } = this;
    const others = spectators(land, lines);
    this.fair = new FairView(new Site(land), others, this.people, this.night);
    this.world.add(this.fair.group);
    const solid = [...this.fair.site.solid, ...others.solid];
    land.solid.push((x, z, radius, out) => {
      for (const one of solid) if (one.kind === 'wall' && reaches(one, x, z, radius)) out.push(one);
    });
    this.openTown();
  }

  /** What there is to hear of the festival and of the people around a place. */
  heard(here: { x: number; z: number }): { stage?: StageSpot; murmur?: Murmur } {
    return this.fair ? { stage: this.fair.loudspeakers, murmur: this.fair.murmur(here) } : {};
  }

  /** Where fireworks have burst since somebody asked last. */
  bangs(): { x: number; y: number; z: number }[] {
    return this.fair?.bangs() ?? [];
  }

  /** The festival dances to the music, `beats` after it began, or to its own if there is none. */
  dance(dt: number, beats: number | null): void {
    this.fair?.dance(dt, beats);
  }

  /** What the cockpit's screen says about the radio. */
  setRadio(radio: Screens['radio']): void {
    this.cockpit.radio = radio;
  }

  /** Cars on show at the festival, if it is near enough to see them. */
  get parked(): readonly Stranger[] {
    const { fair, camera, origin } = this;
    if (!fair) return [];
    return Math.hypot(camera.position.x + origin.x - fair.site.x, camera.position.z + origin.z - fair.site.z) < 700 ? fair.parked : [];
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
    this.sparks.advance(dt);
    this.sky.advance(dt, this.light, this.weather);
    this.mountains.update(dt, this.light.from);
    rainTime.value = (rainTime.value + dt) % 3600;
    this.passed += dt;
  }

  /**
   * Lets wheels throw up smoke, dust and spray and leave their marks, metal spark and bend, and exhausts burn. `cars` are
   * those with real physics, the player's first.
   */
  stir(dt: number, { vehicle }: RoadCar, cars: readonly Chassis[], traffic: readonly Passerby[]): void {
    const { wet } = this.weather;
    const [me] = cars as [Chassis];
    this.effects.update(dt, cars, traffic, wet, me.body.position);
    this.skids.update(dt, cars, wet);
    for (const car of cars) this.bumps.contacts(car);
    const { state, car } = vehicle;
    this.bumps.exhaust(dt, me, this.car.pipes, { throttle: state.throttle, rpm: state.rpm, redline: car.engine.redlineRpm, pops: car.engine.voice.pops, shifting: state.shift.active, running: state.running });
    this.car.bend(me.crash.damage);
    const under = me.wheels.find(({ surface, load }) => load > 0 && surface.loose > 0)?.surface;
    const dust = under && DUST[under.name as keyof typeof DUST];
    this.car.soilWith(dt, { speed: state.speed, loose: under?.loose ?? 0, wet, rain: this.weather.now.rain, color: dust?.color ?? null });
    const { back } = me.body;
    const around = [...cars.slice(1).map(({ body }) => body), ...traffic];
    this.movers = [me.body, ...around];
    this.cabinSpray.amount = this.effects.spray(me.body.position, Math.atan2(back.x, back.z), around, wet);
  }

  /** Clears the air and the road of smoke and marks, for a jump in time. */
  sweep(): void {
    this.puffs.clear();
    this.skids.clear();
  }

  /** Makes the land around the car at once, for when it was put somewhere. */
  arrive(state: VehicleState): void {
    this.island.settle({ ...state.position, y: state.position.y + 1 });
  }

  render(state: VehicleState, view: ChaseCamera | DriverCamera | ShowCamera | PhotoCamera | Director, target: RenderTarget | null = null, pipeline = this.pipeline): void {
    const { origin, camera } = this;
    origin.update(state.position.x, state.position.z);
    this.world.position.set(-origin.x, 0, -origin.z);
    // A photo is made of many moments, and its wheels turn from one to the next.
    const taken = pipeline === this.raw;
    this.car.update(state, origin, taken ? null : this.passed);
    this.car.root.updateMatrixWorld();
    const { lamps } = this.light;
    if (lamps > 0) {
      const { x, z } = state.position;
      this.night.update(this.island.lamps.around(x, z, LAMPS, LAMPS_REACH), origin, this.car.root, x, z);
    }

    this.sunny = this.sunAt(state.position);
    const { x: px, y: py, z: pz } = state.position;
    this.mirrored.update(state.position, origin, this.light, this.mountains.at(px, pz) * this.sky.sunThroughClouds(px, pz, py), this.weather.wet);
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
      if (view instanceof PhotoCamera && pipeline === this.raw) this.aimPhoto(view);
    }
    const fov = fitFov(view.fov, camera.aspect);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    this.sky.dome.position.copy(camera.position);
    const { x: ex, y: ey, z: ez } = camera.position;
    this.island.update({ x: ex + origin.x, y: ey, z: ez + origin.z }, origin, this.passed, camera);
    if (inside) this.cockpit.cull(camera);
    const eye = { x: ex + origin.x, y: ey, z: ez + origin.z };
    this.rain.update(this.passed, this.weather.now.rain, this.weather.now.wind, eye, origin, inside ? this.cabinInside.copy(this.cockpit.root.matrixWorld).invert() : null);
    const since = this.passed;
    this.passed = 0;
    // At night and in the rain hardly anybody is out.
    if (this.fair) this.fair.lively = (1 - 0.5 * this.darkness) * (1 - 0.85 * this.weather.now.rain);
    this.props.update(since, eye);
    this.fair?.update(since, eye, this.movers, this.weather.now, this.darkness, origin);
    this.fleet.update(this.others, { x: ex + origin.x, y: ey, z: ez + origin.z }, origin, lamps, !taken);
    if (lamps > 0) this.night.setStrangers(this.beamsNear(state));

    const { renderer } = this.graphics;
    renderer.setRenderTarget(target);
    if (view !== this.lastView) this.motion.cut();
    this.lastView = view;
    this.motion.update(camera, since, origin.x - this.lastOrigin.x, origin.z - this.lastOrigin.z);
    Object.assign(this.lastOrigin, { x: origin.x, z: origin.z });
    pipeline.render();
    renderer.setRenderTarget(null);
    if (inside) this.drawMirror(view);
  }

  /**
   * Draws everything there is once, in sight or not, so that no shader and no mesh has to be prepared when it first comes
   * into view. The cameras look at the empty sky from far above meanwhile. Call in a frame of its own after a `render`, for
   * the driver's view and for one from outside: the cabin has a light of its own, which goes into every shader.
   */
  rehearse(): void {
    const { scene, camera, cockpit } = this;
    const inside = cockpit.root.visible;
    const kept: [Object3D, boolean, boolean][] = [];
    const show = (object: Object3D): void => {
      if (object instanceof Light || (object === cockpit.root && !inside)) return;
      kept.push([object, object.visible, object.frustumCulled]);
      object.visible = true;
      object.frustumCulled = false;
      object.children.forEach(show);
    };
    show(scene);
    camera.position.set(0, HEAVEN, 0);
    camera.rotation.set(Math.PI / 2, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    this.pipeline.render();
    if (inside) cockpit.mirrors.rehearse(scene, this.shadows, HEAVEN);
    for (const [object, visible, frustumCulled] of kept) Object.assign(object, { visible, frustumCulled });
  }

  /** Tips the camera, and moves it over the opening of its lens without moving what is in focus. */
  private aimPhoto(photo: PhotoCamera): void {
    const { camera, darkroom } = this;
    camera.rotateZ(photo.roll);
    const { lensX, lensY, pixelX, pixelY } = darkroom.next;
    const [x, y] = [lensX * photo.opening, lensY * photo.opening];
    camera.translateX(x);
    camera.translateY(y);
    const { width, height } = darkroom.tray;
    const half = Math.tan((fitFov(photo.fov, camera.aspect) * Math.PI) / 360) * photo.focus;
    camera.setViewOffset(width, height, pixelX - (x * width) / (2 * half * camera.aspect), pixelY + (y * height) / (2 * half), width, height);
  }

  /** Where a place on the map is in the picture, 0 to 1 from the left and from the top, and how far away. Null if it is out of sight. */
  spotOf(x: number, y: number, z: number): { x: number; y: number; away: number } | null {
    const { camera, origin } = this;
    const at = new Vector3(x - origin.x, y, z - origin.z);
    const away = at.distanceTo(camera.position);
    at.project(camera);
    // Behind the camera everything is upside down.
    if (at.z > 1 || at.z < -1 || Math.abs(at.x) > 1.1 || Math.abs(at.y) > 1.1) return null;
    const ahead = camera.getWorldDirection(new Vector3());
    if (ahead.x * (x - origin.x - camera.position.x) + ahead.y * (y - camera.position.y) + ahead.z * (z - origin.z - camera.position.z) < 1) return null;
    return { x: at.x / 2 + 0.5, y: 0.5 - at.y / 2, away };
  }

  /** How far away something in the picture is, in meters along the way the camera looks. `x` and `y` run from -1 to 1. */
  distanceAt(x: number, y: number, cars: readonly { position: Readonly<Vec3>; halfLength: number }[]): number {
    const { camera, origin } = this;
    const from = { x: camera.position.x + origin.x, y: camera.position.y, z: camera.position.z + origin.z };
    const way = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
    const ahead = camera.getWorldDirection(new Vector3());
    let nearest = Infinity;
    for (const { position: p, halfLength } of cars) {
      // A car as a few balls in a row would be closer, but this is for a lens, not for a crash.
      const to = new Vector3(p.x - from.x, p.y + 0.6 - from.y, p.z - from.z);
      const along = to.dot(way);
      const radius = halfLength * 0.62;
      const miss = to.lengthSq() - along * along;
      if (along > 0 && miss < radius * radius) nearest = Math.min(nearest, along - Math.sqrt(radius * radius - miss) * 0.8);
    }
    const spot = createGroundPoint();
    for (let t = 0.3; t < Math.min(nearest, 6000); t *= 1.02) {
      const at = { x: from.x + way.x * t, y: from.y + way.y * t, z: from.z + way.z * t };
      if (at.y > Math.max(this.land.at(at.x, at.z, at.y + 0.5, spot).height, 0)) continue;
      nearest = t;
      break;
    }
    return Math.min(nearest, 6000) * way.dot(ahead);
  }

  /**
   * Takes one exposure of a photo and shows what there is so far. The world stands still, but for the moment that the shutter
   * is open everything goes on: cars roll, and the camera moves along with the player's. Call once per browser frame.
   */
  expose(car: RoadCar, photo: PhotoCamera): void {
    const { darkroom, others, camera } = this;
    darkroom.prepare();
    if (!darkroom.done) {
      const late = darkroom.next.time * photo.settings.shutter;
      const { state } = car;
      const going = car.vehicle.chassis.body.velocity;
      const undo = [shift(state, going, late), ...others.map(({ pose, going: away }) => shift(pose, away, late))];
      for (const at of [photo.position, photo.target]) Object.assign(at, { x: at.x + going.x * late, y: at.y + going.y * late, z: at.z + going.z * late });
      this.render(state, photo, darkroom.tray, this.raw);
      for (const back of undo) back();
      camera.clearViewOffset();
      darkroom.collect();
    }
    darkroom.develop();
  }

  /** The other cars whose headlights matter most here: near ones, and those that shine this way. */
  private beamsNear({ position }: VehicleState): { at: Vector3; ahead: Vector3; strength: number }[] {
    const { origin } = this;
    const out: { at: Vector3; ahead: Vector3; strength: number; away: number }[] = [];
    for (const { pose, off } of this.others) {
      if (off) continue;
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
    this.sparks.flush(origin.x, origin.z);
    this.skids.flush();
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

  /** Every shadow map there is. */
  private get shadows() {
    return [this.sky.sun, this.cockpit.light.sun, ...this.sky.shadows.lights].flatMap(({ shadow }) => shadow ?? []);
  }

  /** Draws the next mirror's picture, for the coming frame. */
  private drawMirror(view: DriverCamera, now = false): void {
    const { x, y, z } = view.position;
    this.cockpit.mirrors.update(this.scene, this.cockpit.root, new Vector3(x, y, z), this.camera, this.shadows, now);
  }
}

/** Moves a car on by a moment, wheels and all. Returns what puts it back. */
function shift({ position: p, wheels }: Pick<VehicleState, 'position'> & { wheels: readonly { spin: number }[] }, going: Readonly<Vec3> | undefined, seconds: number): () => void {
  const { x, y, z } = p;
  const spins = wheels.map(({ spin }) => spin);
  if (going && seconds !== 0) {
    Object.assign(p, { x: x + going.x * seconds, y: y + going.y * seconds, z: z + going.z * seconds });
    const turned = (Math.hypot(going.x, going.z) * seconds) / WHEEL;
    for (const wheel of wheels) wheel.spin += turned;
  }
  return () => {
    Object.assign(p, { x, y, z });
    wheels.forEach((wheel, i) => (wheel.spin = spins[i]!));
  };
}

/** Whether a wall comes within `radius` of a place. */
function reaches({ ax, az, bx, bz }: { ax: number; az: number; bx: number; bz: number }, x: number, z: number, radius: number): boolean {
  const [dx, dz] = [bx - ax, bz - az];
  const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-6), 0), 1);
  return Math.hypot(ax + dx * t - x, az + dz * t - z) < radius;
}
