import { GPUTimer, PCFShadowMap, Vector2, WebGPURenderer } from 'three/webgpu';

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

/** What the browser says the graphics card is called. Only shown to the player, never sent anywhere. */
export function graphicsCardName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  const names = gl?.getExtension('WEBGL_debug_renderer_info');
  const full = String((gl && names && gl.getParameter(names.UNMASKED_RENDERER_WEBGL)) ?? 'unknown graphics card');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  // Chrome wraps the name: "ANGLE (Maker, Card name, Driver details)".
  return /^ANGLE \([^,]+, (.+?)(?: Direct3D| \(0x|, |\)$)/.exec(full)?.[1] ?? full;
}

/** Size of the picture in real pixels. */
export function drawnSize(renderer: WebGPURenderer): { width: number; height: number } {
  const { width, height } = renderer.getDrawingBufferSize(new Vector2());
  return { width, height };
}

/** Runs `draw` and later reports how long the graphics card worked on it, where the browser can measure that. */
export function timeOnGpu(timer: GPUTimer, draw: () => void, report: (ms: number) => void): void {
  timer.begin();
  draw();
  void timer.end().then((time) => {
    if (time && time.delta > 0) report(time.delta);
  });
}
