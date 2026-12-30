import '@fontsource-variable/overpass';
import { GPUTimer } from 'three/webgpu';
import { coupe } from '../cars/coupe';
import { Drive } from './core/drive';
import { MILE } from './core/math';
import { nextFrame } from './core/next-frame';
import { DriverControls } from './input/driver-controls';
import { createGroundPoint } from './sim/ground';
import { Keyboard } from './input/keyboard';
import { PAD } from './input/gamepad';
import { DRIVE_KEYS, GO_KEYS, PlayerInput } from './input/player-input';
import { loadAssets } from './render/assets';
import { ChaseCamera } from './render/chase-camera';
import { DriverCamera } from './render/driver-camera';
import { PictureScale } from './render/picture-scale';
import { GraphicsUnavailableError, createGraphics, drawnSize, graphicsCardName, timeOnGpu } from './render/renderer';
import { GameScene } from './render/scene';
import { Benchmark } from './ui/benchmark';
import { Career, clockTime, newProgress } from './race/career';
import { Festival } from './race/festival';
import { DebugOverlay } from './ui/debug-overlay';
import { byId, moveFocus } from './ui/dom';
import { Hud } from './ui/hud';
import { MapScreen, type Stop } from './ui/map-screen';
import { Menu, defaultSettings } from './ui/menu';
import { PaperMap } from './ui/paper-map';
import { RaceHud } from './ui/race-hud';
import { recall, remember } from './ui/remember';
import { ResultSign, StartSign, showTrouble } from './ui/signs';
import { createTestHook } from './test-hook';
import './ui/ui.css';
import { Land } from './world/island/land';
import { findSpot, SPOTS } from './world/island/spots';

/** The benchmark comes into the harbor along the coast, in the right lane, as fast as the bends allow. */
const BENCHMARK = { road: 'Ring Road', start: 20_000, lateral: 1.85, speed: 38 };

/** The longest frame the car, camera and controls react to. After a stall they carry on instead of catching up. */
const LONGEST_FRAME = 0.1;

/** Under this name the browser keeps the player's settings. */
const SETTINGS = 'vesper-settings';
/** And under this one what they have achieved. */
const PROGRESS = 'vesper-progress';

