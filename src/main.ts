import '@fontsource-variable/overpass';
import { GPUTimer } from 'three/webgpu';
import { coupe } from '../cars/coupe';
import { Drive } from './core/drive';
import { nextFrame } from './core/next-frame';
import { DriverControls } from './input/driver-controls';
import { Keyboard } from './input/keyboard';
import { SHIFT_MODES } from './sim/gearbox';
import { loadAssets } from './render/assets';
import { ChaseCamera } from './render/chase-camera';
import { DriverCamera } from './render/driver-camera';
import { PictureScale } from './render/picture-scale';
import { GraphicsUnavailableError, createGraphics, drawnSize, graphicsCardName, timeOnGpu } from './render/renderer';
import { GameScene } from './render/scene';
import { Benchmark } from './ui/benchmark';
import { DebugOverlay } from './ui/debug-overlay';
import { byId } from './ui/dom';
import { ResultSign, StartSign, showTrouble } from './ui/signs';
import { createTestHook } from './test-hook';
import './ui/ui.css';
import { createHighway } from './world/highway';

/** The benchmark covers the end of the main straight and the first bend at 130 mph. */
const BENCHMARK_START = 2800;
const BENCHMARK_SPEED = 58;
const BENCHMARK_LANE = 2;

/** The longest frame the car, camera and controls react to. After a stall they carry on instead of catching up. */
const LONGEST_FRAME = 0.1;

const DRIVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'];

