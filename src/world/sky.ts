import {
  CircleGeometry,
  Color,
  DirectionalLight,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  Vector3,
  type Node,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { atan, cameraPosition, cos, exp, float, fog, min, mix, positionWorld, rtt, sin, uv, vec2, vec3, vec4 } from 'three/tsl';
import { SkyMesh, sky, type SkyNode } from 'three/addons/objects/SkyMesh.js';
import type { NightLights } from '../render/night';
import { SunShadows } from '../render/sun-shadows';
import { MOON, MOONLIGHT, createNightEnvironment, createNightSky, nightAir } from './night-sky';

export interface Sky {
  mesh: SkyMesh;
  sun: DirectionalLight;
  shadows: SunShadows;
  /** The sky as light and reflections for every surface. */
  environment: Texture;
  /** Blends distant surfaces into the sky behind them. */
  haze: Node;
  /** Swaps the sun for the moon and the sky for stars, or back. */
  setNight(night: boolean): void;
  nightDome: Mesh;
  nightEnvironment: Texture;
}

/** Late afternoon, with the sun over the sea to the west-southwest: the town and the south coast lie in its light. */
const SUN_ELEVATION = 24;
const SUN_AZIMUTH = 114;

/** Light the sky alone puts on level ground, measured from the sky below with this sun and these clouds. */
const SKY_LIGHT = 3.5;
/** Direct sun on a surface facing it. On a clear day with the sun this low it is about seven times the sky's light. */
const SUN_LIGHT = 7 * SKY_LIGHT;
/** Sunlight after crossing 2.8 air masses: blue is scattered out, red mostly gets through. */
const SUN_COLOR = new Color().setRGB(1, 0.8, 0.54);
const SUN_COLOR_LUMINANCE = 0.2126 * SUN_COLOR.r + 0.7152 * SUN_COLOR.g + 0.0722 * SUN_COLOR.b;

/** Share of light lost per meter of air, for a clear day by the sea with about 65 km of visibility. */
const HAZE_DENSITY = 0.00006;

/**
 * Sun glints are cut to this brightness, already pure white in the picture. Left alone they are hundreds of times
 * brighter than their surroundings, and averaging the pixels along an edge then gives white specks instead of a line.
 */
const BRIGHTEST_SURFACE = 9;

/** Average color of the land, reflected by the underside of the car. */
const LAND = new Color().setRGB(0.12, 0.105, 0.07);

/** Things on this layer throw shadows but are never seen themselves. */
export const SHADOW_LAYER = 2;

/** The dials shared by the visible sky, the reflected one and the haze, so the three always agree. */
type SkySettings = Pick<
  SkyNode,
  | 'sunPosition'
  | 'rayleigh'
  | 'mieCoefficient'
  | 'mieDirectionalG'
  | 'cloudCoverage'
  | 'cloudDensity'
  | 'cloudElevation'
  | 'cloudScale'
  | 'cloudSpeed'
>;

const [elevation, azimuth] = [(SUN_ELEVATION * Math.PI) / 180, (SUN_AZIMUTH * Math.PI) / 180];
/** The way to the afternoon sun. */
export const TO_SUN: Readonly<{ x: number; y: number; z: number }> = {
  x: -Math.sin(azimuth) * Math.cos(elevation),
  y: Math.sin(elevation),
  z: -Math.cos(azimuth) * Math.cos(elevation),
};

export function createSky(renderer: WebGPURenderer, night: NightLights): Sky {
  const sunDirection = new Vector3(TO_SUN.x, TO_SUN.y, TO_SUN.z);

  const configure = (node: SkySettings) => {
    node.sunPosition.value.copy(sunDirection);
    node.rayleigh.value = 1.1;
    node.mieCoefficient.value = 0.0045;
    node.mieDirectionalG.value = 0.8;
    node.cloudCoverage.value = 0.36;
    node.cloudDensity.value = 0.42;
    node.cloudElevation.value = 0.55;
    node.cloudScale.value = 0.00022;
    node.cloudSpeed.value = 0.0000012;
  };

  const mesh = new SkyMesh();
  mesh.scale.setScalar(200);
  mesh.frustumCulled = false;
  // Last, so the clouds are only worked out where the sky is visible.
  mesh.renderOrder = 2;
  configure(mesh);

  const { sun, shadows } = createSun(sunDirection);
  const daylight = { color: sun.color.clone(), intensity: sun.intensity };
  const nightDome = createNightSky();
  nightDome.visible = false;
  return {
    mesh,
    sun,
    shadows,
    environment: createEnvironment(renderer, configure, sunDirection),
    haze: createHaze(configure, night),
    nightDome,
    nightEnvironment: createNightEnvironment(renderer),
    setNight(dark) {
      mesh.visible = !dark;
      nightDome.visible = dark;
      sun.position.copy(dark ? MOON : sunDirection).multiplyScalar(100);
      sun.color.copy(dark ? MOONLIGHT : daylight.color);
      sun.intensity = dark ? 1 : daylight.intensity;
    },
  };
}

function createSun(direction: Vector3): { sun: DirectionalLight; shadows: SunShadows } {
  const sun = new DirectionalLight(SUN_COLOR, SUN_LIGHT / SUN_COLOR_LUMINANCE);
  sun.position.copy(direction).multiplyScalar(100);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // The cabin has a shadow map of its own and must not weigh on these. three.js ignores a camera set to layer 0 alone.
  sun.shadow.camera.layers.enable(SHADOW_LAYER);
  const shadows = new SunShadows(sun);
  sun.shadow.shadowNode = shadows;
  return { sun, shadows };
}

/** Renders the sky and the land once, without the sun's disc: the sun already lights the scene as a light. */
function createEnvironment(renderer: WebGPURenderer, configure: (node: SkyMesh) => void, sunDirection: Vector3): Texture {
  const scene = new Scene();
  const dome = new SkyMesh();
  dome.scale.setScalar(1000);
  configure(dome);
  dome.showSunDisc.value = 0;
  scene.add(dome);

  const landMaterial = new MeshBasicNodeMaterial();
  landMaterial.color.copy(LAND).multiplyScalar((SUN_LIGHT * sunDirection.y + SKY_LIGHT) / Math.PI);
  const land = new Mesh(new CircleGeometry(400, 48), landMaterial);
  land.rotation.x = -Math.PI / 2;
  land.position.y = -1;
  scene.add(land);

  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0, 0.1, 2000, { size: 512 });
  generator.dispose();
  dome.dispose();
  land.geometry.dispose();
  landMaterial.dispose();
  return texture;
}

/** Air between the camera and a surface takes on the color of the sky just above the horizon in that direction. */
function createHaze(configure: (node: SkyNode) => void, night: NightLights): Node {
  const around = uv().x.mul(2 * Math.PI).sub(Math.PI);
  const horizonSky = sky(vec3(cos(around), 0.035, sin(around)));
  configure(horizonSky);
  horizonSky.showSunDisc.value = 0;
  horizonSky.cloudCoverage.value = 0;

  const horizon = rtt(horizonSky, 256, 1, {
    depthBuffer: false,
    autoUpdate: false,
    wrapS: RepeatWrapping,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });

  const toSurface = positionWorld.sub(cameraPosition);
  const direction = atan(toSurface.z, toSurface.x).div(2 * Math.PI).add(0.5);
  const lost = exp(toSurface.length().mul(-HAZE_DENSITY)).oneMinus();
  const air = mix(horizon.sample(vec2(direction, float(0.5))).rgb, nightAir(vec3(toSurface.x, 0.02, toSurface.z).normalize()), night.on);
  const hazed = fog(air, lost);
  return vec4(min(hazed.rgb, vec3(BRIGHTEST_SURFACE)), hazed.a);
}