async function start(): Promise<void> {
  const canvas = byId<HTMLCanvasElement>('view');
  const options = new URLSearchParams(location.search);

  const startSign = new StartSign(takeTheWheel, openMap, startBenchmark);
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
  const drive = new Drive(land, coupe);
  const scene = new GameScene(graphics, assets, land);
  const spot = createGroundPoint();
  const view = new ChaseCamera((x, z, near) => land.at(x, z, near, spot).height);
  view.snap(drive.state);
  scene.arrive(drive.state);
  const driver = new DriverCamera(scene.driverEye);
  const { vehicle } = drive;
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
  const player = new PlayerInput(keyboard);
  const controls = new DriverControls(coupe);
  const menu = new Menu(settings, { change: changed, close: closeMenu, backToRoad, map: openMap, benchmark: startBenchmark, giveUp });
  const paper = new PaperMap(land);
  const map = new MapScreen(paper, { go: goTo, close: closeMap });
  const hud = new Hud(paper, land, coupe);
  const career = new Career(recall(PROGRESS, newProgress()), (progress) => remember(PROGRESS, progress));
  const raceHud = new RaceHud({ again: () => festival.race && startRace(festival.race.spec.id), done: leaveRace });
  const festival = new Festival(drive, scene, raceHud, career, coupe, () => settings);
  /** Nothing moves while the player reads. */
  const reading = () => menu.visible || map.visible;
  const signUp = () => startSign.visible || resultSign.visible || raceHud.visible;

  /** Makes the game match the settings, whoever changed them. */
  function apply(): void {
    scene.setNight(festival.night ?? settings.night);
    vehicle.setMode(settings.gearbox);
    Object.assign(vehicle.aids, { antiLock: settings.help !== 'none', traction: settings.help === 'full', stability: settings.help === 'full' });
    controls.helping = settings.help !== 'none';
    driver.sit(settings.seat);
    overlay.toggle(settings.readout);
    fit();
  }

  function changed(): void {
    apply();
    remember(SETTINGS, settings);
  }

  function openMenu(): void {
    if (benchmark.running || menu.visible || raceHud.visible) return;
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
  }

  function openMap(): void {
    if (benchmark.running || map.visible || festival.race) return;
    startSign.hide();
    resultSign.hide();
    menu.hide();
    menuButton.hidden = true;
    map.open(stops(), drive.state, career.progress.credits);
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
    return [...races, ...places];
  }

  function startRace(id: string): void {
    for (const sign of [startSign, resultSign, menu, map]) sign.hide();
    drive.autopilot = null;
    vehicle.startEngine();
    festival.start(id);
    hud.race = { path: festival.path!, others: drive.cars.slice(1) };
    apply();
    arrived();
    takeTheWheel();
  }

  /** Puts the results away, or the race, and lets the player roam. */
  function leaveRace(): void {
    festival.leave();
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
    if (spot) drive.placeAt(spot);
    vehicle.repair();
    arrived();
    closeMap();
  }

  keyboard.onPress('Escape', () => {
    if (benchmark.running) stopBenchmark();
    else if (raceHud.visible) leaveRace();
    else if (map.visible) closeMap();
    else if (menu.visible) closeMenu();
    else openMenu();
  });
  menuButton.addEventListener('click', openMenu);
  keyboard.onPress('KeyM', () => (map.visible ? closeMap() : openMap()));
  player.pad.onPress(PAD.menu, () => (menu.visible ? closeMenu() : openMenu()));
  player.pad.onPress(PAD.view, () => (map.visible ? closeMap() : openMap()));
  // On signs the cross moves between buttons, A presses and B goes back.
  const onSign = (action: () => void) => () => void ((signUp() || reading()) && action());
  player.pad.onPress(PAD.a, onSign(() => (document.activeElement as HTMLElement | null)?.click()));
  player.pad.onPress(PAD.b, () => (map.visible ? closeMap() : menu.visible ? closeMenu() : free(accept)()));
  player.pad.onPress(PAD.up, onSign(() => moveFocus(-1)));
  player.pad.onPress(PAD.down, onSign(() => moveFocus(1)));

  /** Keys for driving are dead while the menu is open, and while a measurement runs that they would spoil. */
  const free = (action: () => void) => () => void (benchmark.running || reading() || action());
  const onPress = (code: string, action: () => void) => keyboard.onPress(code, free(action));
  const flip = (name: 'night' | 'inside') => () => {
    settings[name] = !settings[name];
    changed();
  };
  onPress('KeyC', flip('inside'));
  onPress('KeyT', flip('night'));
  onPress('KeyR', backToRoad);
  const accept = () => void (festival.offer && !signUp() && startRace(festival.offer.id));
  onPress('Enter', accept);
  player.pad.onPress(PAD.y, free(flip('inside')));
  player.pad.onPress(PAD.x, free(backToRoad));
  player.pad.onPress(PAD.right, free(() => vehicle.requestShift(1)));
  player.pad.onPress(PAD.left, free(() => vehicle.requestShift(-1)));
  // Whoever wants to go wants the engine running.
  for (const code of GO_KEYS) onPress(code, () => vehicle.startEngine());
  onPress('KeyE', () => vehicle.requestShift(1));
  onPress('KeyQ', () => vehicle.requestShift(-1));
  for (let gear = 0; gear <= 6; gear++) {
    onPress(`Digit${gear}`, () => {
      if (settings.gearbox !== 'automatic') vehicle.selectGear(gear);
    });
  }

  canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId));
  canvas.addEventListener('pointermove', (event) => {
    if (canvas.hasPointerCapture(event.pointerId)) driver.look(event.movementX, event.movementY);
  });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(end, () => driver.letGo());

  /** Hides the signs and gives the player the car. */
  function takeTheWheel(): void {
    startSign.hide();
    resultSign.hide();
    menuButton.hidden = false;
    drive.autopilot = null;
    vehicle.startEngine();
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
    vehicle.repair();
    // Always the same view, by day and in automatic, so that results can be compared.
    chosen = structuredClone(settings);
    Object.assign(settings, defaultSettings());
    apply();
    const road = land.road(BENCHMARK.road);
    drive.place(road, BENCHMARK.start, BENCHMARK.lateral, BENCHMARK.speed);
    drive.autopilot = { road, lateral: BENCHMARK.lateral, speed: BENCHMARK.speed };
    arrived();
    benchmark.start();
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

  let last: number | undefined;
  let padLooked = false;
  function frame(now: number): void {
    const frameMs = last === undefined ? 0 : now - last;
    const seconds = Math.min(frameMs / 1000, LONGEST_FRAME);
    last = now;

    const parked = signUp();
    if (parked && !raceHud.visible && !reading() && (keyboard.isDown(...DRIVE_KEYS) || player.wantsToGo())) takeTheWheel();
    // The world stands still behind the menu.
    const passed = reading() ? 0 : seconds;
    const down = (...codes: string[]) => !reading() && keyboard.isDown(...codes);

    const inputs = controls.update(passed, player.read(!reading()), drive.state);
    drive.advance(passed, inputs);
    if (drive.stuck && !benchmark.running) backToRoad();
    view.update(passed, drive.state);
    driver.update(passed, drive.state, { left: down('KeyZ'), right: down('KeyX') });
    scene.advance(passed, drive.state);
    if (!benchmark.running && !(startSign.visible || resultSign.visible)) festival.update(passed);
    hud.update(passed, drive.state, { outside: !settings.inside, quiet: parked || reading() || benchmark.running });
    if (player.pad.look.x || player.pad.look.y) driver.look(player.pad.look.x * 16, player.pad.look.y * 9);
    else if (padLooked) driver.letGo();
    padLooked = player.pad.look.x !== 0 || player.pad.look.y !== 0;

    const draw = () => scene.render(drive.state, settings.inside ? driver : view);
    if (overlay.visible || benchmark.running) {
      timeOnGpu(gpuTimer, draw, (ms) => {
        overlay.addGpuTime(ms);
        benchmark.addGpuTime(ms);
      });
    } else draw();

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

  if (options.has('hold')) {
    startSign.hide();
    Object.assign(window, { drivingSim: createTestHook(graphics, drive, view, driver, scene) });
    return;
  }

  // The car waits for its driver with the engine off.
  vehicle.stopEngine();

  // Draw everything once before offering to drive, so the first moments are not spent compiling shaders. Each view needs
  // a browser frame of its own, or three.js skips it.
  driver.update(0, drive.state, { left: false, right: false });
  scene.advance(1, drive.state);
  for (const [dark, eyes] of [[false, view], [true, driver], [false, driver]] as const) {
    scene.setNight(dark);
    scene.render(drive.state, eyes);
    await nextFrame();
  }
  scene.drawMirrors(driver);
  apply();
  startSign.ready(land.roads.reduce((sum, road) => sum + road.length, 0));
  await renderer.setAnimationLoop(frame);
  // For looking under the hood from the browser's console, and for tests/visual/play.mjs.
  Object.assign(window, { drivingSim: { state: drive.state, drive, benchmark, driver, picture, settings, festival, career } });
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
