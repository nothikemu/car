import { BackSide, CircleGeometry, Color, DirectionalLight, LinearFilter, Mesh, MeshBasicNodeMaterial, PMREMGenerator, RepeatWrapping, Scene, SphereGeometry, Vector2, Vector3, type CubeRenderTarget, type Node, type Texture, type WebGPURenderer } from 'three/webgpu';
import { Fn, If, atan, cameraPosition, clamp, cos, dot, exp, float, fog, max, min, mix, positionWorld, pow, rtt, sin, smoothstep, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from '../render/uniforms';
import { sky, type SkyNode } from 'three/addons/objects/SkyMesh.js';
import { SunShadows } from '../render/sun-shadows';
import { mapPosition } from '../render/world-place';
import type { Daylight } from './daylight';
import { coverAt, nightAir, starsAndMoon } from './night-sky';
import { flashOf, type Weather } from './weather';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

/**
 * Sun glints are cut to this brightness, already pure white in the picture. Left alone they are hundreds of times
 * brighter than their surroundings, and averaging the pixels along an edge then gives white specks instead of a line.
 */
const BRIGHTEST_SURFACE = 9;

/** Average color of the land, reflected by the underside of the car. */
const LAND = new Color().setRGB(0.12, 0.105, 0.07);

/** Things on this layer throw shadows but are never seen themselves. */
export const SHADOW_LAYER = 2;

/** Height of the clouds in meters, and how much land one copy of their map covers. */
const CLOUD_HEIGHT = 1300;
export const CLOUD_MAP = 9000;
/** Radius of the sky in meters. Beyond every mountain, or it would hide them, and within reach of the camera. */
export const FARTHEST = 24000;
/** How much of the sun a cloud takes. */
const CLOUD_SHADE = 0.74;
/** Changes of the light that are worth drawing the reflected sky again for, and the seconds between two drawings. */
const WORTH = { height: 0.5, cover: 0.03 };
const REST = 1.2;

/** The sky, and the light it gives: one sun or moon with shadows, the sky as reflections, and the air between things. */
export class Sky {
  readonly dome: Mesh;
  readonly sun = new DirectionalLight();
  readonly shadows: SunShadows;
  /** Blends distant surfaces into the sky behind them. */
  readonly haze: Node;
  /** How much of the sun the clouds let through to a spot on the map, for the shaders. */
  readonly cloudShade: FloatNode;

  /** The clear sky in each of its uses, and whether clouds belong in it. */
  private readonly clear: { node: SkyNode; clouds: boolean }[] = [];
  private readonly dark = uniform(0);
  private readonly glow = uniform(0);
  private readonly veil = uniform(0);
  /** Brightness of an even gray sky, straight up. */
  private readonly gray = uniform(1);
  /** How dark and torn the clouds of a storm are. */
  private readonly heavy = uniform(0);
  private readonly fogged = uniform(0);
  private readonly toSun = uniform(new Vector3(0, 1, 0));
  private readonly warm = uniform(new Color());
  private readonly flash = uniform(0);
  private readonly flashAt = uniform(new Vector3(0, 0, -1));
  private readonly flashSeed = uniform(0);
  private readonly flashNear = uniform(0);
  private readonly density = uniform(0.00006);
  /** Above this the haze takes on less and less of the sky behind it. */
  private readonly brightest = uniform(3);
  private readonly clouds = uniform(0.4);
  /** How far the clouds have traveled, in copies of their map. */
  private readonly drift = uniform(new Vector2());
  /** Where the sun's light crosses the height of the clouds, for each meter below them. */
  private readonly slant = uniform(new Vector2());

  private readonly horizon;
  private readonly generator: PMREMGenerator;
  private readonly around = new Scene();
  private readonly land = new MeshBasicNodeMaterial();
  private target: CubeRenderTarget | null = null;
  private drawn = { height: -99, veil: -1, clouds: -1, fog: -1 };
  private since = Infinity;

  constructor(
    renderer: WebGPURenderer,
    private readonly map: Texture & { pixels?: { size: number; data: Uint8ClampedArray } },
  ) {
    const direction = positionWorld.sub(cameraPosition).normalize() as unknown as Vec3Node;
    this.dome = this.createDome(this.compose(direction, { clouds: true, disc: true, stars: true }));
    this.dome.name = 'sky';
    // Last, so the clouds are only worked out where the sky is visible.
    this.dome.renderOrder = 2;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    // The cabin has a shadow map of its own and must not weigh on these. three.js ignores a camera set to layer 0 alone.
    this.sun.shadow.camera.layers.enable(SHADOW_LAYER);
    this.shadows = new SunShadows(this.sun);
    this.sun.shadow.shadowNode = this.shadows;
    this.cloudShade = this.createCloudShade();

    // Without the sun's disc: the sun already lights the scene as a light.
    this.around.add(this.createDome(this.compose(direction, { clouds: true, disc: false, stars: false }), 1000));
    const ground = new Mesh(new CircleGeometry(400, 48), this.land);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    this.around.add(ground);
    this.generator = new PMREMGenerator(renderer);

    // The color of the sky just above the horizon, all around.
    const angle = uv().x.mul(2 * Math.PI).sub(Math.PI);
    const ring = vec3(cos(angle), 0.035, sin(angle)) as unknown as Vec3Node;
    const seen = this.compose(ring, { clouds: false, disc: false, stars: false });
    // Dust right at the sun would blind. Between here and a hill there is less of it than along the whole sky.
    const light = dot(seen, vec3(0.2126, 0.7152, 0.0722));
    const over = max(light.div(this.brightest).sub(1), 0);
    this.horizon = rtt(vec4(seen.div(over.mul(0.75).add(1)), 1), 256, 1, {
      depthBuffer: false,
      autoUpdate: false,
      wrapS: RepeatWrapping,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    this.haze = this.createHaze();
  }

  /** The sky as light and reflections for every surface. Keeps being the same texture when it is drawn again. */
  get environment(): Texture {
    return this.target!.texture;
  }

  private createDome(color: Vec3Node, size = FARTHEST): Mesh {
    const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
    material.colorNode = color;
    material.fog = false;
    const dome = new Mesh(new SphereGeometry(size, 48, 32), material);
    dome.frustumCulled = false;
    return dome;
  }

  /** The color of the sky in a direction. */
  private compose(direction: Vec3Node, { clouds, disc, stars }: { clouds: boolean; disc: boolean; stars: boolean }): Vec3Node {
    const clear = sky(direction);
    clear.rayleigh.value = 1.1;
    clear.mieCoefficient.value = 0.0045;
    clear.mieDirectionalG.value = 0.8;
    clear.cloudElevation.value = 0.55;
    clear.cloudScale.value = 0.00022;
    clear.cloudSpeed.value = 0.0000012;
    clear.showSunDisc.value = disc ? 1 : 0;
    this.clear.push({ node: clear, clouds });

    return Fn(() => {
      const up = clamp(direction.y, 0, 1).toVar();
      // By the time the stars are out nothing is left of the day.
      const color = clear.rgb.mul(this.dark.oneMinus()).toVar();
      const level = vec3(direction.x, 0, direction.z).normalize();
      const sunward = max(dot(level, vec3(this.toSun.x, 0, this.toSun.z).normalize()), 0).toVar();

      // After sunset the air high up still sees the sun: orange above where it went, rose around it, deep blue overhead.
      const low = exp(up.mul(-7));
      const band = mix(vec3(0.03, 0.045, 0.105), mix(vec3(0.13, 0.085, 0.13), vec3(0.62, 0.25, 0.075), pow(sunward, 5)), low.mul(pow(sunward, 1.4).mul(0.85).add(0.15)));
      color.addAssign(band.mul(this.glow).mul(up.mul(0.35).oneMinus()));

      const cover = coverAt(this.map, direction, this.clouds as unknown as FloatNode, this.drift as unknown as Vec2Node).toVar();
      If(this.dark.greaterThan(0.001), () => {
        const night = nightAir(direction).toVar();
        // Clouds are a little paler than the night behind them, from the moon and from the town below.
        night.assign(mix(night, vec3(0.013, 0.0155, 0.021), cover.mul(0.7)));
        if (stars) night.addAssign(starsAndMoon(direction, max(cover, this.veil) as unknown as FloatNode));
        color.addAssign(night.mul(this.dark));
      });

      // A closed sky is gray, three times as bright overhead as at the horizon, with darker and lighter folds.
      const at = direction.xz.div(up.add(0.16));
      const folds = texture(this.map, at.mul(0.11).add(this.drift.mul(1.6))).r.mul(0.6).add(texture(this.map, at.mul(0.43).add(this.drift.mul(2.3))).g.mul(0.4)).sub(0.5);
      const gray = vec3(0.93, 0.97, 1.04).mul(this.gray).mul(up.mul(2).add(1).div(3)).mul(folds.mul(clouds ? 0.55 : 0).mul(smoothstep(0, 0.25, up)).add(1));
      // Where the sun stands behind it, it glows.
      const behind = pow(max(dot(direction, this.toSun), 0), 9).mul(0.5);
      color.assign(mix(color, gray.mul(folds.mul(this.heavy).mul(1.5).add(1)).add(this.warm.mul(this.gray).mul(behind).mul(this.heavy.oneMinus())), this.veil));

      // Lightning lights the clouds from within, most where it strikes.
      If(this.flash.greaterThan(0.002), () => {
        const near = pow(max(dot(direction, this.flashAt), 0), 6).mul(3).add(0.35);
        color.addAssign(vec3(0.75, 0.82, 1).mul(this.flash).mul(near).mul(folds.add(1)).mul(0.9));
        if (stars) color.addAssign(this.boltIn(direction).mul(this.flash));
      });

      // Fog lies in a layer. Straight up there is less of it than along the ground.
      const fogLight = vec3(0.95, 0.98, 1).mul(this.gray).mul(0.72);
      color.assign(mix(color, fogLight, exp(this.fogged.div(up.add(0.03)).negate()).oneMinus()));
      return color;
    })() as unknown as Vec3Node;
  }

  /** A crooked line from the clouds down to the ground, with a few branches. */
  private boltIn(direction: Vec3Node): Vec3Node {
    const at = this.flashAt;
    const side = vec3(at.z.negate(), 0, at.x);
    // Across and up, as tangents, so that it stands upright wherever it is.
    const ahead = max(dot(direction, vec3(at.x, 0, at.z)), 0.02);
    const [x, y] = [dot(direction, side).div(ahead), direction.y.div(ahead)];
    const top = this.flashNear;
    const jag = (scale: number, size: number, shift: number) => texture(this.map, vec2(y.div(top).mul(scale), this.flashSeed.mul(0.137).add(shift))).b.sub(0.5).mul(size);
    const wander = jag(0.35, 0.5, 0).add(jag(1.3, 0.2, 0.31)).add(jag(4.7, 0.07, 0.63)).mul(top);
    const thick = top.mul(0.0055).add(0.0011);
    const main = exp(x.sub(wander).abs().div(thick).negate()).mul(26).add(exp(x.sub(wander).abs().div(thick.mul(14)).negate()).mul(1.4));
    const fork = y.div(top).sub(0.52);
    const twig = exp(x.sub(wander).add(fork.mul(top).mul(0.7)).add(jag(3.1, 0.12, 0.8).mul(top)).abs().div(thick.mul(0.7)).negate()).mul(9).mul(smoothstep(0, -0.05, fork)).mul(smoothstep(-0.42, -0.1, fork));
    return vec3(0.82, 0.88, 1).mul(main.add(twig)).mul(smoothstep(top, top.mul(0.9), y)).mul(smoothstep(-0.01, 0.004, direction.y)).mul(smoothstep(0, 0.05, dot(direction, vec3(at.x, 0, at.z)))) as unknown as Vec3Node;
  }

  private createCloudShade(): FloatNode {
    const at = mapPosition.add(this.slant.mul(float(CLOUD_HEIGHT).sub(positionWorld.y))).div(CLOUD_MAP).add(this.drift) as unknown as Vec2Node;
    const where = texture(this.map, at).r.mul(0.86).add(texture(this.map, at.mul(4)).g.mul(0.14));
    return smoothstep(-0.02, 0.2, where.sub(this.clouds.mul(0.9).oneMinus())).mul(CLOUD_SHADE).oneMinus() as unknown as FloatNode;
  }

  /** The same for one spot, on the processor. */
  sunThroughClouds(x: number, z: number, y = 0): number {
    const { pixels } = this.map;
    if (!pixels) return 1;
    const { size, data } = pixels;
    const fall = CLOUD_HEIGHT - y;
    const [u, v] = [(x + this.slant.value.x * fall) / CLOUD_MAP + this.drift.value.x, (z + this.slant.value.y * fall) / CLOUD_MAP + this.drift.value.y];
    const read = (a: number, b: number, channel: number) => {
      const [p, q] = [(a - Math.floor(a)) * size - 0.5, (b - Math.floor(b)) * size - 0.5];
      const [i, j] = [Math.floor(p), Math.floor(q)];
      const at = (di: number, dj: number) => data[((((j + dj) % size) + size) % size * size + (((i + di) % size) + size) % size) * 4 + channel]! / 255;
      const [s, t] = [p - i, q - j];
      return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
    };
    const where = read(u, v, 0) * 0.86 + read(u * 4, v * 4, 1) * 0.14;
    const t = Math.min(Math.max((where - (1 - this.clouds.value * 0.9) + 0.02) / 0.22, 0), 1);
    return 1 - t * t * (3 - 2 * t) * CLOUD_SHADE;
  }

  /** Sets everything for a moment. Cheap, so it can be called each frame. */
  set(light: Daylight, { now, bolt }: Pick<Weather, 'now' | 'bolt'>): void {
    const { toSun, from, direct } = light;
    for (const { node, clouds } of this.clear) {
      node.sunPosition.value.set(toSun.x, toSun.y, toSun.z);
      node.cloudCoverage.value = clouds ? now.clouds * 0.88 : 0;
      node.cloudDensity.value = 0.34 + 0.4 * now.clouds;
    }
    this.toSun.value.set(toSun.x, Math.max(toSun.y, 0), toSun.z).normalize();
    this.sun.position.set(from.x, from.y, from.z).multiplyScalar(100);
    const strongest = Math.max(...direct, 1e-6);
    const flash = flashOf(bolt);
    this.sun.color.setRGB(direct[0] / strongest, direct[1] / strongest, direct[2] / strongest);
    this.sun.intensity = strongest;
    this.warm.value.copy(this.sun.color);
    this.dark.value = light.dark;
    this.glow.value = light.glow * (1 - now.veil);
    this.veil.value = now.veil;
    this.heavy.value = now.storm * 0.75 + now.rain * 0.25;
    // Level ground gets seven ninths of pi times what comes from straight above.
    this.gray.value = (light.sky * 9) / (7 * Math.PI);
    this.fogged.value = now.fog ** 2 * 1.1 + now.rain * 0.05;
    this.density.value = light.haze;
    this.brightest.value = 0.62 * light.sky + 0.02;
    this.clouds.value = now.clouds * (1 - now.veil);
    this.slant.value.set(from.x / from.y, from.z / from.y);
    this.flash.value = flash;
    this.flashAt.value.set(-Math.sin(bolt.bearing), 0, -Math.cos(bolt.bearing));
    this.flashSeed.value = bolt.seed % 97;
    // How high the clouds look from here: its foot is as far away as it struck.
    this.flashNear.value = Math.min(CLOUD_HEIGHT / Math.max(bolt.away, 1), 1.2);
    this.land.color.copy(LAND).multiplyScalar(light.total / Math.PI);
  }

  /** Lets the clouds travel, and draws the reflected sky again once it has changed enough. `atOnce` does not wait for that. */
  advance(dt: number, light: Daylight, { now }: Pick<Weather, 'now'>, atOnce = false): void {
    // The wind comes from the west.
    this.drift.value.x -= (dt * (4 + now.wind)) / CLOUD_MAP;
    this.drift.value.y += (dt * (1 + now.wind * 0.3)) / CLOUD_MAP;
    this.since += dt;
    const { drawn } = this;
    const moved = Math.abs(light.height - drawn.height) > (light.height > 12 ? 2 : 1) * WORTH.height && light.height > -14;
    const changed = Math.abs(now.veil - drawn.veil) > WORTH.cover || Math.abs(now.clouds - drawn.clouds) > WORTH.cover * 2 || Math.abs(now.fog - drawn.fog) > WORTH.cover;
    if (!atOnce && !((moved || changed) && this.since > REST)) return;
    this.since = 0;
    this.drawn = { height: light.height, veil: now.veil, clouds: now.clouds, fog: now.fog };
    (this.horizon as unknown as { textureNeedsUpdate: boolean }).textureNeedsUpdate = true;
    this.target = this.generator.fromScene(this.around, 0, 0.1, 2000, { size: 512, renderTarget: this.target }) as CubeRenderTarget;
  }

  /** Air between the camera and a surface takes on the color of the sky just above the horizon in that direction. */
  private createHaze(): Node {
    const toSurface = positionWorld.sub(cameraPosition);
    const way = atan(toSurface.z, toSurface.x).div(2 * Math.PI).add(0.5);
    const lost = exp(toSurface.length().mul(this.density).negate()).oneMinus();
    const air = this.horizon.sample(vec2(way, float(0.5)) as never).rgb.add(vec3(0.5, 0.55, 0.7).mul(this.flash).mul(0.4));
    const hazed = fog(air, lost);
    return vec4(min(hazed.rgb, vec3(BRIGHTEST_SURFACE)), hazed.a);
  }
}
