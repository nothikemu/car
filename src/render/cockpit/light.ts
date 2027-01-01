import {
  ClampToEdgeWrapping,
  Color,
  Data3DTexture,
  DataTexture,
  DirectionalLight,
  FrontSide,
  LightingNode,
  LinearFilter,
  Matrix4,
  MeshPhysicalNodeMaterial,
  RGBAFormat,
  RepeatWrapping,
  UnsignedByteType,
  Vector3,
  Vector4,
  type Node,
  type NodeBuilder,
  type Object3D,
  type Texture,
} from 'three/webgpu';
import {
  Fn,
  add,
  attribute,
  bentNormalView,
  cameraWorldMatrix,
  clamp,
  clearcoatNormalView,
  clearcoatRoughness,
  dot,
  float,
  interleavedGradientNoise,
  lights,
  max,
  min,
  mix,
  normalView,
  normalViewGeometry,
  output,
  pmremTexture,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  pow4,
  roughness,
  screenCoordinate,
  smoothstep,
  texture,
  texture3D,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  vogelDiskSample,
} from 'three/tsl';
import type { CockpitModel, Triple } from './model';

type Vec3Node = Node<'vec3'>;
type FloatNode = Node<'float'>;

/** Things on this layer are seen by the driver but cast no shadow outside the car. */
export const CABIN_LAYER = 1;
/** Things on this layer throw shadows inside the cabin. */
export const SHADE_LAYER = 3;

/** The cabin as a box, for finding which part of it a reflection shows. In the car's frame. */
const BOX_MIN = new Vector3(-0.76, 0.22, -0.62);
const BOX_MAX = new Vector3(0.76, 1.235, 1.25);

/** Half the width of the area the cabin's own shadow map covers, in meters, and the map's size. */
const SHADOW_REACH = 1.15;
const SHADOW_PIXELS = 2048;
const SHADOW_CENTER = new Vector3(0, 0.85, 0.1);
/** The sun is half a degree wide, so its shadows blur by about a hundredth of the distance to whatever casts them. */
const SHADOW_BLUR = 3.6;
const SHADOW_TAPS = 12;

/** Share of light that gets through the car's glass. */
const GLASS = 0.8;
/** Glints are cut to this, like those outside, see world/sky.ts. */
const BRIGHTEST = 9;
/** What opaque parts of the cabin leave in the picture's unused fourth channel. Drops on the glass must not show them. */
export const INSIDE = 0;

/**
 * Light inside the car.
 *
 * What arrives at each point from outside was worked out ahead of time by models/bake: how much, from which direction,
 * and how much of it after bouncing off tan leather. Here that is multiplied by the sky and sun of the moment. Direct
 * sun is separate, with a shadow map fine enough to draw the edge of a steering wheel spoke.
 */
export class CabinLight {
  /** Lights only the cabin. Its direction and brightness follow the sun, or a street lamp at night. */
  readonly sun = new DirectionalLight(0xffffff, 1);

  /** Light on the cabin compared to the view outside. A camera set for the road shows the cabin too dark; eyes do not. */
  readonly gain = uniform(1);
  /** The same for the one light that shines straight in. */
  sunGain = 1.6;
  /** Light from the lit dials, the screen and the strips. */
  /** Where the hands hold the rim, as angles in its own frame, and how firmly: right, then left. */
  readonly grips = uniform(new Vector4(0, 0, Math.PI, 0));
  readonly glow = [uniform(new Color(0)), uniform(new Color(0)), uniform(new Color(0))] as const;

  private readonly worldToCar = uniform(new Matrix4());
  private readonly sunToward = uniform(new Vector3(0, 1, 0));
  private readonly sunLight = uniform(new Color());
  /** Where the sun or lamp is, in the world, and its light outside the glass. */
  readonly sunInWorld = uniform(new Vector3(0, 1, 0));
  readonly sunOutside = uniform(new Color());
  /** Every lookup of the sky in a shader, so that all of them can be pointed at another one. */
  private readonly skies: { value: Texture }[] = [];
  private readonly panorama: Texture;
  private readonly roughest: number;
  private readonly grid: Texture[];
  private readonly lightsNode;

  /** The point being drawn, in the car's frame. */
  readonly carPosition: Vec3Node = varying(this.worldToCar.mul(vec4(positionWorld, 1)).xyz);

