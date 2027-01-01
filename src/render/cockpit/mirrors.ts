import { HalfFloatType, MeshBasicNodeMaterial, PerspectiveCamera, RenderTarget, Vector3, type Camera, type Node, type Object3D, type Scene, type WebGPURenderer } from 'three/webgpu';
import { dot, normalView, output, positionViewDirection, pow, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { INSIDE, type CabinLight } from './light';
import { mirrorView, type MirrorView } from './mirror-view';
import type { CockpitModel, MirrorName } from './model';

/** Things on this layer show in the mirrors: the back of the cabin. The outside world is on layer 0. */
export const REAR_LAYER = 4;

/** Picture size, and how much more than a flat mirror each one shows. The far door's mirror bulges the most. */
const PANES: Record<MirrorName, { width: number; height: number; bulge: number }> = {
  mirror_center: { width: 768, height: 208, bulge: 1 },
  mirror_left: { width: 400, height: 212, bulge: 1.35 },
  mirror_right: { width: 400, height: 212, bulge: 1.9 },
};

/** One picture is drawn per frame, in this order. The center mirror gets every other turn. */
const TURNS: MirrorName[] = ['mirror_center', 'mirror_left', 'mirror_center', 'mirror_right'];

/** Looks through a window that need not be straight ahead. */
class PaneCamera extends PerspectiveCamera {
  window: MirrorView['window'] | null = null;

  override updateProjectionMatrix(): void {
    // The parent class calls this before the fields above exist.
    if (!this.window) return super.updateProjectionMatrix();
    const { left, right, top, bottom, near } = this.window;
    this.near = near;
    this.projectionMatrix.makePerspective(left, right, top, bottom, near, this.far, this.coordinateSystem, this.reversedDepth);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

interface Shadow {
  autoUpdate: boolean;
  needsUpdate: boolean;
}

/** Three live mirrors. Each is a small picture of the world taken from behind its glass. */
export class Mirrors {
  readonly materials = {} as Record<MirrorName, MeshBasicNodeMaterial>;
  private readonly panes: Record<MirrorName, { camera: PaneCamera; target: RenderTarget }>;
  private readonly center = new Vector3();
  private turn = 0;
  /** Frames per picture. */
  every = 1;
  private waited = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly model: CockpitModel,
    light: CabinLight,
    wear: Node<'vec4'>,
  ) {
    this.panes = Object.fromEntries(
      Object.entries(PANES).map(([name, { width, height }]) => {
        const target = new RenderTarget(width, height, { type: HalfFloatType, samples: 4 });
        const camera = new PaneCamera(20, width / height, 0.5, 6000);
        camera.layers.enable(REAR_LAYER);
        camera.matrixAutoUpdate = false;

        const material = new MeshBasicNodeMaterial();
        // It is taken from behind the glass, so it reads backwards, and pictures drawn by the game start at the top.
        const seen = texture(target.texture, vec2(uv().x, uv().y).oneMinus()).rgb;
        const slant = dot(normalView, positionViewDirection).clamp(0, 1).oneMinus();
        const film = wear.g.mul(0.05).add(wear.r.mul(0.03));
        // Silvered glass loses a little light. Its front face mirrors the cabin faintly on top, more at a slant.
        const front = light.reflection(positionViewDirection.negate().reflect(normalView) as Node<'vec3'>, wear.r.mul(0.3).add(0.03) as Node<'float'>).div(light.gain);
        material.colorNode = seen.mul(vec3(0.83, 0.86, 0.845)).mul(film.oneMinus()).add(front.mul(pow(slant, 5).mul(0.9).add(0.01))).add(light.sunOutside.mul(film).mul(0.02));
        if (name === 'mirror_center') material.outputNode = vec4(output.rgb, INSIDE);
        material.fog = false;
        this.materials[name as MirrorName] = material;
        return [name, { camera, target }];
      }),
    ) as Record<MirrorName, { camera: PaneCamera; target: RenderTarget }>;
  }

  /**
   * Draws the next picture. Call after the main view: the shadows are fitted to that and only borrowed here. `eye` is in
   * the car's frame.
   */
  update(scene: Scene, car: Object3D, eye: Vector3, main: Camera, shadows: Shadow[], now = false): void {
    if (!now && ++this.waited < this.every) return;
    this.waited = 0;
    for (let tries = 0; tries < TURNS.length; tries++) {
      const name = TURNS[this.turn++ % TURNS.length]!;
      const pane = this.model.mirrors[name];
      const at = this.center.set(...pane.center).applyMatrix4(car.matrixWorld).project(main);
      const inSight = at.z > 0 && Math.abs(at.x) < 1.2 && Math.abs(at.y) < 1.2;
      if (!inSight) continue;

      const { camera, target } = this.panes[name];
      const { place, window } = mirrorView(pane, eye, PANES[name].bulge);
      camera.matrix.multiplyMatrices(car.matrixWorld, place);
      camera.matrixWorldNeedsUpdate = true;
      camera.updateMatrixWorld(true);
      camera.window = window;
      camera.updateProjectionMatrix();

      this.draw(scene, camera, target, shadows);
      return;
    }
  }

  private draw(scene: Scene, camera: Camera, target: RenderTarget, shadows: Shadow[]): void {
    const kept = shadows.map((shadow) => shadow.autoUpdate);
    for (const shadow of shadows) shadow.autoUpdate = shadow.needsUpdate = false;
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    shadows.forEach((shadow, i) => (shadow.autoUpdate = kept[i]!));
  }

  /** Draws the scene once as a mirror does, from a place so high up that there is nothing to see. */
  rehearse(scene: Scene, shadows: Shadow[], height: number): void {
    const { camera, target } = this.panes.mirror_center;
    camera.matrix.makeRotationX(Math.PI / 2).setPosition(0, height, 0);
    camera.matrixWorldNeedsUpdate = true;
    camera.updateMatrixWorld(true);
    this.draw(scene, camera, target, shadows);
  }
}
