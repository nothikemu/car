import type { DirectionalLight, Node, NodeBuilder, PerspectiveCamera } from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { WIDEST_FOV, fitFov } from './chase-camera';

/** How far from the camera each shadow map reaches, in meters: the first one just holds the car. */
const REACH = [11, 48, 230];
/** How far outside the view something can stand and still throw its shadow into it. */
const MARGIN = 60;
/** Surfaces look up their shadow this many shadow pixels above themselves, or they would shade themselves in stripes. */
const LIFT = 1.7;

/** Sun shadows in three maps, sharp near the camera and softer down the road. Call `updateFrustums` after a resize. */
export class SunShadows extends CSMShadowNode {
  constructor(sun: DirectionalLight) {
    super(sun, {
      cascades: REACH.length,
      maxFar: REACH.at(-1)!,
      lightMargin: MARGIN,
      mode: 'custom',
      customSplitsCallback: (_count, _near, far, breaks) => void breaks.push(...REACH.map((reach) => reach / far)),
    });
    this.fade = true;
  }

  /** What the mountains leave of the sun, 0 to 1, for shadows from farther away than the maps reach. */
  mountains: Node<'float'> | null = null;

  override setup(builder: NodeBuilder): Node {
    const near = super.setup(builder) as Node<'float'>;
    return this.mountains ? near.mul(this.mountains) : near;
  }

  override updateFrustums(): void {
    const camera = this.camera as PerspectiveCamera | null;
    if (!camera) return;

    // Fit the maps to the widest view the camera ever takes. Refitting as it zooms would make every shadow edge crawl.
    const { fov } = camera;
    camera.fov = fitFov(WIDEST_FOV, camera.aspect);
    super.updateFrustums();
    camera.fov = fov;
    camera.updateProjectionMatrix();

    for (const { shadow } of this.lights) {
      if (!shadow) continue;
      const width = shadow.camera.right - shadow.camera.left;
      shadow.normalBias = (width / shadow.mapSize.width) * LIFT;
      shadow.camera.far = MARGIN + width;
      shadow.camera.updateProjectionMatrix();
    }
  }
}
