import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat, RGBAFormat, RGFormat, UnsignedByteType, type Node } from 'three/webgpu';
import { mix, smoothstep, texture } from 'three/tsl';
import { uniform } from '../../render/uniforms';
import type { Vec3 } from '../../core/math';
import type { Assets } from '../../render/assets';
import { mapUv, type LandTextures } from '../../render/materials/land';
import type { HeightMap, IslandData } from './data';
import { LIGHT_POINTS, normalsOfLand, skyOverLand, SunSweep, thinned } from './light-map';

/** Pictures of the whole island for the shaders: what grows where, how much sky it sees, and which way slopes face. */
export function createLandMaps(data: IslandData, assets: Assets): LandTextures {
  const { land, woods, lush, fields } = data;
  const sky = skyOverLand(land);
  const bytes = new Uint8Array(LIGHT_POINTS ** 2 * 4);
  for (let k = 0; k < LIGHT_POINTS ** 2; k++) {
    bytes[k * 4] = (woods.bytes[k]! * 255) / woods.full;
    bytes[k * 4 + 1] = (lush.bytes[k]! * 255) / lush.full;
    bytes[k * 4 + 3] = sky[k]! * 255;
  }
  const cover = new DataTexture(bytes, LIGHT_POINTS, LIGHT_POINTS, RGBAFormat, UnsignedByteType);
  const lean = new DataTexture(normalsOfLand(land), land.n, land.n, RGBAFormat, UnsignedByteType);
  for (const map of [cover, lean]) {
    map.minFilter = LinearMipmapLinearFilter;
    map.magFilter = LinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
  }
  const plan = new DataTexture(fields.bytes as Uint8Array<ArrayBuffer>, fields.n, fields.n, RedFormat, UnsignedByteType);
  plan.minFilter = plan.magFilter = NearestFilter;
  plan.needsUpdate = true;
  return { color: assets.landColor, shape: assets.landShape, noise: assets.noise, cover, lean, fields: plan, span: land.n * land.cell };
}

/** Rows of the shadow map worked out per frame: a hundredth of a second's work in sixteen pieces. */
const ROWS = 64;
/** The sun has to move this far, as a share of its height, before the shadows are worked out again. */
const MOVED = 0.05;
/** Seconds over which the old shadows give way to the new ones. */
const BLEND = 2.5;

/**
 * Where the mountains leave the sun to the land below them. As the sun moves it is worked out again, a little each frame,
 * and the shadows slide from one state to the next.
 */
export class MountainShade {
  /** How much sun gets past them, for the shaders. */
  readonly node: Node<'float'>;
  private readonly heights: Float32Array;
  private readonly map: DataTexture;
  private readonly share = uniform(1);
  private sweep: SunSweep | null = null;
  /** The states it goes from and to. */
  private old: Float32Array;
  private now: Float32Array;
  private aimed: Vec3 = { x: 0, y: 1, z: 0 };

  constructor(
    private readonly land: HeightMap,
    textures: LandTextures,
  ) {
    this.heights = thinned(land);
    this.old = this.now = new Float32Array(LIGHT_POINTS ** 2).fill(1);
    this.map = new DataTexture(new Uint8Array(LIGHT_POINTS ** 2 * 2).fill(255), LIGHT_POINTS, LIGHT_POINTS, RGFormat, UnsignedByteType);
    this.map.minFilter = this.map.magFilter = LinearFilter;
    this.map.needsUpdate = true;
    const both = texture(this.map, mapUv(textures));
    this.node = mix(both.r, both.g, smoothstep(0, 1, this.share)) as unknown as Node<'float'>;
  }

  /** Call each frame with the way to the light. `atOnce` leaves nothing for later. */
  update(dt: number, toLight: Vec3, atOnce = false): void {
    if (this.share.value < 1) this.share.value = Math.min(this.share.value + dt / BLEND, 1);
    const { aimed } = this;
    const turned = Math.hypot(toLight.x - aimed.x, toLight.y - aimed.y, toLight.z - aimed.z);
    if (!this.sweep && this.share.value === 1 && turned > MOVED * Math.max(toLight.y, 0.04)) {
      this.aimed = { ...toLight };
      this.sweep = new SunSweep(this.heights, this.land, this.aimed);
    }
    const { sweep } = this;
    if (!sweep) return;
    sweep.step(atOnce ? LIGHT_POINTS : ROWS);
    if (!sweep.done) return;
    this.sweep = null;
    this.old = atOnce ? sweep.out : this.now;
    this.now = sweep.out;
    const bytes = this.map.image.data as Uint8Array;
    for (let k = 0; k < this.now.length; k++) {
      bytes[k * 2] = this.old[k]! * 255;
      bytes[k * 2 + 1] = this.now[k]! * 255;
    }
    this.map.needsUpdate = true;
    this.share.value = atOnce ? 1 : 0;
  }

  /** How much sun gets past the mountains to a spot on the ground, 0 to 1. */
  at(x: number, z: number): number {
    const span = this.land.n * this.land.cell;
    const [u, v] = [(x / span + 0.5) * LIGHT_POINTS - 0.5, (z / span + 0.5) * LIGHT_POINTS - 0.5];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 0 || j < 0 || i >= LIGHT_POINTS - 1 || j >= LIGHT_POINTS - 1) return 1;
    const [a, b, k] = [u - i, v - j, j * LIGHT_POINTS + i];
    const read = (sun: Float32Array) => (sun[k]! * (1 - a) + sun[k + 1]! * a) * (1 - b) + (sun[k + LIGHT_POINTS]! * (1 - a) + sun[k + LIGHT_POINTS + 1]! * a) * b;
    const t = this.share.value * this.share.value * (3 - 2 * this.share.value);
    return read(this.old) * (1 - t) + read(this.now) * t;
  }
}
