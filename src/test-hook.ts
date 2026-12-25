import { RenderTarget, UnsignedByteType, Vector2 } from 'three/webgpu';
import type { ChaseCamera } from './render/chase-camera';
import type { DriverCamera } from './render/driver-camera';
import type { Graphics } from './render/renderer';
import type { GameScene } from './render/scene';
import { createDriverInputs, type DriverInputs } from './sim/driver-inputs';
import type { Drive } from './core/drive';
import { nextFrame } from './core/next-frame';
import { DriverControls, createWishes, type Wishes } from './input/driver-controls';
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
    drive,
    view,
    /** On a road by its name: meters along it (or a share of it below 1), meters right of its middle, m/s, and which way. */
    place(name: string, at: number, lateral: number, speed: number, way: 1 | -1 = 1) {
      const road = drive.land.road(name);
      drive.place(road, at < 1 ? at * road.length : at, lateral * way, speed, way);
      view.snap(drive.state);
      driver.snap();
      scene.arrive(drive.state);
    },
    /** Runs the car and camera without drawing. Pass inputs, or `auto` for the autopilot. */
    run(seconds: number, inputs: Partial<DriverInputs> | 'auto') {
      const { x, z } = drive.state.position;
      const hit = drive.land.nearestRoad(x, z);
      drive.autopilot = inputs === 'auto' && hit ? { road: hit.road, lateral: hit.lateral, speed: drive.state.speed } : null;
      const player = { ...createDriverInputs(), ...(inputs === 'auto' ? {} : inputs) };
      for (let t = 0; t < seconds; t += 1 / 60) {
        drive.advance(1 / 60, player);
        view.update(1 / 60, drive.state);
        driver.update(1 / 60, drive.state, look);
        scene.advance(1 / 60, drive.state);
      }
    },
    /** The same with keys or a stick, as a player would drive. */
    play(seconds: number, wishes: Partial<Wishes>) {
      drive.autopilot = null;
      const held = { ...createWishes(), ...wishes };
      for (let t = 0; t < seconds - 1e-6; t += 1 / 60) {
        drive.advance(1 / 60, controls.update(1 / 60, held, drive.state));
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
