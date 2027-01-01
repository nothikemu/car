import '@fontsource-variable/overpass';
import { GPUTimer } from 'three/webgpu';
import { Bells } from './audio/bells';
import { Cast } from './audio/cast';
import { after } from './audio/radio';
import { Sound } from './audio/sound';
import { Drive } from './core/drive';
import { headingOf, MILE, MPH } from './core/math';
import { nextFrame } from './core/next-frame';
import { offerOf, type CarId } from './garage/catalog';
import { Garage, newStable, WELCOME, type Owned } from './garage/garage';
import { DriverControls } from './input/driver-controls';
import type { CarSpec } from './sim/car-spec';
import { createGroundPoint } from './sim/ground';
import { Keyboard } from './input/keyboard';
import { PAD } from './input/gamepad';
import { Keys, type Action } from './input/bindings';
import { PlayerInput } from './input/player-input';
import { Rumble } from './input/rumble';
import { loadAssets } from './render/assets';
import { loadCar } from './render/car-model';
import { ChaseCamera } from './render/chase-camera';
import { DriverCamera } from './render/driver-camera';
import { PictureScale } from './render/picture-scale';
import { GraphicsUnavailableError, createGraphics, drawnSize, graphicsCardName, timeOnGpu } from './render/renderer';
import { GameScene } from './render/scene';
import { ShowCamera } from './render/show-camera';
import { loadFilm, push } from './render/film';
import { PhotoCamera } from './render/photo-camera';
import { PhotoScreen } from './ui/photo-screen';
import { ReplayBar } from './ui/replay-bar';
import { Recorder, Replay } from './core/replay';
import { Director } from './render/tv-director';
import type { Passerby } from './render/wheel-effects';
import type { Ear } from './audio/neighbors';
import type { Obstacle } from './sim/ground';
import type { Commuter } from './world/traffic/commuter';
import { Benchmark } from './ui/benchmark';
import { Career, clockTime, newProgress } from './race/career';
import { Challenges } from './race/challenges';
import { Festival } from './race/festival';
import { Skills } from './race/skills';
import { ChallengeView } from './render/challenge-view';
import { ScoreHud } from './ui/score-hud';
import { starsFor } from './race/career';
import { DebugOverlay } from './ui/debug-overlay';
import { GarageScreen } from './ui/garage-screen';
import { byId, moveFocus } from './ui/dom';
import { Hud } from './ui/hud';
import { MapScreen, type Stop } from './ui/map-screen';
import { ControlsPage } from './ui/controls-page';
import { Menu, defaultSettings } from './ui/menu';
import { PaperMap } from './ui/paper-map';
import { RaceHud } from './ui/race-hud';
import { NameTags } from './ui/name-tags';
import { RadioSign } from './ui/radio-sign';
import { recall, remember } from './ui/remember';
import { ResultSign, StartSign, showTrouble } from './ui/signs';
import { createTestHook } from './test-hook';
import './ui/ui.css';
import { lowSpots } from './world/puddles';
import { HOURS, partOf, type DayPart } from './world/sun';
import { Weather } from './world/weather';
import { PropFilm } from './world/prop-film';
import { Land } from './world/island/land';
import { findSpot, laneOf, SPOTS } from './world/island/spots';
import { TrafficDress } from './world/traffic/dress';
import type { Stranger } from './render/fleet-view';

/** The benchmark comes into the harbor along the coast, in the right lane, as fast as the bends allow. */
const BENCHMARK = { road: 'Ring Road', start: 20_000, lateral: 1.85, speed: 38 };

/** The garage stands at the airfield, with the volcano behind it. */
const YARD = { road: 'Runway', at: 0.86, way: -1 } as const;
/** What the right foot does to show off an engine: until when in seconds, and how far down. */
const SHOW_OFF = [[0.16, 0], [0.34, 0.75], [0.85, 0], [1.06, 0.85], [1.7, 0], [2.75, 1], [4.2, 0]] as const;

/** How much faster than life the day goes by, if it does: once around in 48 minutes. */
const DAY_SPEED = 30;

/** Seconds of a race and of free driving that stay on film. */
const RACE_FILM = 600;
const ROAD_FILM = 90;
/** What the renderer keeps of a car on film. */
type Dressed = Omit<Stranger, 'pose' | 'going'>;
const NOBODY = { cars: [] } as unknown as Drive['traffic'];

/** Most pixels of a photo, about 3200 by 1800, and how fast one walks with the camera, in m/s. */
const PHOTO_PIXELS = 5.8e6;
const WALK = 2.6;

/** The longest frame the car, camera and controls react to. After a stall they carry on instead of catching up. */
const LONGEST_FRAME = 0.1;

/** How much faster than life time runs backward. */
const REWIND = 2.4;
/** After a knock this hard the player hears about rewinding, for so many seconds, and only the first few times. */
const HARD = 0.45;
const HINT_STAYS = 3.5;
const HINTS = 3;

/** Under this name the browser keeps the player's settings. */
const SETTINGS = 'vesper-settings';
/** And under this one what they have achieved. */
const PROGRESS = 'vesper-progress';

