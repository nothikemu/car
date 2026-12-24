import { coupe } from '../cars/coupe';
import { Drive } from './core/drive';
import { createTestHook } from './core/test-hook';
import { DriverControls } from './input/driver-controls';
import { Keyboard } from './input/keyboard';
import { loadAssets } from './render/assets';
import { ChaseCamera } from './render/chase-camera';
import { createGraphics } from './render/renderer';
import { GameScene } from './render/scene';
import { createHighway } from './world/highway';

async function start(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
  const options = new URLSearchParams(location.search);

  const graphics = await createGraphics(canvas, options.has('webgl'));
  const assets = await loadAssets(graphics.renderer.getMaxAnisotropy(), () => {});

  const drive = new Drive(createHighway(), coupe);
  const view = new ChaseCamera();
  view.snap(drive.state);
  const scene = new GameScene(graphics, assets, drive.highway);

  const fit = () => scene.resize(canvas.clientWidth, canvas.clientHeight);
  new ResizeObserver(fit).observe(canvas);
  fit();

  const keyboard = new Keyboard(window);
  const controls = new DriverControls(coupe);
  keyboard.onPress('KeyR', () => {
    drive.backToRoad();
    view.snap(drive.state);
  });

  let last: number | undefined;
  const frame = (now: number) => {
    const seconds = last === undefined ? 0 : (now - last) / 1000;
    last = now;
    const inputs = controls.update(
      seconds,
      {
        forward: keyboard.isDown('KeyW', 'ArrowUp'),
        back: keyboard.isDown('KeyS', 'ArrowDown'),
        left: keyboard.isDown('KeyA', 'ArrowLeft'),
        right: keyboard.isDown('KeyD', 'ArrowRight'),
      },
      drive.state.speed,
    );
    drive.advance(seconds, inputs);
    view.update(seconds, drive.state);
    scene.render(drive.state, view);
  };

  if (options.has('hold')) Object.assign(window, { drivingSim: createTestHook(graphics, drive, view, scene) });
  else await graphics.renderer.setAnimationLoop(frame);
}

void start();
