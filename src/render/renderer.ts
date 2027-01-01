import { GPUTimer, PCFShadowMap, Vector2, WebGPURenderer } from 'three/webgpu';

export type Backend = 'WebGPU' | 'WebGL2';

export interface Graphics {
  renderer: WebGPURenderer;
  backend: Backend;
}

/** The browser offers neither WebGPU nor WebGL2. */
export class GraphicsUnavailableError extends Error {}

/** Most pixels drawn per frame, about 2560 x 1440. Denser screens are drawn slightly below their full resolution. */
const MAX_PIXELS = 3.7e6;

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

  sendBlocks(renderer);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, backend: isWebGPU ? 'WebGPU' : 'WebGL2' };
}

/** A block of numbers that shaders read, and which of them changed. */
interface Block {
  updateRanges: unknown[];
  clearUpdateRanges(): void;
}

/**
 * three.js sends every changed number of a block by itself, which makes a thousand small calls for each picture. Browser and
 * driver have less work with one call for the whole block, which is small anyway.
 */
function sendBlocks({ backend }: WebGPURenderer): void {
  const inner = backend as unknown as { updateBinding(block: Block): void };
  const one = inner.updateBinding;
  inner.updateBinding = function (block) {
    if (block.updateRanges.length > 1) block.clearUpdateRanges();
    one.call(this, block);
  };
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

/**
 * Fits the picture to an area given in page pixels, as sharp as the screen and the pixel budget allow, times `scale` for
 * graphics cards that need a smaller one. With `pixels` it has that many, however sharp the screen is.
 */
export function resizePicture(renderer: WebGPURenderer, width: number, height: number, scale = 1, pixels?: number): void {
  renderer.setPixelRatio(pixels ? Math.sqrt(pixels / (width * height)) : Math.min(window.devicePixelRatio, Math.sqrt(MAX_PIXELS / (width * height))) * scale);
  renderer.setSize(width, height, false);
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
  timer.end().then(
    (time) => {
      if (time && time.delta > 0) report(time.delta);
    },
    // Timing is a nicety. If it fails, the picture is still fine.
    () => {},
  );
}
