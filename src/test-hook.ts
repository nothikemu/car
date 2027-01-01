import { RenderTarget, UnsignedByteType, Vector2 } from 'three/webgpu';
import type { ChaseCamera } from './render/chase-camera';
import type { DriverCamera } from './render/driver-camera';
import type { Graphics } from './render/renderer';
import type { GameScene } from './render/scene';
import { createDriverInputs, type DriverInputs } from './sim/driver-inputs';
import type { Drive } from './core/drive';
import { nextFrame } from './core/next-frame';
import { headingOf, quatFromHeading } from './core/math';
import { DriverControls, createWishes, type Wishes } from './input/driver-controls';
import { coupe } from '../cars/coupe';
import { offerOf, type CarId } from './garage/catalog';
import { rivalsFor } from './garage/rivals';
import type { Look } from './garage/paint';
import { loadCar } from './render/car-model';
import { RACES } from './race/events';
import { dress } from './race/liveries';
import { Race } from './race/race';
import { RaceView } from './render/race-view';
import { push } from './render/film';
import { PhotoCamera, type PhotoSettings } from './render/photo-camera';
import { createGroundPoint } from './sim/ground';
import { HOURS, type DayPart } from './world/sun';
import { SKIES, Weather, type Sky } from './world/weather';
import { createVehicleState } from './sim/vehicle-state';
import type { ModelName } from './render/fleet-model';
import type { Stranger } from './render/fleet-view';
import { TrafficDress } from './world/traffic/dress';
import { Cast } from './audio/cast';
import type { Score } from './audio/orchestra';
import { Listener, record } from './audio/sound';