  constructor(
    private readonly model: CockpitModel,
    private sky: Texture,
  ) {
    this.panorama = pictureOf(model.panorama);
    this.roughest = model.panorama.roughness.length - 1;
    this.grid = model.grid.layers.map((layer) => blockOf(layer, model.grid.size));

    const { sun } = this;
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_PIXELS, SHADOW_PIXELS);
    const { camera } = sun.shadow;
    camera.left = camera.bottom = -SHADOW_REACH;
    camera.right = camera.top = SHADOW_REACH;
    camera.near = 0.1;
    camera.far = 6;
    camera.layers.set(SHADE_LAYER);
    // More than the unevenness of padded leather, which would shade itself in patches where the sun grazes it.
    sun.shadow.normalBias = 0.0026;
    sun.shadow.bias = 0.00012;
    sun.shadow.radius = SHADOW_BLUR;
    sun.shadow.filterNode = softEdges as never;
    this.lightsNode = lights([sun]);
  }

  /** Changes the sky that shines in, for example from day to night. */
  setSky(sky: Texture): void {
    this.sky = sky;
    for (const lookup of this.skies) lookup.value = sky;
  }

  /**
   * Call each frame once the car has its place. `toward` points at the sun or lamp in the world, and `light` is what
   * reaches a surface facing it outside the car.
   */
  update(car: Object3D, toward: Vector3, light: Color): void {
    this.worldToCar.value.copy(car.matrixWorld).invert();
    this.sunToward.value.copy(toward).transformDirection(this.worldToCar.value);
    this.sunLight.value.copy(light).multiplyScalar(GLASS * Math.max(this.sunGain, this.gain.value));
    this.sunInWorld.value.copy(toward);
    this.sunOutside.value.copy(light);

    const { sun } = this;
    sun.color.copy(light);
    sun.intensity = GLASS * this.sunGain;
    sun.target.position.copy(SHADOW_CENTER).applyMatrix4(car.matrixWorld);
    sun.position.copy(toward).multiplyScalar(3).add(sun.target.position);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  /**
   * Gives a material this light instead of the scene's. `moving` parts read the light in the air around them, and
   * `held` ones are shaded by the driver's hands.
   */
  shine(material: CabinMaterial, moving: boolean, held = false): void {
    material.lightsNode = this.lightsNode;
    material.cabinLight = new CabinLightNode(this, moving, held);
    material.fog = false;
    // A mirrored sun is thousands of times brighter than anything around it and would flood the picture with glare.
    material.outputNode = vec4(min(output.rgb, vec3(BRIGHTEST)), material.transparent ? output.a : INSIDE);
    material.shadowSide = FrontSide;
  }

  /** Turns a direction in the current camera's view into the world's frame, and one from there into the car's. */
  toWorld(direction: Vec3Node): Vec3Node {
    return cameraWorldMatrix.mul(vec4(direction, 0)).xyz;
  }
  toCar(world: Vec3Node): Vec3Node {
    return this.worldToCar.mul(vec4(world, 0)).xyz.normalize();
  }

  /** What the world outside looks like in a direction, blurred. */
  private outside(world: Vec3Node, blur: FloatNode): Vec3Node {
    const lookup = pmremTexture(this.sky, world, blur);
    this.skies.push(lookup as unknown as { value: Texture });
    return (lookup as unknown as Vec3Node).mul(GLASS).mul(this.gain);
  }

  private carToWorld(direction: Vec3Node): Vec3Node {
    // The turn is its own inverse, transposed.
    return vec4(direction, 0).mul(this.worldToCar).xyz;
  }

  /**
   * How strongly bounced sunlight fills the cabin with the sun where it is, compared to an average direction. `toward`
   * points to where the sun helps most, and is longer the more it matters. The curve is smooth and never reaches zero:
   * a straight line through the same two values does, and leaves black patches in the shade.
   */
  private swing(toward: Vec3Node): FloatNode {
    const matters = toward.length().clamp(0.001, 0.95).toConst();
    const alike = toward.dot(this.sunToward).div(matters).mul(0.5).add(0.5).clamp(0, 1);
    const power = matters.mul(2).add(1);
    const even = matters.oneMinus().div(matters.add(1));
    return even.add(even.oneMinus().mul(power.add(1)).mul(pow(alike, power))) as FloatNode;
  }

  /** Light arriving from all around at a fixed point, with the bake's detail. In units of brightness, not yet times pi. */
  bakedLight(): Vec3Node {
    const { brightest } = this.model;
    const [sky, from, bounce, toward] = LIGHT_ATTRIBUTES.map(stored) as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];

    const direction = from.xyz.mul(2).sub(1).toVar();
    const focus = direction.length().clamp(0.001, 1);
    const reached = sky.rgb.mul(sky.rgb).mul(brightest.sky);
    // Light through one far window comes from a narrow patch of sky, light on the dash top from half of it.
    const daylight = reached.mul(this.outside(this.carToWorld(direction.div(focus)), float(1).sub(focus.mul(focus).mul(0.35))));

    // Leather grain and creases catch light that comes from one side.
    const shaded = this.toCar(this.toWorld(normalView));
    const smooth = this.toCar(this.toWorld(normalViewGeometry));
    const relief = clamp(shaded.dot(direction).add(0.12).div(max(smooth.dot(direction).add(0.12), 0.1)), 0.25, 1.9);

    const warm = this.faded(bounce.rgb.mul(bounce.rgb)).mul(brightest.bounce).mul(this.sunLight).mul(this.swing(toward.xyz.mul(2).sub(1))).div(4 * Math.PI);
    const lamps = vec3(from.w, bounce.w, toward.w);
    return daylight.add(warm).mul(relief).add(this.glowLight(lamps));
  }

  /** Light off tan leather, a little less vivid than it left: film turns it to rust otherwise. */
  private faded(light: Vec3Node): Vec3Node {
    return mix(vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), light, 0.62) as Vec3Node;
  }

  private glowLight(roots: Vec3Node): Vec3Node {
    const lamps = roots.mul(roots).mul(this.model.brightest.glow).toVar();
    return add(this.glow[0].mul(lamps.x), this.glow[1].mul(lamps.y), this.glow[2].mul(lamps.z)) as Vec3Node;
  }

  /** The same for something that moves through the cabin, from points in the air around it. */
  airLight(normal: Vec3Node): Vec3Node {
    const { grid, brightest, bounce } = this.model;
    const size = new Vector3(...grid.size);
    const at = this.carPosition.sub(vec3(...grid.min)).div(vec3(...grid.step)).add(0.5).div(vec3(size.x, size.y, size.z));
    const [sky, from, warm, warmFrom] = this.grid.map((layer) => texture3D(layer as Data3DTexture, at).toVar()) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
    const facing = (direction: Vec3Node) => max(normal.dot(direction).mul(2).add(1), 0.03);

    const skyward = from.xyz.mul(2).sub(1).toVar();
    const daylight = sky.rgb.mul(sky.rgb).mul(facing(skyward)).mul(this.outside(this.carToWorld(skyward.normalize()), float(0.85)));
    const bounced = this.faded(warm.rgb.mul(warm.rgb))
      .mul(brightest.bounce)
      .mul(facing(warmFrom.xyz.mul(2).sub(1)))
      .mul(this.sunLight)
      .mul(this.swing(vec3(...bounce.toward)))
      .div(4 * Math.PI);
    return daylight.add(bounced).add(this.glowLight(vec3(from.w, warm.w, warmFrom.w)));
  }

  /** Shade that the hands throw on the rim where they hold it. Baked light cannot know where they are. */
  underHands(): FloatNode {
    const at = positionLocal;
    const around = at.y.atan(at.x);
    const shade = (grip: FloatNode, firm: FloatNode) => {
      const off = around.sub(grip).add(Math.PI).div(2 * Math.PI).fract().sub(0.5).mul(2 * Math.PI).abs();
      return smoothstep(0.42, 0.2, off).mul(firm);
    };
    const hidden = max(shade(this.grips.x, this.grips.y), shade(this.grips.z, this.grips.w));
    return float(1).sub(hidden.mul(smoothstep(0.115, 0.15, at.xy.length())).mul(0.62));
  }

  /**
   * What a shiny surface mirrors along `ray` (in the current camera's view): the cabin where it is in the way, and the
   * world outside where there is a window.
   */
  reflection(ray: Vec3Node, blur: FloatNode): Vec3Node {
    const world = this.toWorld(ray).normalize().toVar();
    const inside = this.toCar(world).toVar();

    // Follow the ray to the walls of the box, then look at that spot from where the picture was taken.
    const position = clamp(this.carPosition, BOX_MIN, BOX_MAX);
    const safe = inside.sign().mul(max(inside.abs(), 1e-4));
    const reach = max(vec3(BOX_MAX).sub(position).div(safe), vec3(BOX_MIN).sub(position).div(safe));
    const hit = position.add(inside.mul(min(reach.x, min(reach.y, reach.z))));
    const look = hit.sub(vec3(...this.model.panorama.center)).normalize();

    const level = clamp(blur.mul(blur.mul(-1.3136).add(5.3136)), 0, this.roughest);
    const seen = mix(this.picture(look, level.floor()), this.picture(look, min(level.floor().add(1), this.roughest)), level.fract()).toVar();

    // The picture was taken under an even sky, so scale it to today's.
    const around = this.outside(this.carToWorld(vec3(0, 0.35, -0.94)), float(1)).mul(0.6).add(this.sunLight.mul(this.swing(vec3(...this.model.bounce.toward)).div(4 * Math.PI)));
    const cabin = seen.rgb.mul(seen.rgb).mul(this.model.brightest.bounce).mul(around);
    return cabin.add(this.outside(world, blur).mul(seen.a));
  }

  private picture(direction: Vec3Node, level: FloatNode): Node<'vec4'> {
    const { height } = this.model.panorama;
    const around = direction.x.atan(direction.z.negate()).div(2 * Math.PI);
    const down = clamp(direction.y.clamp(-1, 1).acos().div(Math.PI), 0.5 / height, 1 - 0.5 / height);
    return texture(this.panorama, vec2(around, down.add(level).div(this.roughest + 1))).level(float(0));
  }
}