async function start(): Promise<void> {
  const canvas = byId<HTMLCanvasElement>('view');
  const options = new URLSearchParams(location.search);

  const startSign = new StartSign(takeTheWheel, openMap, openGarage, startBenchmark);
  const resultSign = new ResultSign(takeTheWheel, startBenchmark);
  const overlay = new DebugOverlay();
  const benchmark = new Benchmark();
  const progress = byId('progress');
  const menuButton = byId('menu-button');
  const settings = recall(SETTINGS, defaultSettings());
  /** The player's own settings while the benchmark uses the standard ones. */
  let chosen = settings;

  const graphics = await createGraphics(canvas, options.has('webgl'));
  const { renderer, backend } = graphics;
  renderer.onDeviceLost = () => {
    void renderer.setAnimationLoop(null);
    showTrouble('Graphics stopped', 'The graphics driver restarted, so the picture is gone. Reload to keep driving.');
  };
  const assets = await loadAssets(renderer.getMaxAnisotropy(), (share) => startSign.loading(share));

  const land = new Land(assets.island);
  land.moisture.low = lowSpots(assets.hollows);
  const career = new Career(recall(PROGRESS, newProgress()), (progress) => remember(PROGRESS, progress));
  if (!career.progress.stable) {
    career.progress.stable = newStable();
    career.progress.credits += WELCOME;
  }
  const garage = new Garage(career.progress.stable, career);
  const mine = garage.chosen;
  const first = garage.specOf(mine);
  const drive = new Drive(land, first);
  const scene = new GameScene(graphics, assets, land);
  const spot = createGroundPoint();
  const view = new ChaseCamera((x, z, near) => land.at(x, z, near, spot).height);
  view.snap(drive.state);
  scene.arrive(drive.state);
  const driver = new DriverCamera(scene.driverEye);
  const gpuTimer = new GPUTimer(renderer);

  const picture = new PictureScale();
  let detail = picture.detail;
  const fit = () => {
    scene.resize(canvas.clientWidth, canvas.clientHeight, benchmark.running ? 1 : picture.value);
    const wanted = benchmark.running ? 'high' : settings.detail === 'auto' ? picture.detail : settings.detail;
    if (wanted !== detail) scene.setDetail((detail = wanted));
  };
  new ResizeObserver(fit).observe(canvas);
  fit();

  const keyboard = new Keyboard(window);
  const keys = new Keys(keyboard, () => settings.keys);
  const player = new PlayerInput(keys, () => settings.wheel, (by) => free(() => drive.vehicle.requestShift(by))());
  const rumble = new Rumble();
  const controls = new DriverControls(first);
  const menu = new Menu(settings, { change: changed, close: closeMenu, backToRoad, map: openMap, garage: openGarage, photo: () => (menu.hide(), openPhoto()), replay: () => (menu.hide(), openReplay()), benchmark: startBenchmark, giveUp });
  menu.controls = new ControlsPage(keys, keyboard, settings, () => remember(SETTINGS, settings));
  void keys.read().then(() => menu.controls!.show());
  const paper = new PaperMap(land);
  const map = new MapScreen(paper, { go: goTo, close: closeMap });
  const hud = new Hud(paper, land, first);
  const show = new ShowCamera((x, z, near) => land.at(x, z, near, spot).height);
  const yard = new GarageScreen(garage, () => career.credits, { show: (offer, car) => void standThere(offer.id, car), painted: (look) => scene.paint(look), changed: rebuilt, rev: () => void (revving = 0), close: () => void closeGarage() });
  const raceHud = new RaceHud({ again: () => festival.race && startRace(festival.race.spec.id), replay: openReplay, done: leaveRace });
  const festival = new Festival(drive, scene, raceHud, career, () => settings);
  scene.openFair(festival.venues);
  drive.traffic.park(scene.poles);
  const scoreHud = new ScoreHud();
  const sound = new Sound(land, first.engine.voice);
  const cast = new Cast();
  const radioSign = new RadioSign();
  const nameTags = new NameTags();
  const bells = new Bells((signal) => {
    sound.signal(signal);
    if (signal === 'go' || signal === 'finish') sound.cheer();
  });
  const skills = new Skills((credits) => {
    career.earn(credits);
    if (credits > 0) sound.signal('points');
  });
  const challenges = new Challenges(land, career, (outcome) => {
    scoreHud.tell(outcome);
    sound.signal(outcome.stars > 0 ? 'star' : 'points');
  });
  const challengeView = new ChallengeView(land, scene.night, challenges);
  scene.addToWorld(challengeView.group);
  const trafficDress = new TrafficDress(drive.traffic);
  const others: Stranger[] = [];
  scene.others = others;
  const photographer = new PhotoCamera((x, z, near) => land.at(x, z, near, spot).height);
  const photo = new PhotoScreen(photographer, { film: loadFilm, hour: turnBack, take: takePhoto, close: closePhoto });
  /** The hour in a photo, what it was made for, whether it is being taken in full size, and how large that is. */
  const shot = { hour: 12, of: '', taking: false, pixels: PHOTO_PIXELS };
  /** Nothing moves while the player reads, or while somebody takes a photo. */
  const reading = () => menu.visible || map.visible || yard.visible || photo.visible || tape.visible;

  const props = new PropFilm(scene.things);
  const recorder = new Recorder<Dressed | null, Dressed>(
    (_car, i) => festival.rivals[i - 1] ?? null,
    (passer) => trafficDress.look(passer as Commuter),
    props,
  );
  const tape = new ReplayBar({ seek: jumpTo, camera: () => cutTo(), photo: openPhoto, close: closeReplay });
  /** The film that plays, with everything there is to see in it, or null. */
  let film: { replay: Replay<Dressed | null, Dressed>; director: Director; rivals: Stranger[]; passers: Stranger[]; wakes: (Passerby & { here: boolean })[] } | null = null;
  recorder.start(drive.cars);
  /** The car to look at: the player's, or its double in a film. */
  const star = () => film?.replay.me ?? drive.me;

  const signUp = () => startSign.visible || resultSign.visible || raceHud.visible;

  const weather = new Weather(settings.sky, Date.now() % 1e6);
  /** What the scene was last lit for. */
  let [lit, shownSky] = [-1, weather.sky];
  /** The hour it is, for the eye: paint wants daylight, and some races have an hour of their own. */
  const clock = () => (yard.visible ? HOURS.afternoon : photo.visible ? shot.hour : (festival.hour ?? settings.hour));

  /** Makes the game match the settings, whoever changed them. */
  function apply(): void {
    const sky = yard.visible ? 'fair' : (festival.sky ?? settings.sky);
    if (weather.sky !== sky && !weather.free) weather.turn(sky, true);
    weather.free = settings.changing && !benchmark.running && !yard.visible && !festival.sky;
    // A jump in time leaves nothing behind.
    const hour = clock();
    const jumped = Math.abs(hour - lit) > 0.2;
    lit = hour;
    scene.setMoment(hour, weather, jumped || weather.sky !== shownSky);
    shownSky = weather.sky;
    drive.vehicle.setMode(settings.gearbox);
    Object.assign(drive.vehicle.aids, { antiLock: settings.help !== 'none', traction: settings.help === 'full', stability: settings.help === 'full' });
    controls.helping = settings.help !== 'none';
    driver.sit(settings.seat);
    overlay.toggle(settings.readout);
    scene.motion.wanted = settings.blur;
    sound.set(settings.volume);
    sound.tune(settings.radio);
    // Races have the roads to themselves, and measurements must be the same every time.
    drive.traffic.active = settings.traffic && !festival.race && !benchmark.running;
    fit();
  }

  function changed(): void {
    apply();
    remember(SETTINGS, settings);
  }

  function openMenu(): void {
    if (benchmark.running || menu.visible || raceHud.visible || yard.visible) return;
    map.hide();
    startSign.hide();
    resultSign.hide();
    menuButton.hidden = true;
    menu.open(festival.racing);
  }

  function closeMenu(): void {
    menu.hide();
    takeTheWheel();
  }

  function backToRoad(): void {
    if (festival.race) festival.rescue();
    else drive.backToRoad();
    arrived();
    closeMenu();
  }

  /** Cameras and land catch up with a car that was put somewhere else. */
  function arrived(): void {
    view.snap(drive.state);
    driver.snap();
    scene.arrive(drive.state);
    drive.traffic.clear();
    skills.reset();
    challenges.reset();
    hud.moved();
    scene.things.reset();
    recorder.start(drive.cars);
  }

  function openMap(): void {
    if (benchmark.running || map.visible || festival.race || yard.visible) return;
    startSign.hide();
    resultSign.hide();
    menu.hide();
    menuButton.hidden = true;
    map.open(stops(), drive.state, career.progress.credits);
  }

  /** Plays back the last race, or the last minute and a half on the road. */
  function openReplay(): void {
    if (benchmark.running || film || recorder.length < 2) return;
    const replay = new Replay(recorder.develop(), land);
    const obstacles: Obstacle[] = [];
    const free = (x: number, z: number) => {
      obstacles.length = 0;
      land.obstacles(x, z, 2.5, obstacles);
      return obstacles.length === 0;
    };
    const director = new Director(replay.length, (time, out) => replay.placeAt(time, out), (x, z, near) => land.at(x, z, near, spot).height, free);
    film = {
      replay, director,
      rivals: replay.cars.slice(1).map((car, i) => ({ ...replay.recording.cars[i + 1]!.look!, pose: car.state, going: car.vehicle.chassis.body.velocity, damage: car.vehicle.chassis.crash.damage })),
      passers: replay.passers.map((ghost) => ({ ...ghost.look, pose: ghost, going: ghost.velocity, left: 0, right: 0 })),
      wakes: replay.passers.map((ghost) => Object.assign(ghost, { halfWidth: 0.9, halfLength: 2.2, unpaved: false })),
    };
    startSign.hide();
    raceHud.putAside();
    menuButton.hidden = true;
    document.body.classList.add('photographing');
    scene.sweep();
    scene.things.show(props.at(replay.clock));
    tape.open(replay.length);
    cutTo();
  }

  function closeReplay(): void {
    if (!film) return;
    film = null;
    scene.things.show(null);
    tape.hide();
    document.body.classList.remove('photographing');
    scene.sweep();
    view.snap(drive.state);
    driver.snap();
    scene.arrive(drive.state);
    // After a race its results come back by themselves.
    if (!festival.race) takeTheWheel();
  }

  function jumpTo(time: number): void {
    if (!film) return;
    film.replay.seek(time);
    scene.things.show(props.at(film.replay.clock));
    for (const { vehicle } of film.replay.cars) vehicle.chassis.crash.damage.touches.length = 0;
    scene.sweep();
    cutTo();
  }

  /** Every camera starts anew. */
  function cutTo(): void {
    if (!film) return;
    view.snap(film.replay.me.state);
    driver.snap();
    photographer.reset(film.replay.me.vehicle.car.size);
  }

  /** Moves the film on, and everything in it that has a life of its own. */
  function roll(seconds: number): void {
    const { replay, director, wakes } = film!;
    const passed = tape.playing && !photo.visible ? seconds * tape.speed : 0;
    if (passed > 0) {
      replay.seek(replay.time + passed);
      scene.things.show(props.at(replay.clock), true);
      if (replay.time >= replay.length) tape.play(false);
    }
    const { me } = replay;
    const { state } = me;
    view.update(passed, state);
    driver.update(passed, state, { left: false, right: false });
    director.update(passed, replay.time, { position: state.position, heading: headingOf(state.orientation), speed: state.speed });
    if (tape.camera === 'around' && !photo.visible) photographer.update(state, me.vehicle.car.size);
    scene.advance(passed, state);
    scene.stir(passed, me, replay.cars.map(({ vehicle }) => vehicle.chassis), wakes.filter(({ here }) => here));
    tape.show(replay.time, replay.length);
  }

  /** Who listens to the film, unless it is the driver or whoever follows them. */
  function listener(dt: number): Ear | undefined {
    if (!film || tape.camera === 'inside' || tape.camera === 'behind') return undefined;
    const { position: at, target } = tape.camera === 'tv' ? film.director : photographer;
    const moved = { x: at.x - heard.x, z: at.z - heard.z };
    // A cut is not a journey.
    const still = Math.hypot(moved.x, moved.z) > 8 || dt <= 0;
    Object.assign(heard, { x: at.x, z: at.z });
    return { position: at, heading: Math.atan2(at.x - target.x, at.z - target.z), vx: still ? 0 : moved.x / dt, vz: still ? 0 : moved.z / dt };
  }
  const heard = { x: 0, z: 0 };

  function openPhoto(): void {
    if (benchmark.running || photo.visible || (!film && (reading() || signUp()))) return;
    tape.cover(true);
    menuButton.hidden = true;
    shot.hour = clock();
    shot.taking = false;
    document.body.classList.add('photographing');
    photographer.reset(star().vehicle.car.size);
    photo.open(shot.hour);
    scene.darkroom.restart();
  }

  function closePhoto(): void {
    if (!photo.visible) return;
    photo.hide();
    tape.cover(false);
    loadFilm('natural');
    push.value = 1;
    shot.taking = false;
    apply();
    if (film) return;
    document.body.classList.remove('photographing');
    takeTheWheel();
  }

  /** Another hour, for the photo only. */
  function turnBack(hour: number): void {
    shot.hour = lit = hour;
    scene.setMoment(hour, weather, true);
    photographer.version++;
  }

  function takePhoto(): void {
    shot.taking = true;
    scene.resize(canvas.clientWidth, canvas.clientHeight, 1, shot.pixels);
    scene.darkroom.restart();
  }

  /** One exposure after the other, until the picture is done. A change starts it over. */
  function develop(seconds: number): void {
    const { darkroom } = scene;
    if (photo.printed) return;
    const [right, up, ahead] = [Number(keys.isDown('right')) - Number(keys.isDown('left')), Number(keys.isDown('shiftUp')) - Number(keys.isDown('shiftDown')), Number(keys.isDown('go')) - Number(keys.isDown('brake'))];
    const { look, move } = player.pad;
    if (!shot.taking) {
      const pace = WALK * seconds;
      photographer.walk((right + move.x) * pace, up * pace, (ahead - move.y) * pace);
      if (look.x || look.y) photographer.turn(look.x * 14, look.y * 9);
    }
    photographer.update(star().state, star().vehicle.car.size);
    push.value = 2 ** photographer.settings.light;
    const now = `${photographer.version}`;
    if (now !== shot.of) darkroom.restart();
    shot.of = now;
    scene.expose(star(), photographer);
    photo.show();
    if (!shot.taking) return;
    photo.progress(darkroom.taken / darkroom.exposures);
    if (!darkroom.done) return;
    shot.taking = false;
    void darkroom.enlarge().then((print) =>
      print.toBlob((picture) => {
        if (picture && photo.visible) photo.finish(picture);
        fit();
      }),
    );
  }

  /** Where the car was before it came to the garage. */
  let before: { x: number; z: number; heading: number } | null = null;
  /** Seconds since the player asked to hear the engine. */
  let revving = Infinity;
  /** Counts the cars that were asked for, so that a slow one does not replace a later one. */
  let asked = 0;

  function openGarage(): void {
    if (benchmark.running || yard.visible || festival.race) return;
    for (const sign of [startSign, resultSign, menu, map]) sign.hide();
    menuButton.hidden = true;
    const { position, orientation } = drive.state;
    before = { x: position.x, z: position.z, heading: headingOf(orientation) };
    drive.autopilot = null;
    drive.placeAt(YARD);
    yard.open();
    show.reset();
    apply();
    arrived();
  }

  async function closeGarage(): Promise<void> {
    revving = Infinity;
    await standThere(garage.chosen.id, garage.chosen);
    yard.hide();
    if (before) drive.me.place(before.x, before.z, before.heading);
    apply();
    arrived();
    takeTheWheel();
  }

  /** Puts a car in front of the camera and the player in it: one of theirs as they built it, or one from the shop. */
  async function standThere(id: CarId, car: Owned | null): Promise<void> {
    const turn = ++asked;
    const offer = offerOf(id);
    const model = await loadCar(id);
    if (turn !== asked) return;
    scene.setCar(model, offer, car?.look ?? offer.look);
    sitIn(car ? garage.specOf(car) : offer.spec);
  }

  /** The same car with other parts, or another one. */
  function sitIn(spec: CarSpec): void {
    revving = Infinity;
    drive.change(spec);
    scene.setDials(spec);
    controls.car = hud.car = spec;
    sound.change(spec.engine.voice);
    apply();
  }

  function rebuilt(car: Owned): void {
    sitIn(garage.specOf(car));
  }

  /** Lets the engine sing in neutral while everything else stands still. */
  function showOff(seconds: number): void {
    const { me, vehicle } = drive;
    if (revving === 0) {
      vehicle.setMode('clutch');
      vehicle.startEngine();
    }
    for (let left = seconds; left > 1e-6; left -= 0.001) {
      revving += 0.001;
      const foot = SHOW_OFF.find(([until]) => revving < until)?.[1] ?? 0;
      Object.assign(me.inputs, { throttle: foot, brake: 1, steer: 0, clutch: 1, handbrake: 0 });
      me.step(0.001);
    }
    if (revving > SHOW_OFF.at(-1)![0]) {
      revving = Infinity;
      vehicle.setMode(settings.gearbox);
    }
  }

  function closeMap(): void {
    map.hide();
    takeTheWheel();
  }

  /** Everything the map offers. */
  function stops(): Stop[] {
    const races = festival.venues.map(({ spec, x, z, length, path }): Stop => {
      const known = career.progress.races[spec.id];
      const facts = [`${((length * spec.laps) / MILE).toFixed(1)} mi`, `${spec.field} cars`, `${spec.prize.toLocaleString('en-US')} credits to win`];
      if (known) facts.push(`Best: ${known.place === 1 ? 'won' : `place ${known.place}`}, ${clockTime(known.time)}`);
      return { id: spec.id, name: spec.name, kind: 'race', x, z, about: spec.about, facts, action: 'Race', path };
    });
    const places = SPOTS.map((spot): Stop => {
      const { road, s, lateral } = findSpot(land, spot);
      const { x, z } = road.offsetAt(s, lateral);
      return { id: spot.name, name: spot.name, kind: 'place', x, z, about: spot.about, facts: [], action: 'Drive from here' };
    });
    const stars = (value: number, marks: readonly [number, number, number], best: string) => (value > 0 ? [`Best: ${best}`, `${starsFor(value, marks)} of 3 stars`] : ['Not tried yet']);
    const drifts = challenges.zones.map(({ spec, road }): Stop => {
      const { x, z } = road.pointAt((spec.from + spec.to) / 2);
      const best = career.progress.drifts[spec.id] ?? 0;
      return { id: spec.id, name: spec.name, kind: 'drift', x, z, about: spec.about, facts: stars(best, spec.marks, `${Math.round(best).toLocaleString('en-US')} points`), action: 'Drive from here' };
    });
    const traps = challenges.traps.map(({ spec, road, s }): Stop => {
      const { x, z } = road.pointAt(s);
      const best = (career.progress.speeds[spec.id] ?? 0) / MPH;
      return { id: spec.id, name: spec.name, kind: 'speed', x, z, about: spec.about, facts: stars(best, spec.marks, `${Math.round(best)} mph`), action: 'Drive from here' };
    });
    return [...races, ...drifts, ...traps, ...places];
  }

  function startRace(id: string): void {
    for (const sign of [startSign, resultSign, menu, map]) sign.hide();
    drive.autopilot = null;
    drive.vehicle.startEngine();
    festival.start(id);
    hud.race = { path: festival.path!, others: drive.cars.slice(1) };
    apply();
    arrived();
    takeTheWheel();
  }

  /** Puts the results away, or the race, and lets the player roam. */
  function leaveRace(): void {
    festival.leave();
    recorder.start(drive.cars);
    hud.race = null;
    apply();
    takeTheWheel();
  }

  function giveUp(): void {
    menu.hide();
    leaveRace();
  }

  function goTo(stop: Stop): void {
    if (stop.kind === 'race') return startRace(stop.id);
    const spot = SPOTS.find(({ name }) => name === stop.id);
    const zone = challenges.zones.find(({ spec }) => spec.id === stop.id);
    const trap = challenges.traps.find(({ spec }) => spec.id === stop.id);
    if (spot) drive.placeAt(spot);
    if (zone) drive.place(zone.road, zone.spec.from - 90, laneOf(zone.road, 1));
    // Far enough away to get up to speed.
    if (trap) drive.place(trap.road, trap.road.wrap(trap.s - trap.spec.way * trap.spec.lead), laneOf(trap.road, trap.spec.way), 0, trap.spec.way);
    drive.vehicle.repair();
    arrived();
    closeMap();
  }

  keyboard.onPress('Escape', () => {
    if (benchmark.running) stopBenchmark();
    else if (raceHud.visible) leaveRace();
    else if (yard.visible) void closeGarage();
    else if (photo.visible) closePhoto();
    else if (film) closeReplay();
    else if (map.visible) closeMap();
    else if (menu.visible) closeMenu();
    else openMenu();
  });
  menuButton.addEventListener('click', openMenu);
  keys.onPress('map', () => (map.visible ? closeMap() : openMap()));
  player.pad.onPress(PAD.menu, () => (menu.visible ? closeMenu() : openMenu()));
  player.pad.onPress(PAD.view, () => (map.visible ? closeMap() : openMap()));
  // On signs the cross moves between buttons, A presses and B goes back.
  const onSign = (action: () => void) => () => void ((signUp() || reading()) && action());
  player.pad.onPress(PAD.a, onSign(() => (document.activeElement as HTMLElement | null)?.click()));
  player.pad.onPress(PAD.b, () => (photo.visible ? closePhoto() : yard.visible ? void closeGarage() : map.visible ? closeMap() : menu.visible ? closeMenu() : free(accept)()));
  player.pad.onPress(PAD.up, () => (signUp() || reading() ? moveFocus(-1) : openPhoto()));
  player.pad.onPress(PAD.down, onSign(() => moveFocus(1)));

  /** Keys for driving are dead while the menu is open, and while a measurement runs that they would spoil. */
  const free = (action: () => void) => () => void (benchmark.running || reading() || action());
  const onPress = (action: Action, act: () => void) => keys.onPress(action, free(act));
  const goInOrOut = () => {
    settings.inside = !settings.inside;
    changed();
  };
  onPress('view', goInOrOut);
  onPress('time', () => {
    const parts = Object.keys(HOURS) as DayPart[];
    settings.hour = HOURS[parts[(parts.indexOf(partOf(settings.hour)) + 1) % parts.length]!];
    changed();
  });
  onPress('road', backToRoad);
  keys.onPress('photo', () => (photo.visible ? closePhoto() : openPhoto()));
  keyboard.onPress('KeyH', () => photo.toggle());
  const accept = () => void (festival.offer && !signUp() && startRace(festival.offer.id));
  const turnDial = (by: 1 | -1) => () => {
    settings.radio = after(settings.radio, by);
    changed();
  };
  onPress('radio', turnDial(1));
  player.pad.onPress(PAD.east, free(turnDial(1)));
  player.pad.onPress(PAD.west, free(turnDial(-1)));
  onPress('join', accept);
  player.pad.onPress(PAD.y, free(goInOrOut));
  player.pad.onPress(PAD.x, free(backToRoad));
  player.pad.onPress(PAD.right, free(() => drive.vehicle.requestShift(1)));
  player.pad.onPress(PAD.left, free(() => drive.vehicle.requestShift(-1)));
  // Whoever wants to go wants the engine running.
  onPress('go', () => drive.vehicle.startEngine());
  onPress('shiftUp', () => drive.vehicle.requestShift(1));
  onPress('shiftDown', () => drive.vehicle.requestShift(-1));
  for (let gear = 0; gear <= 6; gear++) {
    keyboard.onPress(`Digit${gear}`, free(() => {
      if (settings.gearbox !== 'automatic') drive.vehicle.selectGear(gear);
    }));
  }

  /** The whole screen for the game, or back to the page. Esc then opens the menu, where the browser lets it. */
  const fullScreen = () => {
    if (document.fullscreenElement) return void document.exitFullscreen();
    const { keyboard: lock } = navigator as { keyboard?: { lock?(keys: string[]): Promise<void> } };
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(
      () => lock?.lock?.(['Escape']).catch(() => {}),
      () => void (wide.checked = false),
    );
  };
  const wide = byId<HTMLInputElement>('full-screen');
  wide.addEventListener('change', fullScreen);
  document.addEventListener('fullscreenchange', () => void (wide.checked = document.fullscreenElement !== null));
  keys.onPress('full', fullScreen);

  /** Where the pointer went down, to tell a click from a drag. */
  let pressed = { x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pressed = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!photo.visible || shot.taking || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 5) return;
    const cars = [{ position: star().state.position, halfLength: star().vehicle.car.size.halfLength }, ...others.map(({ pose }) => ({ position: pose.position, halfLength: 2.3 }))];
    photographer.focusOn(scene.distanceAt((event.offsetX / canvas.clientWidth) * 2 - 1, 1 - (event.offsetY / canvas.clientHeight) * 2, cars));
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    if (photo.visible) {
      if (!shot.taking) photographer.turn(event.movementX, event.movementY);
    } else if (film && tape.camera === 'around') photographer.turn(event.movementX, event.movementY);
    else if (yard.visible) show.turn(event.movementX, event.movementY);
    else driver.look(event.movementX, event.movementY);
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      if ((photo.visible && !shot.taking) || (film && tape.camera === 'around')) photographer.zoom(event.deltaY * 0.001);
      else if (yard.visible) show.zoom(event.deltaY * 0.001);
    },
    { passive: true },
  );
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(end, () => driver.letGo());

  // Browsers stay silent until the player has done something.
  for (const event of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(event, () => sound.wake(), { capture: true, passive: true });
  document.addEventListener('click', (event) => event.target instanceof HTMLButtonElement && sound.signal('tick'));

  /** Hides the signs and gives the player the car. */
  function takeTheWheel(): void {
    startSign.hide();
    resultSign.hide();
    menuButton.hidden = false;
    drive.autopilot = null;
    drive.vehicle.startEngine();
    canvas.focus();
  }

  function startBenchmark(): void {
    festival.leave();
    hud.race = null;
    startSign.hide();
    resultSign.hide();
    menu.hide();
    map.hide();
    menuButton.hidden = true;
    drive.vehicle.repair();
    // Always the same view, by day and in automatic, so that results can be compared.
    chosen = structuredClone(settings);
    const { keys, wheel, radio, volume } = chosen;
    Object.assign(settings, defaultSettings(), { keys, wheel, radio, volume });
    apply();
    const road = land.road(BENCHMARK.road);
    drive.place(road, BENCHMARK.start, BENCHMARK.lateral, BENCHMARK.speed);
    drive.autopilot = { road, lateral: BENCHMARK.lateral, speed: BENCHMARK.speed };
    arrived();
    benchmark.start();
    drive.traffic.active = false;
    fit();
    progress.hidden = false;
    canvas.focus();
  }

  function stopBenchmark(): void {
    if (!benchmark.running) return;
    benchmark.cancel();
    endBenchmark();
    startSign.show();
  }

  /** Gives the player back what the measurement took. */
  function endBenchmark(): void {
    Object.assign(settings, chosen);
    apply();
    fit();
    progress.hidden = true;
  }

  // A page in the background gets no frames, which would ruin the measurement.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopBenchmark();
  });

  const hint = byId('hint');
  let [hinted, hintLeft] = [0, 0];
  let last: number | undefined;
  let padLooked = false;
  function frame(now: number): void {
    const frameMs = last === undefined ? 0 : now - last;
    const seconds = Math.min(frameMs / 1000, LONGEST_FRAME);
    last = now;

    const parked = signUp();
    if (parked && !raceHud.visible && !reading() && (keys.isDown('go', 'brake', 'left', 'right', 'handbrake') || player.wantsToGo())) takeTheWheel();
    // The world stands still behind the menu.
    const passed = reading() ? 0 : seconds;
    const down = (action: Action) => !reading() && keys.isDown(action);
    if (menu.visible) menu.controls?.update(seconds);

    const inputs = controls.update(passed, player.read(!reading()), drive.state);
    const rewinding = passed > 0 && !parked && !benchmark.running && (!festival.race || festival.racing) && (down('rewind') || player.pad.holds(PAD.down));
    if (rewinding) {
      drive.rewind(passed * REWIND);
      scene.things.rewind(passed * REWIND);
      recorder.rewind(passed * REWIND);
      skills.reset();
      challenges.reset();
      view.snap(drive.state);
      hinted = HINTS;
    } else {
      scene.things.step(passed, [...drive.cars.map(({ vehicle }) => vehicle.chassis), ...drive.traffic.wrecks.map(({ chassis }) => chassis)], drive.state.position);
      drive.advance(passed, inputs);
      if (drive.stuck && !benchmark.running) backToRoad();
      view.update(passed, drive.state);
    }
    if (drive.state.hit > HARD && hintLeft <= 0 && hinted < HINTS && !parked) [hinted, hintLeft] = [hinted + 1, HINT_STAYS];
    hintLeft -= passed;
    hint.hidden = hintLeft <= 0 || rewinding || parked || reading();
    if (yard.visible) {
      if (revving < Infinity) showOff(seconds);
      Object.assign(show, { covered: yard.covers, aspect: canvas.clientWidth / Math.max(canvas.clientHeight, 1) });
      show.update(seconds, drive.state, drive.vehicle.car.size);
    }
    driver.update(passed, drive.state, { left: down('lookLeft'), right: down('lookRight') });
    if (settings.passing && !benchmark.running && festival.hour === null) settings.hour = (settings.hour + (passed * DAY_SPEED) / 3600) % 24;
    weather.step(passed, scene.sunshine);
    Object.assign(land.moisture, { wet: weather.wet, puddles: weather.puddles });
    lit = clock();
    scene.setMoment(lit, weather);
    if (film) roll(seconds);
    else scene.advance(passed, drive.state);
    if (passed > 0 && !rewinding && !parked) recorder.record(passed, drive.traffic.cars, festival.race ? RACE_FILM : ROAD_FILM);
    if (!rewinding && !film) scene.stir(passed, drive.me, [...drive.cars.map(({ vehicle }) => vehicle.chassis), ...drive.traffic.wrecks.map(({ chassis }) => chassis)], drive.traffic.cars);
    if (!benchmark.running && !film && !(startSign.visible || resultSign.visible)) festival.update(passed);
    const watching = !parked && !reading() && !benchmark.running;
    if (watching && !(festival.race && !festival.racing)) {
      skills.update(passed, drive.state, drive.traffic.cars);
      if (!festival.race) challenges.update(passed, drive.state);
    }
    challengeView.update(passed, drive.state);
    scoreHud.update(passed, skills, festival.race ? null : challenges.zone, !watching);
    hud.update(passed, drive.state, { outside: !settings.inside, quiet: parked || reading() || benchmark.running });
    if (player.pad.look.x || player.pad.look.y) driver.look(player.pad.look.x * 16, player.pad.look.y * 9);
    else if (padLooked) driver.letGo();
    padLooked = player.pad.look.x !== 0 || player.pad.look.y !== 0;

    rumble.update(seconds, player.onPad ? player.pad.device : null, drive.state, passed > 0 && !parked && !rewinding ? settings.rumble : 0);

    bells.update(festival.race);
    const from = listener(seconds);
    const { state: seenState, vehicle: seen } = star();
    sound.update(seconds, {
      state: seenState,
      spec: seen.car,
      under: seen.chassis.wheels.map(({ surface }) => surface.name),
      inside: film ? tape.camera === 'inside' : settings.inside && !yard.visible,
      night: scene.darkness,
      rain: weather.now.rain,
      wet: weather.wet,
      wind: weather.now.wind,
      bolt: weather.bolt,
      wipers: scene.wipers,
      others: cast.collect(film ? { cars: film.replay.cars, me: from ? null : film.replay.me, traffic: NOBODY } : drive),
      ...(from && { from }),
      pace: film ? tape.speed : 1,
      ...scene.heard(from?.position ?? seenState.position),
      horn: !film && !parked && (down('horn') || player.pad.holds(PAD.horn)),
      present: film ? Number(tape.playing && !photo.visible) : yard.visible && revving < Infinity ? 1 : reading() ? 0 : rewinding ? 0.4 : 1,
    });

    for (const { x, y, z } of scene.bangs()) sound.bang(x, y, z);
    for (const knock of scene.knocks()) {
      sound.knock(knock);
      if (knock.by === drive.vehicle.chassis && watching && !festival.race) skills.wreck(knock.mass);
    }
    scene.dance(passed, sound.beat);
    const { radio } = sound;
    scene.setRadio(radio && { station: radio.station.name, dial: radio.station.dial, song: radio.song.name, share: radio.at / radio.song.long });
    radioSign.update(seconds, settings.radio, radio, parked || reading() || benchmark.running);

    others.length = 0;
    others.push(...scene.parked);
    if (film) {
      others.push(...film.rivals, ...film.passers.filter((_, i) => film!.wakes[i]!.here));
      trafficDress.standing(others);
    } else {
      others.push(...festival.rivals);
      trafficDress.collect(passed, others);
    }
    const camera = () => {
      if (film) return { tv: film.director, behind: view, inside: driver, around: photographer }[tape.camera];
      return yard.visible ? show : settings.inside ? driver : view;
    };
    const draw = () => (photo.visible ? develop(seconds) : scene.render(star().state, camera()));
    if (overlay.visible || benchmark.running) {
      timeOnGpu(gpuTimer, draw, (ms) => {
        overlay.addGpuTime(ms);
        benchmark.addGpuTime(ms);
      });
    } else draw();

    const named = settings.names && festival.racing && !reading() && !film;
    nameTags.update(
      named
        ? festival.race!.runners.slice(1).map(({ name, place, car }) => {
            const { position: p } = car.state;
            return { name, place, spot: scene.spotOf(p.x, p.y + car.vehicle.car.size.height + 0.45, p.z) };
          })
        : [],
    );

    if (!benchmark.running && !parked && !reading() && picture.update(frameMs)) fit();
    const size = drawnSize(renderer);
    overlay.update(frameMs, { car: drive.state, stepsPerFrame: drive.clock.stepsLastFrame, backend, ...size });
    const result = benchmark.update(frameMs);
    if (benchmark.running) {
      progress.textContent = `Benchmark ${Math.round(benchmark.progress * 100)}%, press Esc to stop`;
    } else if (result) {
      endBenchmark();
      resultSign.show(result, { backend, ...size, graphicsCard: graphicsCardName() });
    }
  }

  // The car that the player drove last.
  if (mine.id !== 'coupe' && !options.has('hold')) scene.setCar(await loadCar(mine.id), offerOf(mine.id), mine.look);
  else scene.paint(mine.look);
  scene.setDials(first);

  if (options.has('hold')) {
    startSign.hide();
    Object.assign(window, { drivingSim: createTestHook(graphics, drive, view, driver, scene) });
    return;
  }

  // The car waits for its driver with the engine off.
  drive.vehicle.stopEngine();

  // Draw everything once before offering to drive, so the first moments are not spent compiling shaders. Each view needs
  // a browser frame of its own, or three.js skips it.
  driver.update(0, drive.state, { left: false, right: false });
  scene.advance(1, drive.state);
  for (const [hour, sky, eyes] of [[HOURS.afternoon, 'fair', view], [HOURS.night, 'storm', driver], [HOURS.afternoon, 'fair', driver]] as const) {
    weather.turn(sky, true);
    scene.setMoment(hour, weather, true);
    scene.advance(0.02, drive.state);
    scene.render(drive.state, eyes);
    await nextFrame();
    if (sky === 'storm') continue;
    scene.rehearse();
    await nextFrame();
  }
  scene.drawMirrors(driver);
  apply();
  startSign.ready(land.roads.reduce((sum, road) => sum + road.length, 0));
  await renderer.setAnimationLoop(frame);
  // For looking under the hood from the browser's console, and for tests/visual/play.mjs.
  Object.assign(window, { drivingSim: { state: drive.state, drive, benchmark, driver, picture, settings, festival, career, challenges, skills, sound, garage, yard, weather, scene, shot, tape, film: () => film, recorder } });
}

start().catch((error: unknown) => {
  console.error(error);
  if (error instanceof GraphicsUnavailableError) {
    showTrouble(
      'No 3D graphics',
      'This browser cannot draw 3D here. Turn on hardware acceleration in its settings, or open the page in a current version of Chrome, Edge, Firefox or Safari.',
    );
  } else {
    showTrouble('Loading stopped', 'Part of the game did not arrive. Check the connection, then reload.');
  }
});
