import { MeshStandardNodeMaterial } from 'three/webgpu';
import { mix, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import type { Assets } from '../assets';
import type { NightLights } from '../night';
import { flatGroundNormal, groundPosition, sampleDetail, turnedGroundPosition } from './surface';

/** Dry grassland. Two layers at different angles and slow color drift keep the texture from repeating visibly. */
export function createGroundMaterial(assets: Assets, night: NightLights): MeshStandardNodeMaterial {
  const noise = (size: number, turned = false) => texture(assets.noise, (turned ? turnedGroundPosition : groundPosition).div(size)).r;

  const blend = smoothstep(0.42, 0.58, noise(24, true));
  const [a, b] = [groundPosition.div(6), turnedGroundPosition.div(4)];
  const color = mix(texture(assets.groundColor, a).rgb, texture(assets.groundColor, b).rgb, blend);
  const straight = sampleDetail(assets.groundDetail, a);
  const turned = sampleDetail(assets.groundDetail, b).slope;
  // Turn the second layer's slope back to match the direction its texture was laid in.
  const turnedSlope = vec2(turned.x.mul(0.8).sub(turned.y.mul(0.6)), turned.x.mul(0.6).add(turned.y.mul(0.8)));

  // Bare earth, dry grass and greener hollows, at the scales of a few steps, a field and a landscape.
  const tufts = noise(12, true).add(noise(8)).sub(1);
  const drift = noise(96, true).add(noise(240)).sub(1);
  const lush = smoothstep(-0.2, 0.32, noise(480).sub(0.5).add(drift.mul(0.55)).add(tufts.mul(0.22)));
  const tint = mix(vec3(1.12, 0.93, 0.72), vec3(0.6, 0.78, 0.5), lush);

  const material = new MeshStandardNodeMaterial();
  material.name = 'ground';
  const surface = color.mul(tint).mul(drift.mul(0.4).add(tufts.mul(0.75)).add(0.88)).toVar();
  material.colorNode = surface;
  material.emissiveNode = night.shine(surface, { toCar: 0.55 });
  material.roughnessNode = straight.roughness;
  material.normalNode = flatGroundNormal(mix(straight.slope, turnedSlope, blend), vec3(1, 0, 0), vec3(0, 0, -1));
  return material;
}
