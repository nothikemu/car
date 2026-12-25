import '@fontsource-variable/overpass';
import { GPUTimer } from 'three/webgpu';
import { coupe } from '../cars/coupe';
import { Drive } from './core/drive';
import { nextFrame } from './core/next-frame';
import { DriverControls } from './input/driver-controls';
import { createGroundPoint } from './sim/ground';
import { Keyboard } from './input/keyboard';
import { DRIVE_KEYS, GO_KEYS, PlayerInput } from './input/player-input';
import { loadAssets } from './render/assets';
import { ChaseCamera } from './render/chase-camera';
import { DriverCamera } from './render/driver-camera';
import { PictureScale } from './render/picture-scale';
import { GraphicsUnavailableError, createGraphics, drawnSize, graphicsCardName, timeOnGpu } from './render/renderer';
import { GameScene } from './render/scene';
import { Benchmark } from './ui/benchmark';
import { DebugOverlay } from './ui/debug-overlay';
import { byId } from './ui/dom';
import { Menu, defaultSettings } from './ui/menu';
import { ResultSign, StartSign, showTrouble } from './ui/signs';
import { createTestHook } from './test-hook';
import './ui/ui.css';
import { Land } from './world/island/land';

/** The benchmark comes into the harbor along the coast, in the right lane, as fast as the bends allow. */
const BENCHMARK = { road: 'Ring Road', start: 20_000, lateral: 1.85, speed: 38 };

/** The longest frame the car, camera and controls react to. After a stall they carry on instead of catching up. */
const LONGEST_FRAME = 0.1;

async function start(): Promise<void> {
  const canvas = byId<HTMLCanvasElement>('view');
  const options = new URLSearchParams(location.search);

  const startSign = new StartSign(takeTheWheel, startBenchmark);
  const resultSign = new ResultSign(takeTheWheel, startBenchmark);
  const overlay = new DebugOverlay();
  const benchmark = new Benchmark();
  const progress = byId('progress');
  const menuButton = byId('menu-button');
  const settings = defaultSettings();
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
    const wanted = benchmark.running ? 'high' : picture.detail;
    if (wanted !== detail) scene.setDetail((detail = wanted));
  };
  new ResizeObserver(fit).observe(canvas);
  fit();

  const keyboard = new Keyboard(window);
  const player = new PlayerInput(keyboard);
  const controls = new DriverControls(coupe);
  const menu = new Menu(settings, { change: apply, close: closeMenu, backToRoad, benchmark: startBenchmark });

  /** Makes the game match the settings, whoever changed them. */
  function apply(): void {
    scene.setNight(settings.night);
    vehicle.setMode(settings.gearbox);
    driver.sit(settings.seat);
    overlay.toggle(settings.readout);
  }

  function openMenu(): void {
    if (benchmark.running || menu.visible) return;
    startSign.hide();
    resultSign.hide();
    menuButton.hidden = true;
    menu.open();
  }

  function closeMenu(): void {
    menu.hide();
    takeTheWheel();
  }

  function backToRoad(): void {
    drive.backToRoad();
    view.snap(drive.state);
    driver.snap();
    scene.arrive(drive.state);
    closeMenu();
  }

  keyboard.onPress('Escape', () => {
    if (benchmark.running) stopBenchmark();
    else if (menu.visible) closeMenu();
    else openMenu();
  });
  menuButton.addEventListener('click', openMenu);

  /** Keys for driving are dead while the menu is open, and while a measurement runs that they would spoil. */
  const onPress = (code: string, action: () => void) => keyboard.onPress(code, () => void (benchmark.running || menu.visible || action()));
  const flip = (name: 'night' | 'inside') => () => {
    settings[name] = !settings[name];
    apply();
  };
  onPress('KeyC', flip('inside'));
  onPress('KeyT', flip('night'));
  onPress('KeyR', backToRoad);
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
    startSign.hide();
    resultSign.hide();
    menu.hide();
    menuButton.hidden = true;
    vehicle.repair();
    // Always the same view, by day and in automatic, so that results can be compared.
    chosen = structuredClone(settings);
    Object.assign(settings, defaultSettings());
    apply();
    const road = land.road(BENCHMARK.road);
    drive.place(road, BENCHMARK.start, BENCHMARK.lateral, BENCHMARK.speed);
    drive.autopilot = { road, lateral: BENCHMARK.lateral, speed: BENCHMARK.speed };
    view.snap(drive.state);
    scene.arrive(drive.state);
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
  function frame(now: number): void {
    const frameMs = last === undefined ? 0 : now - last;
    const seconds = Math.min(frameMs / 1000, LONGEST_FRAME);
    last = now;

    const signUp = startSign.visible || resultSign.visible;
    if (signUp && keyboard.isDown(...DRIVE_KEYS)) takeTheWheel();
    // The world stands still behind the menu.
    const passed = menu.visible ? 0 : seconds;
    const down = (...codes: string[]) => !menu.visible && keyboard.isDown(...codes);

    const inputs = controls.update(passed, player.read(!menu.visible), drive.state);
    drive.advance(passed, inputs);
    if (drive.stuck && !benchmark.running) backToRoad();
    view.update(passed, drive.state);
    driver.update(passed, drive.state, { left: down('KeyZ'), right: down('KeyX') });
    scene.advance(passed, drive.state);

    const draw = () => scene.render(drive.state, settings.inside ? driver : view);
    if (overlay.visible || benchmark.running) {
      timeOnGpu(gpuTimer, draw, (ms) => {
        overlay.addGpuTime(ms);
        benchmark.addGpuTime(ms);
      });
    } else draw();

    if (!benchmark.running && !signUp && !menu.visible && picture.update(frameMs)) fit();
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
  startSign.ready(land.roads.reduce((sum, road) => sum + road.length, 0));
  await renderer.setAnimationLoop(frame);
  // For looking under the hood from the browser's console, and for tests/visual/play.mjs.
  Object.assign(window, { drivingSim: { state: drive.state, benchmark, driver, picture, settings } });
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
