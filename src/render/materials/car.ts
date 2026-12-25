import { Color, FrontSide, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Material, type Node, type Texture } from 'three/webgpu';
import { attribute, mix, normalWorldGeometry, positionWorld, smoothstep, texture, uniform, vec3 } from 'three/tsl';
import type { NightLights } from '../night';

const rgb = (r: number, g: number, b: number) => new Color().setRGB(r, g, b);

/** Glow of the light bar with the lights on, and how much the brakes add. */
const TAIL_GLOW = 1.3;
const BRAKE_GLOW = 3.4;

/** Parts shiny enough to show each street lamp as it goes by. */
const LACQUERED = new Set(['paint', 'glass', 'headlight']);

export interface CarMaterials {
  /** By the names used in models/coupe.py. */
  byName: Record<string, Material>;
  setBrake(amount: number): void;
  /** Height of the road under the car. */
  setGround(height: number): void;
}

/** The model file only carries names. How each part looks is decided here. */
export function createCarMaterials(night: NightLights): CarMaterials {
  const brake = uniform(0);
  const taillight = new MeshPhysicalNodeMaterial({ color: rgb(0.35, 0.006, 0.004), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  taillight.emissiveNode = brake.mul(BRAKE_GLOW).add(TAIL_GLOW).mul(uniform(rgb(1, 0.012, 0.006)));

  // Baked per vertex by models/coupe.py: the share of open sky each point can see.
  const openSky = attribute<'vec4'>('color', 'vec4').r;
  // Wheels turn inside their arches, so the shade of the arch depends on height rather than on the wheel.
  const ground = uniform(0);
  const underArch = mix(1, 0.3, smoothstep(0.28, 0.66, positionWorld.y.sub(ground)));

  const byName: Record<string, MeshStandardNodeMaterial> = {
    paint: new MeshPhysicalNodeMaterial({ color: rgb(0.014, 0.05, 0.13), metalness: 0.82, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.025 }),
    glass: new MeshPhysicalNodeMaterial({ color: rgb(0.004, 0.005, 0.006), roughness: 0.03, ior: 1.52 }),
    trim: new MeshStandardNodeMaterial({ color: rgb(0.011, 0.011, 0.012), roughness: 0.74 }),
    tire: new MeshStandardNodeMaterial({ color: rgb(0.017, 0.017, 0.018), roughness: 0.88 }),
    rim: new MeshPhysicalNodeMaterial({ color: rgb(0.07, 0.072, 0.077), metalness: 0.9, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.1 }),
    brake: new MeshStandardNodeMaterial({ color: rgb(0.42, 0.41, 0.4), metalness: 0.95, roughness: 0.36 }),
    caliper: new MeshPhysicalNodeMaterial({ color: rgb(0.52, 0.035, 0.012), roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    headlight: new MeshPhysicalNodeMaterial({ color: rgb(0.7, 0.74, 0.8), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
    exhaust: new MeshStandardNodeMaterial({ color: rgb(0.27, 0.24, 0.22), metalness: 1, roughness: 0.3 }),
    plate: new MeshStandardNodeMaterial({ color: rgb(0.42, 0.42, 0.41), roughness: 0.4 }),
    taillight,
  };
  const onWheels = new Set(['tire', 'rim', 'brake']);
  for (const [name, material] of Object.entries(byName)) {
    material.aoNode = onWheels.has(name) ? openSky.mul(underArch) : openSky;
    // Let the outside of the body cast the shadow. By default the inside does, and light leaks in under thin edges.
    material.shadowSide = FrontSide;
    if (material === taillight) continue;
    const { r, g, b } = material.color;
    const matte = night.shine(vec3(r, g, b).mul(1 - 0.8 * material.metalness).mul(openSky), { toCar: 0 });
    material.emissiveNode = LACQUERED.has(name) ? matte.add(night.glints(normalWorldGeometry as Node<'vec3'>).mul(openSky)) : matte;
  }

  return { byName, setBrake: (amount) => void (brake.value = amount), setGround: (height) => void (ground.value = height) };
}

/** Darkens the road under the car, where hardly any sky is visible. Baked from the model itself. */
export function createOcclusionMaterial(map: Texture): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  material.opacityNode = texture(map).r.oneMinus().mul(0.94);
  return material;
}
