import { RenderTarget, UnsignedByteType, Vector2 } from 'three/webgpu';
import type { ChaseCamera } from './render/chase-camera';
import type { DriverCamera } from './render/driver-camera';
import type { Graphics } from './render/renderer';
import type { GameScene } from './render/scene';
import type { DriverInputs } from './sim/driver-inputs';
import type { Drive } from './core/drive';
import { nextFrame } from './core/next-frame';
import { DriverControls, type DriveKeys } from './input/driver-controls';
import { coupe } from '../cars/coupe';

/** Lets automated checks put the car somewhere, run it, and take a picture. Used by tests/visual/capture.mjs. */
export function createTestHook(graphics: Graphics, drive: Drive, view: ChaseCamera, driver: DriverCamera, scene: GameScene) {
  let inside = true;
  const look = { left: false, right: false };
  const controls = new DriverControls(coupe);
  return {
    look,
    driver,
    vehicle: drive.vehicle,
    night(yes: boolean) {
      scene.setNight(yes);
    },
    /** Looks from the driver's seat, or from behind the car. */
    sit(yes: boolean) {
      inside = yes;
    },
    backend: graphics.backend,
    renderer: graphics.renderer,
    scene,
    get state() {
      return drive.state;
    },
    place(s: number, lane: number, speed: number) {
      drive.place(s, lane, speed);
      view.snap(drive.state);
      driver.snap();
    },
    /** Runs the car and camera without drawing. Pass inputs, or `auto` for the autopilot. */
    run(seconds: number, inputs: DriverInputs | 'auto') {
      drive.autopilot = inputs === 'auto' ? { lane: 2, speed: drive.state.speed } : null;
      const player = inputs === 'auto' ? { throttle: 0, brake: 0, steer: 0, clutch: 0 } : inputs;
      for (let t = 0; t < seconds; t += 1 / 60) {
        drive.advance(1 / 60, player);
        view.update(1 / 60, drive.state);
        driver.update(1 / 60, drive.state, look);
        scene.advance(1 / 60, drive.state);
      }
    },
    /** The same with keys held down, as a player would drive. */
    play(seconds: number, keys: Partial<DriveKeys>) {
      drive.autopilot = null;
      const held = { forward: false, back: false, left: false, right: false, clutch: false, ...keys };
      for (let t = 0; t < seconds - 1e-6; t += 1 / 60) {
        drive.advance(1 / 60, controls.update(1 / 60, held, drive.state.speed));
        view.update(1 / 60, drive.state);
        driver.update(1 / 60, drive.state, look);
        scene.advance(1 / 60, drive.state);
      }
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