/** Physically based material lit by the cabin instead of the open sky. */
export class CabinMaterial extends MeshPhysicalNodeMaterial {
  cabinLight: CabinLightNode | null = null;

  override setupEnvironment(): never {
    // three.js takes any lighting node here, though its types only know its own.
    return this.cabinLight as never;
  }
}

/** Feeds the cabin's light into three.js's lighting: soft light from all around, and reflections. */
class CabinLightNode extends LightingNode {
  constructor(
    private readonly light: CabinLight,
    private readonly moving: boolean,
    private readonly held: boolean,
  ) {
    super();
  }

  override setup(builder: NodeBuilder): null {
    const { light, moving, held } = this;
    const { material } = builder as unknown as { material: MeshPhysicalNodeMaterial & { useAnisotropy?: boolean } };
    const context = builder.context as { irradiance: Vec3Node; radiance: Vec3Node; lightingModel: { clearcoatRadiance?: Vec3Node } };
    const sky = stored('sky');
    const covered = held ? light.underHands().toVar() : float(1);

    if (moving) {
      const shade = sky.r.mul(sky.r).mul(covered);
      const normal = light.toCar(light.toWorld(normalView));
      context.irradiance.addAssign(light.airLight(normal).mul(shade).mul(Math.PI));
    } else {
      context.irradiance.addAssign(light.bakedLight().mul(Math.PI));
    }

    // Deep in a crease there is nothing to mirror but the crease.
    const open = clamp(sky.a.mul(1.25).sub(0.12), 0, 1).mul(covered);
    const mirrored = (normal: Vec3Node, blur: FloatNode) => {
      const ray = pow4(blur).mix(positionViewDirection.negate().reflect(normal), normal).normalize();
      return light.reflection(ray, blur).mul(open);
    };
    context.radiance.addAssign(mirrored(material.useAnisotropy ? (bentNormalView as Vec3Node) : normalView, roughness as FloatNode));
    context.lightingModel.clearcoatRadiance?.addAssign(mirrored(clearcoatNormalView as Vec3Node, clearcoatRoughness as FloatNode));
    return null;
  }
}

