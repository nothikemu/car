import { HalfFloatType, NodeMaterial, QuadMesh, RenderPipeline, RenderTarget, UnsignedByteType, Vector2, type Node, type WebGPURenderer } from 'three/webgpu';
import { mix, screenUV, texture, vec4 } from 'three/tsl';
import { uniform } from './uniforms';
import { develop } from './film';

/** Exposures that make up one picture. */
export const EXPOSURES = 96;

/** Where one exposure is taken from, compared to the middle of the lens and of the time the shutter is open. */
export interface Instant {
  /** On the opening of the lens, from -1 to 1 within a circle. */
  lensX: number;
  lensY: number;
  /** Within the pixel, from -0.5 to 0.5. */
  pixelX: number;
  pixelY: number;
  /** From -0.5 to 0.5 of the time the shutter is open. */
  time: number;
}

/** Evenly spread numbers between 0 and 1, different ones for each `base`. */
function spread(index: number, base: number): number {
  let [share, out] = [1, 0];
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    share /= base;
    out += share * (i % base);
  }
  return out;
}

/** Spreads the exposures over the lens, the pixel and the time. The first one is in the middle of everything. */
export function instant(index: number): Instant {
  if (index === 0) return { lensX: 0, lensY: 0, pixelX: 0, pixelY: 0, time: 0 };
  // Even over a circle: the radius grows with the root.
  const [radius, angle] = [Math.sqrt(spread(index, 2)), 2 * Math.PI * spread(index, 3)];
  return { lensX: radius * Math.cos(angle), lensY: radius * Math.sin(angle), pixelX: spread(index, 5) - 0.5, pixelY: spread(index, 7) - 0.5, time: spread(index, 11) - 0.5 };
}

/**
 * Builds a photo out of many exposures. Each is taken from another spot on the lens and another moment, so what is out of
 * focus blurs and what moves smears, exactly as on film.
 */
export class Darkroom {
  /** Exposures taken so far, and how many a picture needs. */
  taken = 0;
  exposures = EXPOSURES;
  /** Takes the light of one exposure. */
  readonly tray: RenderTarget;
  private sums: [RenderTarget, RenderTarget];
  private readonly share = uniform(1);
  private readonly before;
  private readonly finished;
  private readonly add: QuadMesh;
  private readonly show: RenderPipeline;
  private readonly size = new Vector2();

  constructor(private readonly renderer: WebGPURenderer) {
    const target = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.tray = target();
    this.sums = [target(), target()];
    this.before = texture(this.sums[0].texture, screenUV);
    this.finished = texture(this.sums[1].texture, screenUV);
    const adding = new NodeMaterial();
    adding.fragmentNode = mix(this.before, texture(this.tray.texture, screenUV), this.share) as unknown as Node<'vec4'>;
    adding.depthTest = adding.depthWrite = false;
    this.add = new QuadMesh(adding);
    // The film's colors are ready for the screen. Nothing may encode them a second time.
    this.show = new RenderPipeline(renderer);
    this.show.outputColorTransform = false;
    this.show.outputNode = develop(vec4(this.finished.rgb, 1));
  }

  get done(): boolean {
    return this.taken >= this.exposures;
  }

  /** Starts over, for another view or other settings. */
  restart(): void {
    this.taken = 0;
  }

  /** Where the next exposure is taken from. */
  get next(): Instant {
    return instant(this.taken);
  }

  /** Makes room for the picture. Call before an exposure is drawn into the tray. */
  prepare(): void {
    const { x, y } = this.renderer.getDrawingBufferSize(this.size);
    if (this.tray.width === x && this.tray.height === y) return;
    for (const target of [this.tray, ...this.sums]) target.setSize(x, y);
    this.restart();
  }

  /** Adds the exposure in the tray to the picture. */
  collect(): void {
    const { renderer, sums } = this;
    this.share.value = 1 / (this.taken + 1);
    this.before.value = sums[0].texture;
    renderer.setRenderTarget(sums[1]);
    this.add.render(renderer);
    renderer.setRenderTarget(null);
    this.sums = [sums[1], sums[0]];
    this.taken++;
  }

  /** Shows what there is so far. */
  develop(): void {
    this.finished.value = this.sums[0].texture;
    this.show.render();
  }

  /** The picture as it is now, on a canvas that can be saved. The one on the screen cannot be read back everywhere. */
  async enlarge(): Promise<HTMLCanvasElement> {
    const { renderer } = this;
    const { width, height } = this.tray;
    const paper = new RenderTarget(width, height, { type: UnsignedByteType, depthBuffer: false });
    renderer.setRenderTarget(paper);
    this.develop();
    renderer.setRenderTarget(null);
    const data = (await renderer.readRenderTargetPixelsAsync(paper, 0, 0, width, height)) as Uint8Array;
    paper.dispose();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const pen = canvas.getContext('2d')!;
    const image = pen.createImageData(width, height);
    // Rows may come with a margin, and WebGL starts at the bottom.
    const stride = data.length / height;
    const upsideDown = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend !== true;
    for (let y = 0; y < height; y++) {
      const from = (upsideDown ? height - 1 - y : y) * stride;
      image.data.set(data.subarray(from, from + width * 4), y * width * 4);
    }
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    pen.putImageData(image, 0, 0);
    return canvas;
  }
}
