import { DoubleSide, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { attribute, positionLocal, sin, varying, vec3 } from 'three/tsl';
import type { NightLights } from '../../render/night';

/** Painted steel, wood and cloth, for shapes made with `Kit`. Wind moves the cloth. `time` is in seconds. */
export function createClothMaterial(time: Node<'float'>, night: NightLights): MeshStandardNodeMaterial {
  const more = attribute<'vec2'>('more', 'vec2');
  const tint = varying(attribute<'vec3'>('tint', 'vec3')) as unknown as Node<'vec3'>;
  const material = new MeshStandardNodeMaterial({ roughness: 0.72, side: DoubleSide });
  const p = positionLocal;
  const wave = sin(time.mul(4.1).sub(p.x.mul(1.7)).add(p.y.mul(1.3)).add(p.z.mul(0.9)));
  material.positionNode = p.add(vec3(wave.mul(0.11), wave.mul(0.03), sin(time.mul(3.3).add(p.y.mul(2.1)).add(p.x)).mul(0.13)).mul(more.y));
  material.colorNode = tint;
  material.emissiveNode = night.shine(tint, { toCar: 0.25 }).add(tint.mul(varying(more.x)).mul(night.on));
  return material;
}
