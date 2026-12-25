import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat, RGBAFormat, UnsignedByteType } from 'three/webgpu';
import type { Vec3 } from '../../core/math';
import type { Assets } from '../../render/assets';
import type { LandTextures } from '../../render/materials/land';
import type { IslandData } from './data';
import { LIGHT_POINTS, normalsOfLand, skyOverLand, sunOnLand } from './light-map';

/** Pictures of the whole island for the shaders: what grows where, what the light reaches, and which way slopes face. */
export function createLandMaps(data: IslandData, assets: Assets, toSun: Vec3): LandTextures & { sun: Float32Array } {
  const { land, woods, lush, fields } = data;
  const sun = sunOnLand(land, toSun);
  const sky = skyOverLand(land);
  const bytes = new Uint8Array(LIGHT_POINTS ** 2 * 4);
  for (let k = 0; k < LIGHT_POINTS ** 2; k++) {
    bytes[k * 4] = (woods.bytes[k]! * 255) / woods.full;
    bytes[k * 4 + 1] = (lush.bytes[k]! * 255) / lush.full;
    bytes[k * 4 + 2] = sun[k]! * 255;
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
  return { color: assets.landColor, shape: assets.landShape, noise: assets.noise, cover, lean, fields: plan, span: land.n * land.cell, sun };
}

/** How much sun gets past the mountains to a spot on the ground, 0 to 1. */
export function sunAt(sun: Float32Array, span: number, x: number, z: number): number {
  const [u, v] = [(x / span + 0.5) * LIGHT_POINTS - 0.5, (z / span + 0.5) * LIGHT_POINTS - 0.5];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  if (i < 0 || j < 0 || i >= LIGHT_POINTS - 1 || j >= LIGHT_POINTS - 1) return 1;
  const [a, b, k] = [u - i, v - j, j * LIGHT_POINTS + i];
  return (sun[k]! * (1 - a) + sun[k + 1]! * a) * (1 - b) + (sun[k + LIGHT_POINTS]! * (1 - a) + sun[k + LIGHT_POINTS + 1]! * a) * b;
}