/** Lets automated checks put the car somewhere, run it, and take a picture. Used by tests/visual/capture.mjs. */
export function createTestHook(graphics: Graphics, drive: Drive, view: ChaseCamera, driver: DriverCamera, scene: GameScene) {
  let inside = true;
  let raceView: RaceView | null = null;
  const look = { left: false, right: false };
  /** One frame of everything but the picture. */
  const tick = (inputs: DriverInputs) => {
    scene.things.step(1 / 60, [...drive.cars.map(({ vehicle }) => vehicle.chassis), ...drive.traffic.wrecks.map(({ chassis }) => chassis)], drive.state.position);
    drive.advance(1 / 60, inputs);
    view.update(1 / 60, drive.state);
    driver.update(1 / 60, drive.state, look);
    scene.advance(1 / 60, drive.state);
    scene.stir(1 / 60, drive.me, drive.cars.map(({ vehicle }) => vehicle.chassis), drive.traffic.cars);
  };
  const weather = new Weather();
  let controls = new DriverControls(coupe);
  return {
    look,
    driver,
    get vehicle() {
      return drive.vehicle;
    },
    night(yes: boolean) {
      this.moment(yes ? 'night' : '');
    },
    /** Sets the time and the weather: a part of the day or an hour, and a kind of sky, as in `dusk rain` or `7.5 fog`. */
    moment(words = '') {
      let [hour, sky]: [number, Sky] = [HOURS.afternoon, 'fair'];
      for (const word of words.split(' ').filter(Boolean)) {
        if (word in SKIES) sky = word as Sky;
        else hour = word in HOURS ? HOURS[word as DayPart] : Number(word);
      }
      weather.turn(sky, true);
      Object.assign(drive.land.moisture, { wet: weather.wet, puddles: weather.puddles });
      scene.setMoment(hour, weather, true);
    },
    weather,
    /** Looks from the driver's seat, or from behind the car. */
    sit(yes: boolean) {
      inside = yes;
    },
    backend: graphics.backend,
    renderer: graphics.renderer,
    /** Takes a photo out of a few exposures, and returns it as a picture in base64. */
    async photo(settings: Partial<PhotoSettings> = {}, { exposures = 24, turn = [0, 0], zoom = 0, walk = [0, 0, 0] }: { exposures?: number; turn?: [number, number]; zoom?: number; walk?: [number, number, number] } = {}) {
      const { size } = drive.vehicle.car;
      const photographer = new PhotoCamera((x, z, near) => drive.land.at(x, z, near, createGroundPoint()).height);
      photographer.reset(size);
      photographer.set(settings);
      photographer.turn(...turn);
      photographer.zoom(zoom);
      photographer.walk(...walk);
      push.value = 2 ** photographer.settings.light;
      scene.darkroom.restart();
      for (let i = 0; i < exposures; i++) {
        photographer.update(drive.state, size);
        if (i === 0) scene.island.settle(photographer.position);
        scene.expose(drive.me, photographer);
        if (i < exposures - 1) await nextFrame();
      }
      const picture = await scene.darkroom.enlarge();
      push.value = 1;
      return picture.toDataURL('image/png').split(',')[1];
    },
    scene,
    get state() {
      return drive.state;
    },
    drive,
    view,
    /** Puts the player in another car, painted as the shop sells it or otherwise. */
    async car(id: CarId, look: Partial<Look> = {}) {
      const offer = offerOf(id);
      drive.change(offer.spec);
      controls = new DriverControls(offer.spec);
      scene.setCar(await loadCar(id), offer, { ...offer.look, ...look });
    },
    /** On a road by its name: meters along it (or a share of it below 1), meters right of its middle, m/s, and which way. */
    place(name: string, at: number, lateral: number, speed: number, way: 1 | -1 = 1) {
      const road = drive.land.road(name);
      drive.place(road, at < 1 ? at * road.length : at, lateral * way, speed, way);
      view.snap(drive.state);
      driver.snap();
      scene.arrive(drive.state);
    },
    /** Runs a race with someone at every wheel, the player's included, up to a moment after the start. */
    race(id: string, seconds: number) {
      const spec = RACES.find((r) => r.id === id)!;
      const field = rivalsFor(drive.vehicle.car, spec.gravel);
      const race = new Race(drive, spec, field.map((rival) => rival.spec), 'medium', true);
      scene.others = drive.cars.slice(1).map((car, i) => dress(car, i, field[i % field.length]!.id));
      drive.autopilot = null;
      view.snap(drive.state);
      const idle = createDriverInputs();
      const { route, line, startAt, distance } = race;
      raceView?.dispose();
      raceView = new RaceView(drive.land, scene.night, route, line, startAt, distance);
      scene.addToWorld(raceView.group);
      while (race.time < seconds) {
        tick(idle);
      }
      const [me] = race.runners;
      raceView.update(me!.s, me!.progress, drive.state.speed);
      scene.arrive(drive.state);
      return race;
    },
    /** Lets the roads around the car fill up, and runs everyone for a while with the car standing still or on autopilot. */
    traffic(seconds: number, auto = false) {
      drive.traffic.active = true;
      // Zero seconds only bring the picture up to date.
      if (seconds > 0) drive.traffic.clear();
      const dress = new TrafficDress(drive.traffic);
      const others: Stranger[] = [];
      const hit = drive.land.nearestRoad(drive.state.position.x, drive.state.position.z);
      drive.autopilot = auto && hit ? { road: hit.road, lateral: hit.lateral, speed: drive.state.speed } : null;
      for (let t = 0; t < seconds; t += 1 / 60) {
        tick(createDriverInputs());
      }
      dress.collect(0, others);
      scene.others = others;
      return others.length;
    },
    /** Lines up one car of every kind to the right of the player's, each a little farther ahead. */
    parade() {
      const names: ModelName[] = ['coupe', 'finch', 'kite', 'condor', 'gheppio', 'osprey', 'hatch', 'sedan', 'suv', 'van', 'pickup', 'truck'];
      const paints: [number, number, number][] = [[0.42, 0.018, 0.012], [0.36, 0.03, 0.02], [0.3, 0.31, 0.33], [0.02, 0.07, 0.05], [0.62, 0.62, 0.6], [0.03, 0.08, 0.17], [0.5, 0.26, 0.03], [0.36, 0.03, 0.02], [0.3, 0.31, 0.33], [0.02, 0.07, 0.05], [0.62, 0.62, 0.6], [0.03, 0.08, 0.17], [0.5, 0.26, 0.03]];
      const { position: p, orientation } = drive.state;
      const heading = headingOf(orientation);
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      scene.others = names.map((model, i): Stranger => {
        const pose = createVehicleState();
        const [right, ahead] = [i % 2 ? 0.2 : 3.6, 9 + i * 5.2];
        const [x, z] = [p.x + cos * right - sin * ahead, p.z - sin * right - cos * ahead];
        const ground = drive.land.at(x, z, p.y + 2, { height: 0, nx: 0, ny: 1, nz: 0, surface: null as never });
        Object.assign(pose.position, { x, y: ground.height, z });
        quatFromHeading(pose.orientation, heading + (i % 3 === 1 ? Math.PI : 0));
        return { model, paint: paints[i]!, flakes: i % 2 ? 0.5 : 0.1, stripe: [0.7, 0.7, 0.66], number: i ? 0 : 27, pose, left: 1, right: 1 };
      });
    },
    /** Runs the car and camera without drawing. Pass inputs, or `auto` for the autopilot. */
    run(seconds: number, inputs: Partial<DriverInputs> | 'auto') {
      const { x, z } = drive.state.position;
      const hit = drive.land.nearestRoad(x, z);
      drive.autopilot = inputs === 'auto' && hit ? { road: hit.road, lateral: hit.lateral, speed: drive.state.speed } : null;
      const player = { ...createDriverInputs(), ...(inputs === 'auto' ? {} : inputs) };
      for (let t = 0; t < seconds; t += 1 / 60) {
        tick(player);
      }
    },
    /** The same with keys or a stick, as a player would drive. */
    play(seconds: number, wishes: Partial<Wishes>) {
      drive.autopilot = null;
      const held = { ...createWishes(), ...wishes };
      for (let t = 0; t < seconds - 1e-6; t += 1 / 60) {
        tick(controls.update(1 / 60, held, drive.state));
      }
    },
    /**
     * Drives by a plan, which lists until when to do what, and returns what a player would hear on the way: both channels
     * one after the other, as numbers in base64.
     */
    async listen(plan: [until: number, inputs: Partial<DriverInputs> | 'auto'][], { inside = false, night = false, others = false } = {}) {
      const listener = new Listener(drive.land);
      const cast = new Cast();
      const scores: { at: number; score: Score }[] = [];
      const { vehicle } = drive;
      if (others) drive.traffic.active = true;
      const end = plan.at(-1)![0];
      for (let t = 0; t < end; t += 1 / 60) {
        const inputs = plan.find(([until]) => t < until)![1];
        const { x, z } = drive.state.position;
        const hit = inputs === 'auto' && !drive.autopilot ? drive.land.nearestRoad(x, z) : null;
        if (hit) drive.autopilot = { road: hit.road, lateral: hit.lateral, speed: drive.state.speed };
        else if (inputs !== 'auto') drive.autopilot = null;
        drive.advance(1 / 60, { ...createDriverInputs(), ...(inputs === 'auto' ? {} : inputs) });
        const score = listener.hear(1 / 60, { state: drive.state, spec: vehicle.car, under: vehicle.chassis.wheels.map((w) => w.surface.name), inside, night: night ? 1 : 0, rain: 0, wet: 0, wind: 3, others: cast.collect(drive), present: 1 });
        scores.push({ at: t, score: structuredClone(score) });
      }
      const sound = await record(vehicle.car.engine.voice, scores, end, inside, listener.echoes, { all: 0.8, engine: 0.9, around: 0.9, music: 0 });
      const bytes = new Uint8Array(await new Blob([sound.getChannelData(0), sound.getChannelData(1)]).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    },
    /** Draws the current moment off screen and returns it as raw pixels, top row first. */
    async snapshot() {
      const { renderer } = graphics;
      const { width, height } = renderer.getDrawingBufferSize(new Vector2());
      const target = new RenderTarget(width, height, { type: UnsignedByteType, depthBuffer: false });
      if (inside) {
        // The mirrors borrow the main view's shadows, so that has to be drawn once before them. And three.js draws the
        // main view once per browser frame at most, so the picture that shows the mirrors must wait for the next one.
        scene.render(drive.state, driver, target);
        scene.drawMirrors(driver);
        await nextFrame();
      }
      scene.render(drive.state, inside ? driver : view, target);
      const { drawCalls, triangles } = renderer.info.render;
      const data = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)) as Uint8Array;
      target.dispose();
      const stride = data.length / height;
      const rows = Array.from({ length: height }, (_, y) => data.subarray(y * stride, y * stride + width * 4));
      if (graphics.backend === 'WebGL2') rows.reverse();
      return { width, height, rows: rows.map((row) => Array.from(row)), drawCalls, triangles };
    },
  };
}