async function start(): Promise<void> {
  const canvas = byId<HTMLCanvasElement>('view');
  const options = new URLSearchParams(location.search);

  const startSign = new StartSign(takeTheWheel, startBenchmark);
  const resultSign = new ResultSign(takeTheWheel, startBenchmark);
  const overlay = new DebugOverlay();
  const benchmark = new Benchmark();
  const progress = byId('progress');

  const graphics = await createGraphics(canvas, options.has('webgl'));
  const { renderer, backend } = graphics;
  renderer.onDeviceLost = () => {
    void renderer.setAnimationLoop(null);
    showTrouble('Graphics stopped', 'The graphics driver restarted, so the picture is gone. Reload to keep driving.');
  };
  const assets = await loadAssets(renderer.getMaxAnisotropy(), (share) => startSign.loading(share));

  const drive = new Drive(createHighway(), coupe);
  const view = new ChaseCamera();
  view.snap(drive.state);
  const scene = new GameScene(graphics, assets, drive.highway);
  const driver = new DriverCamera(scene.driverEye);
  let inside = true;
  const gpuTimer = new GPUTimer(renderer);

  const picture = new PictureScale();
  const fit = () => scene.resize(canvas.clientWidth, canvas.clientHeight, benchmark.running ? 1 : picture.value);
  new ResizeObserver(fit).observe(canvas);
  fit();

  const keyboard = new Keyboard(window);
  const controls = new DriverControls(coupe);
  keyboard.onPress('Backquote', () => overlay.toggle());
  keyboard.onPress('Escape', stopBenchmark);
  /** Keys that would spoil a measurement are dead while one runs. */
  const onPress = (code: string, action: () => void) => keyboard.onPress(code, () => void (benchmark.running || action()));
  onPress('KeyR', () => {
    drive.backToRoad();
    view.snap(drive.state);
    driver.snap();
  });
  onPress('KeyC', () => (inside = !inside));
  let [night, headlights] = [false, true];
  const setNight = (yes: boolean) => scene.setNight((night = yes));
  onPress('KeyT', () => setNight(!night));
  onPress('KeyH', () => scene.setHeadlights((headlights = !headlights)));

  const { vehicle } = drive;
  onPress('KeyE', () => vehicle.requestShift(1));
  onPress('KeyQ', () => vehicle.requestShift(-1));
  onPress('KeyM', () => vehicle.setMode(SHIFT_MODES[(SHIFT_MODES.indexOf(drive.state.mode) + 1) % SHIFT_MODES.length]!));
  onPress('KeyI', () => vehicle.toggleIgnition());
  for (let gear = 0; gear <= 6; gear++) {
    onPress(`Digit${gear}`, () => {
      if (drive.state.mode !== 'automatic') vehicle.selectGear(gear);
    });
  }

  // Seat and view: up and down, closer and back, wider and narrower.
  const seat = (height: number, reach: number, fov: number) => () => driver.adjust({ height, reach, fov });
  onPress('PageUp', seat(0.01, 0, 0));
  onPress('PageDown', seat(-0.01, 0, 0));
  onPress('Home', seat(0, -0.02, 0));
  onPress('End', seat(0, 0.02, 0));
  onPress('Minus', seat(0, 0, 2));
  onPress('Equal', seat(0, 0, -2));

  canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId));
  canvas.addEventListener('pointermove', (event) => {
    if (canvas.hasPointerCapture(event.pointerId)) driver.look(event.movementX, event.movementY);
  });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(end, () => driver.letGo());

  /** Hides the signs and gives the player the car. */
  function takeTheWheel(): void {
    startSign.hide();
    resultSign.hide();
    drive.autopilot = null;
    canvas.focus();
  }

  function startBenchmark(): void {
    startSign.hide();
    resultSign.hide();
    drive.place(BENCHMARK_START, BENCHMARK_LANE, BENCHMARK_SPEED);
    drive.autopilot = { lane: BENCHMARK_LANE, speed: BENCHMARK_SPEED };
    view.snap(drive.state);
    benchmark.start();
    // Always the same view, by day and at full size, so that results can be compared.
    inside = true;
    setNight(false);
    fit();
    progress.hidden = false;
    canvas.focus();
  }

  function stopBenchmark(): void {
    if (!benchmark.running) return;
    benchmark.cancel();
    fit();
    progress.hidden = true;
    startSign.show();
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

    const inputs = controls.update(
      seconds,
      {
        forward: keyboard.isDown('KeyW', 'ArrowUp'),
        back: keyboard.isDown('KeyS', 'ArrowDown'),
        left: keyboard.isDown('KeyA', 'ArrowLeft'),
        right: keyboard.isDown('KeyD', 'ArrowRight'),
        clutch: keyboard.isDown('ShiftLeft', 'ShiftRight'),
      },
      drive.state.speed,
    );
    drive.advance(seconds, inputs);
    view.update(seconds, drive.state);
    driver.update(seconds, drive.state, { left: keyboard.isDown('KeyZ'), right: keyboard.isDown('KeyX') });
    scene.advance(seconds, drive.state);

    const draw = () => scene.render(drive.state, inside ? driver : view);
    if (overlay.visible || benchmark.running) {
      timeOnGpu(gpuTimer, draw, (ms) => {
        overlay.addGpuTime(ms);
        benchmark.addGpuTime(ms);
      });
    } else draw();

    if (!benchmark.running && !signUp && picture.update(frameMs)) fit();
    const size = drawnSize(renderer);
    overlay.update(frameMs, { car: drive.state, stepsPerFrame: drive.clock.stepsLastFrame, backend, ...size });
    const result = benchmark.update(frameMs);
    if (benchmark.running) {
      progress.textContent = `Benchmark ${Math.round(benchmark.progress * 100)}%, press Esc to stop`;
    } else if (result) {
      progress.hidden = true;
      fit();
      resultSign.show(result, { backend, ...size, graphicsCard: graphicsCardName() });
    }
  }

  if (options.has('hold')) {
    startSign.hide();
    Object.assign(window, { drivingSim: createTestHook(graphics, drive, view, driver, scene) });
    return;
  }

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
  overlay.toggle(true);
  startSign.ready(drive.highway.length);
  await renderer.setAnimationLoop(frame);
  // For looking under the hood from the browser's console, and for tests/visual/play.mjs.
  Object.assign(window, { drivingSim: { state: drive.state, benchmark, driver, picture, seen: () => ({ inside, night, headlights }) } });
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
