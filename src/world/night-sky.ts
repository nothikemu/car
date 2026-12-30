import { BackSide, CircleGeometry, Color, Mesh, MeshBasicNodeMaterial, PMREMGenerator, Scene, SphereGeometry, Vector3, type Node, type Texture, type WebGPURenderer } from 'three/webgpu';
import { cameraPosition, clamp, dot, exp, float, floor, fract, fwidth, hash, max, mix, positionWorld, pow, smoothstep, vec3 } from 'three/tsl';

type Vec3Node = Node<'vec3'>;

/** A bright moon over the northern sea, high enough to light the slopes. */
const ELEVATION = 27;
const AZIMUTH = -24;
export const MOON = new Vector3().setFromSphericalCoords(1, ((90 - ELEVATION) * Math.PI) / 180, Math.PI + (AZIMUTH * Math.PI) / 180);
/** What it puts on a surface facing it, in the scene's units. */
export const MOONLIGHT = new Color().setRGB(0.62, 0.78, 1).multiplyScalar(0.2);

const HORIZON = vec3(0.0165, 0.0196, 0.0275);
const ZENITH = vec3(0.0030, 0.0043, 0.0085);
/** Glow of a town beyond the hills. */
const TOWN = new Vector3(-0.75, 0, -0.66).normalize();

/** Brightness of the empty sky in a direction. Also the color distant things fade into. */
export function nightAir(direction: Vec3Node): Vec3Node {
  const up = clamp(direction.y, 0, 1);
  const base = mix(HORIZON, ZENITH, pow(up, float(0.42)));
  const level = vec3(direction.x, 0, direction.z).normalize();
  const town = exp(dot(level, vec3(TOWN.x, 0, TOWN.z)).oneMinus().mul(-7)).mul(exp(up.mul(-11)));
  return base.add(vec3(0.046, 0.026, 0.012).mul(town));
}

/** Stars, a moon with a soft halo, and dark air that is a little lighter toward the ground. */
export function createNightSky(): Mesh {
  const direction = positionWorld.sub(cameraPosition).normalize();

  const stars = (cells: number, share: number, brightness: number) => {
    const at = direction.mul(cells);
    // Hashes take whole numbers from zero up.
    const cell = floor(at).add(cells + 2);
    const pick = hash(cell.x.add(cell.y.mul(337)).add(cell.z.mul(113569)));
    const offset = vec3(hash(pick.mul(7919)), hash(pick.mul(104729)), hash(pick.mul(1299709))).mul(0.5).add(0.25);
    const away = fract(at).sub(offset).length();
    // Never smaller than a pixel, or they would twinkle as the car shakes.
    const size = max(fwidth(at).length().mul(0.55), 0.045);
    const magnitude = pow(hash(pick.mul(15485863)), 5).mul(0.94).add(0.06);
    return smoothstep(size, 0, away).mul(smoothstep(1 - share, 1 - share + 0.0001, pick)).mul(magnitude).mul(brightness).div(size.mul(18).max(1));
  };
  const faded = smoothstep(0.01, 0.2, direction.y);
  const field = stars(70, 0.06, 1.6).add(stars(150, 0.06, 0.6)).mul(faded);

  const near = dot(direction, vec3(MOON.x, MOON.y, MOON.z));
  const spots = hash(floor(direction.mul(520)).add(600).dot(vec3(1, 1301, 1692601))).mul(0.12).add(0.88);
  const disc = smoothstep(0.99993, 0.999945, near).mul(spots).mul(2.2);
  const halo = pow(max(near, 0), 1500).mul(0.06).add(pow(max(near, 0), 60).mul(0.007));

  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
  material.colorNode = nightAir(direction).add(vec3(0.95, 0.97, 1).mul(field)).add(vec3(1, 0.96, 0.88).mul(disc)).add(vec3(0.7, 0.8, 1).mul(halo));
  material.fog = false;
  const dome = new Mesh(new SphereGeometry(100, 32, 20), material);
  dome.name = 'night sky';
  dome.frustumCulled = false;
  dome.renderOrder = 2;
  return dome;
}

/** The night sky and dark land as light and reflections. */
export function createNightEnvironment(renderer: WebGPURenderer): Texture {
  const scene = new Scene();
  const dome = createNightSky();
  const ground = new MeshBasicNodeMaterial({ color: new Color().setRGB(0.0016, 0.0017, 0.002) });
  const land = new Mesh(new CircleGeometry(90, 32), ground);
  land.rotation.x = -Math.PI / 2;
  land.position.y = -1;
  scene.add(dome, land);
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0, 0.1, 500, { size: 256 });
  generator.dispose();
  dome.geometry.dispose();
  land.geometry.dispose();
  ground.dispose();
  return texture;
}
