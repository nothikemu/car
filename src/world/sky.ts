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
import { atan, cameraPosition, cos, exp, float, fog, positionWorld, rtt, sin, uv, vec2, vec3 } from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SkyMesh, sky, type SkyNode } from 'three/addons/objects/SkyMesh.js';

export interface Sky {
  mesh: SkyMesh;
  sun: DirectionalLight;
  /** Unit vector toward the sun. */
  sunDirection: Vector3;
  /** The sky as light and reflections for every surface. */
  environment: Texture;
  /** Blends distant surfaces into the sky behind them. */
  haze: Node;
}

/** Late afternoon, with the sun ahead and to the left of the main straight. */
const SUN_ELEVATION = 21;
const SUN_AZIMUTH = 62;

/** Light the sky alone puts on level ground, measured from the sky below with this sun and these clouds. */
const SKY_LIGHT = 3.5;
/** Direct sun on a surface facing it. On a clear day with the sun this low it is about seven times the sky's light. */
const SUN_LIGHT = 7 * SKY_LIGHT;
/** Sunlight after crossing 2.8 air masses: blue is scattered out, red mostly gets through. */
const SUN_COLOR = new Color().setRGB(1, 0.8, 0.54);
const SUN_COLOR_LUMINANCE = 0.2126 * SUN_COLOR.r + 0.7152 * SUN_COLOR.g + 0.0722 * SUN_COLOR.b;

/** Share of light lost per meter of air, for a clear day with about 40 km of visibility. */
const HAZE_DENSITY = 0.0001;

/** How far from the camera each shadow map reaches, in meters. */
const SHADOW_REACH = [10, 40, 160];

/** Average color of the land, reflected by the underside of the car. */
const LAND = new Color().setRGB(0.12, 0.105, 0.07);

export function createSky(renderer: WebGPURenderer): Sky {
  const elevation = (SUN_ELEVATION * Math.PI) / 180;
  const azimuth = (SUN_AZIMUTH * Math.PI) / 180;
  const sunDirection = new Vector3(
    -Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    -Math.cos(azimuth) * Math.cos(elevation),
  );

  const configure = (node: Pick<SkyNode, 'sunPosition' | 'rayleigh' | 'mieCoefficient' | 'mieDirectionalG' | 'cloudCoverage' | 'cloudDensity' | 'cloudElevation' | 'cloudScale'>) => {
    node.sunPosition.value.copy(sunDirection);
    node.rayleigh.value = 1.1;
    node.mieCoefficient.value = 0.0045;
    node.mieDirectionalG.value = 0.8;
    node.cloudCoverage.value = 0.36;
    node.cloudDensity.value = 0.42;
    node.cloudElevation.value = 0.55;
    node.cloudScale.value = 0.00022;
  };

  const mesh = new SkyMesh();
  mesh.scale.setScalar(200);
  mesh.frustumCulled = false;
  configure(mesh);

  return {
    mesh,
    sunDirection,
    sun: createSun(sunDirection),
    environment: createEnvironment(renderer, configure, sunDirection),
    haze: createHaze(configure),
  };
}

function createSun(direction: Vector3): DirectionalLight {
  const sun = new DirectionalLight(SUN_COLOR, SUN_LIGHT / SUN_COLOR_LUMINANCE);
  sun.position.copy(direction).multiplyScalar(100);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 300;
  sun.shadow.bias = -0.00002;
  sun.shadow.normalBias = 0.006;

  // Three maps: a sharp one that just holds the car, then two softer ones down the road.
  const cascades = new CSMShadowNode(sun, {
    cascades: SHADOW_REACH.length,
    maxFar: SHADOW_REACH.at(-1),
    lightMargin: 60,
    mode: 'custom',
    customSplitsCallback: (_count: number, _near: number, far: number, breaks: number[]) => {
      breaks.push(...SHADOW_REACH.map((reach) => reach / far));
    },
  });
  cascades.fade = true;
  sun.shadow.shadowNode = cascades;
  return sun;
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
function createHaze(configure: (node: SkyNode) => void): Node {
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
  return fog(horizon.sample(vec2(direction, float(0.5))).rgb, lost);
}
