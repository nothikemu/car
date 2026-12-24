import { PCFShadowMap, WebGPURenderer } from 'three/webgpu';

export type Backend = 'WebGPU' | 'WebGL2';

export interface Graphics {
  renderer: WebGPURenderer;
  backend: Backend;
}

/** The browser offers neither WebGPU nor WebGL2. */
export class GraphicsUnavailableError extends Error {}

/** Sharper than this costs a lot and is hard to see. */
const MAX_PIXEL_RATIO = 2;

/** Uses WebGPU where the browser has it and WebGL2 everywhere else. Both run the same shaders. */
export async function createGraphics(canvas: HTMLCanvasElement, forceWebGL = false): Promise<Graphics> {
  const renderer = new WebGPURenderer({
    canvas,
    alpha: false,
    // Keeps distant surfaces from flickering through each other, with the near plane close enough for a cockpit.
    reversedDepthBuffer: true,
    powerPreference: 'high-performance',
    forceWebGL,
  });

  try {
    await renderer.init();
  } catch (cause) {
    throw new GraphicsUnavailableError('This browser has no working 3D graphics', { cause });
  }

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));

  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, backend: isWebGPU ? 'WebGPU' : 'WebGL2' };
}