/** Names of the light bytes each point carries, see model.ts. */
export const LIGHT_ATTRIBUTES = ['sky', 'skyFrom', 'bounce', 'bounceToward'] as const;

/**
 * Reads one of them. On triangles smaller than a pixel, such as stitches, the graphics card reads past their corners,
 * and values outside the stored range would light up as white specks.
 */
function stored(name: (typeof LIGHT_ATTRIBUTES)[number]): Node<'vec4'> {
  return clamp(attribute<'vec4'>(name, 'vec4'), 0, 1);
}

/** Shadow edges blurred over a small disc, turned per pixel so the steps between samples do not show. */
const softEdges = /*@__PURE__*/ Fn(({ depthTexture, shadowCoord, shadow }: { depthTexture: Texture; shadowCoord: Vec3Node; shadow: { mapSize: { width: number }; radius: number } }) => {
  const turn = interleavedGradientNoise(screenCoordinate.xy).mul(2 * Math.PI);
  const reach = shadow.radius / shadow.mapSize.width;
  let sum: FloatNode = float(0);
  for (let i = 0; i < SHADOW_TAPS; i++) {
    const at = shadowCoord.xy.add(vogelDiskSample(float(i) as never, float(SHADOW_TAPS) as never, turn).mul(reach));
    sum = sum.add(texture(depthTexture, at).compare(shadowCoord.z) as unknown as FloatNode);
  }
  return sum.div(SHADOW_TAPS);
});

function pictureOf({ width, height, roughness: levels, pixels }: CockpitModel['panorama']): DataTexture {
  const picture = new DataTexture(pixels, width, height * levels.length, RGBAFormat, UnsignedByteType);
  picture.wrapS = RepeatWrapping;
  picture.wrapT = ClampToEdgeWrapping;
  picture.minFilter = picture.magFilter = LinearFilter;
  picture.needsUpdate = true;
  return picture;
}

function blockOf(pixels: Uint8Array, [x, y, z]: Triple): Data3DTexture {
  const block = new Data3DTexture(pixels as Uint8Array<ArrayBuffer>, x, y, z);
  block.format = RGBAFormat;
  block.type = UnsignedByteType;
  block.minFilter = block.magFilter = LinearFilter;
  block.wrapS = block.wrapT = block.wrapR = ClampToEdgeWrapping;
  block.needsUpdate = true;
  return block;
}
