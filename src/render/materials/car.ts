import { CanvasTexture, Color, FrontSide, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, SRGBColorSpace, Vector4, type Material, type Node, type Texture } from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, dFdx, dFdy, dot, float, floor, Fn, fract, fwidth, If, max, mix, modelWorldMatrixInverse, mx_noise_float, normalGeometry, normalView, normalWorldGeometry, output, positionGeometry, positionView, positionViewDirection, positionWorld, sin, smoothstep, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from '../uniforms';
import { COLORS, FINISHES, RIMS, type Look } from '../../garage/paint';
import type { DentedBody } from '../dents';
import { MOVES } from '../motion-blur';
import type { NightLights } from '../night';
import { isGone, SpokeHaze } from '../spokes';
import { throughGlass } from './through-glass';
import { beads, wetness } from './wet';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;
type Vec3Node = Node<'vec3'>;

const rgb = (r: number, g: number, b: number) => new Color().setRGB(r, g, b);

/** Glow of the tail lamps with the lights on, and how much the brakes add. */
const TAIL_GLOW = 1.3;
const BRAKE_GLOW = 3.4;
/** Daytime running lights, by day and by night, and what one sees of a headlight that is on. */
const STRIP_GLOW = { day: 2.6, night: 5 };
const LAMP_GLOW = 30;

/** Parts shiny enough to show each street lamp as it goes by. */
const LACQUERED = new Set(['paint', 'glass', 'headlight', 'lens']);
/** Flakes of metal per meter of paint. */
const FLAKES = 720;
/** Two stripes along the middle of the car: meters from the middle to their inner and outer edge. */
const STRIPE = { from: 0.055, to: 0.255 };

export interface CarMaterials {
  /** What becomes of the spokes at speed. */
  haze: SpokeHaze;
  /** By the names used in models/coupe.py and models/bodywork.py. */
  byName: Record<string, Material>;
  setBrake(amount: number): void;
  /** How dirty the car is, 0 to 1, and with what. */
  setDirt(amount: number, color: readonly [number, number, number]): void;
  /** Height of the road under the car. */
  setGround(height: number): void;
  /** Paints the car. */
  setLook(look: Look): void;
  /** Tells what there is to see through its windows, see `Offer.room`. */
  setRoom(room: readonly [number, number, number, number]): void;
}

/** The model file only carries names. How each part looks is decided here. */
export function createCarMaterials(night: NightLights, body: DentedBody): CarMaterials {
  const brake = uniform(0);
  const dirt = { amount: uniform(0), color: uniform(rgb(0.2, 0.16, 0.11)) };
  /** Left in the first place, right in the second. */
  const bySide = (left: FloatNode, right: FloatNode) => positionGeometry.x.lessThan(0).select(left, right) as unknown as FloatNode;
  const lamps = body.lamps as unknown as Node<'vec4'>;
  const taillight = new MeshPhysicalNodeMaterial({ color: rgb(0.35, 0.006, 0.004), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  taillight.emissiveNode = brake.mul(BRAKE_GLOW).add(TAIL_GLOW).mul(uniform(rgb(1, 0.012, 0.006))).mul(bySide(lamps.z as unknown as FloatNode, lamps.w as unknown as FloatNode));

  // Baked per vertex by models/cars.py: the share of open sky each point can see.
  const openSky = attribute<'float'>('sky', 'float');
  // Wheels turn inside their arches, so the shade of the arch depends on height rather than on the wheel.
  const ground = uniform(0);
  const underArch = mix(1, 0.3, smoothstep(0.28, 0.66, positionWorld.y.sub(ground)));

  const paint = createPaint(body.scratched);
  const rim = { color: uniform(rgb(0.07, 0.072, 0.077)), metal: uniform(0.9), rough: uniform(0.34) };
  const accent = uniform(rgb(0.52, 0.035, 0.012));
  const tinted = (color: unknown, material: MeshStandardNodeMaterial): MeshStandardNodeMaterial => Object.assign(material, { colorNode: color });

  const byName: Record<string, MeshStandardNodeMaterial> = {
    paint: paint.material,
    glass: new MeshPhysicalNodeMaterial({ color: rgb(0.004, 0.005, 0.006), roughness: 0.03, ior: 1.52 }),
    trim: new MeshStandardNodeMaterial({ color: rgb(0.011, 0.011, 0.012), roughness: 0.74 }),
    floor: new MeshStandardNodeMaterial({ color: rgb(0.006, 0.006, 0.0065), roughness: 0.9 }),
    tire: new MeshStandardNodeMaterial({ color: rgb(0.017, 0.017, 0.018), roughness: 0.88 }),
    rim: tinted(rim.color, new MeshPhysicalNodeMaterial({ clearcoat: 0.6, clearcoatRoughness: 0.1 })),
    brake: new MeshStandardNodeMaterial({ color: rgb(0.42, 0.41, 0.4), metalness: 0.95, roughness: 0.36 }),
    caliper: tinted(accent, new MeshPhysicalNodeMaterial({ roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 })),
    accent: tinted(accent, new MeshPhysicalNodeMaterial({ roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.12 })),
    chrome: new MeshStandardNodeMaterial({ color: rgb(0.62, 0.62, 0.63), metalness: 1, roughness: 0.09 }),
    carbon: new MeshPhysicalNodeMaterial({ metalness: 0.4, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05 }),
    mesh: new MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.2 }),
    headlight: new MeshPhysicalNodeMaterial({ color: rgb(0.34, 0.36, 0.39), metalness: 0.5, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02 }),
    strip: new MeshPhysicalNodeMaterial({ color: rgb(0.62, 0.64, 0.68), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
    indicator: new MeshPhysicalNodeMaterial({ color: rgb(0.42, 0.13, 0.01), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }),
    exhaust: new MeshStandardNodeMaterial({ color: rgb(0.27, 0.24, 0.22), metalness: 1, roughness: 0.3 }),
    plate: new MeshStandardNodeMaterial({ roughness: 0.42 }),
    taillight,
  };
  const haze = new SpokeHaze(rim.color, rim.metal);
  const { rim: wheel, carbon, mesh, plate } = byName as Record<'rim' | 'carbon' | 'mesh' | 'plate', MeshPhysicalNodeMaterial>;
  wheel.metalnessNode = rim.metal;
  wheel.roughnessNode = rim.rough;
  // Spokes that have become a haze are left out.
  wheel.maskNode = isGone(haze.share, haze.radius).lessThan(0.5);
  carbon.colorNode = twill();
  const net = honeycomb();
  mesh.colorNode = mix(vec3(0.0025), vec3(0.02), net);
  plate.colorNode = texture(paintPlate(), uv()).rgb;

  const onWheels = new Set(['tire', 'rim', 'brake']);
  const dusty = new Set(['paint', 'trim', 'tire', 'rim', 'glass', 'plate', 'carbon', 'accent', 'chrome', 'exhaust']);
  const clean = new Set(['glass']);
  for (const [name, material] of Object.entries(byName)) {
    material.aoNode = onWheels.has(name) ? openSky.mul(underArch) : openSky;
    // Let the outside of the body cast the shadow. By default the inside does, and light leaks in under thin edges.
    material.shadowSide = FrontSide;
    if (material === taillight) continue;
    const { r, g, b } = material.color;
    let color = (material.colorNode ?? vec3(r, g, b)) as Vec3Node;
    if (dusty.has(name)) color = soil(material, color, dirt, onWheels.has(name) ? 0.8 : clean.has(name) ? -0.45 : 0);
    const metal = (material.metalnessNode ?? float(material.metalness)) as FloatNode;
    const matte = night.shine(color.mul(metal.mul(0.8).oneMinus()).mul(openSky) as Vec3Node, { toCar: 0 });
    material.emissiveNode = LACQUERED.has(name) ? matte.add(night.glints(normalWorldGeometry as Vec3Node).mul(openSky)) : matte;
  }

  // The player sits in it, whom `throughGlass` knows as number one.
  const room = uniform(new Vector4(0.88, 1.24, 0.56, 0.72 + 2));
  const { glass } = byName as Record<'glass', MeshPhysicalNodeMaterial>;
  // The glass has the car's own frame: its eye is the camera, brought into it.
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  glass.normalNode = rained(0.009);
  glass.emissiveNode = (glass.emissiveNode as Vec3Node).add(throughGlass(positionGeometry, positionGeometry.sub(eye) as unknown as Vec3Node, room as unknown as Node<'vec4'>));

  const lit = night.on.mul(night.headlights);
  const front = bySide(lamps.x as unknown as FloatNode, lamps.y as unknown as FloatNode);
  const facing = clamp(dot(normalView, positionViewDirection), 0, 1);
  const { headlight, strip } = byName as Record<'headlight' | 'strip', MeshPhysicalNodeMaterial>;
  headlight.emissiveNode = (headlight.emissiveNode as Vec3Node).add(vec3(0.94, 0.97, 1).mul(lit.mul(facing.mul(facing)).mul(LAMP_GLOW).mul(front)));
  strip.emissiveNode = vec3(0.92, 0.96, 1).mul(mix(STRIP_GLOW.day, STRIP_GLOW.night, night.on)).mul(front);

  // Clear covers over the lamps: nothing but what they mirror, most of it at a low angle.
  const lens = new MeshPhysicalNodeMaterial({ color: rgb(0.02, 0.02, 0.02), roughness: 0.02, transparent: true, depthWrite: false });
  lens.opacityNode = facing.oneMinus().pow(4).mul(0.8).add(0.07);

  for (const material of [...Object.values(byName), lens]) material.positionNode = body.bend();
  // The camera moves along with the car, so it must not smear with the road.
  for (const material of Object.values(byName)) material.outputNode = vec4(output.rgb, MOVES);

  return {
    haze,
    byName: { ...byName, lens },
    setDirt(amount, [r, g, b]) {
      dirt.amount.value = amount;
      dirt.color.value.setRGB(r, g, b);
    },
    setBrake: (amount) => void (brake.value = amount),
    setGround: (height) => void (ground.value = height),
    setRoom: ([belt, roof, seat, half]) => void room.value.set(belt, roof, seat, half + 2),
    setLook(look) {
      paint.set(look);
      const { light, metal, rough } = RIMS[look.rims];
      rim.color.value.setRGB(...light);
      rim.metal.value = metal;
      rim.rough.value = rough;
      accent.value.setRGB(...COLORS[look.accent]!.light);
    },
  };
}

/** Dust and mud from below, thickest behind the wheels and along the sills. `more` is how much quicker a part gets dirty. */
function soil(material: MeshStandardNodeMaterial, color: Vec3Node, { amount, color: soilColor }: { amount: FloatNode; color: unknown }, more: number): Vec3Node {
  const cover = Fn(() => {
    const out = float(0).toVar();
    If(amount.greaterThan(0.01), () => {
      const p = positionGeometry;
      const splashes = mx_noise_float(p.mul(vec3(9, 11, 5))).mul(0.5).add(mx_noise_float(p.mul(vec3(31, 37, 23))).mul(0.3));
      const low = smoothstep(1.05, 0.1, p.y).mul(0.75).add(0.16).add(more);
      out.assign(smoothstep(0.18, 0.62, amount.mul(low).mul(1.25).add(splashes.mul(0.32).mul(amount.sqrt()))).mul(0.92));
    });
    return out;
  })().toVar() as unknown as FloatNode;
  const wasRough = (material.roughnessNode ?? float(material.roughness)) as FloatNode;
  material.roughnessNode = mix(wasRough, float(0.94), cover);
  material.metalnessNode = mix((material.metalnessNode ?? float(material.metalness)) as FloatNode, float(0), cover);
  if (material instanceof MeshPhysicalNodeMaterial && (material.clearcoat > 0 || material.clearcoatNode)) material.clearcoatNode = mix((material.clearcoatNode ?? float(material.clearcoat)) as FloatNode, float(0), cover);
  const dirty = mix(color, soilColor as Vec3Node, cover) as unknown as Vec3Node;
  material.colorNode = dirty;
  return dirty;
}

/** Lacquer over a color, over metal flakes if the finish has any. `scratched` is the share of it that is gone. */
function createPaint(scratched: FloatNode): { material: MeshPhysicalNodeMaterial; set(look: Look): void } {
  const color = uniform(new Color());
  const angled = uniform(new Color());
  const stripe = uniform(new Color());
  const [striped, metal, rough, coat, flakes, shift] = [uniform(0), uniform(0), uniform(0.4), uniform(1), uniform(0), uniform(0)];
  const material = new MeshPhysicalNodeMaterial({ clearcoatRoughness: 0.025 });

  const facing = clamp(dot(normalView, positionViewDirection), 0, 1);
  const side = abs(positionGeometry.x);
  const edge = max(fwidth(side), 0.0015);
  const along = smoothstep(edge.negate(), edge, side.sub(STRIPE.from)).mul(smoothstep(edge, edge.negate(), side.sub(STRIPE.to)));
  const upward = smoothstep(0.25, 0.4, max(normalGeometry.y, abs(normalGeometry.z).mul(0.8)));
  const turned = mix(color, angled, facing.oneMinus().pow(1.6).mul(shift)) as unknown as Vec3Node;
  // Scratches run along the car. Under the paint there is primer, and under that metal.
  const bare = Fn(() => {
    const out = vec2(0).toVar();
    If(scratched.greaterThan(0.01), () => {
      const p = positionGeometry;
      const lines = mx_noise_float(p.mul(vec3(40, 240, 2.6))).add(mx_noise_float(p.mul(vec3(12, 75, 1.3))).mul(0.8)).add(mx_noise_float(p.mul(vec3(300, 420, 12))).mul(0.45));
      const worn = smoothstep(0.08, 0.42, lines.mul(0.75).add(scratched.mul(1.25)).sub(0.42));
      out.assign(vec2(worn, smoothstep(0.55, 0.95, worn.mul(scratched.add(0.35)))));
    });
    return out;
  })().toVar();
  const lacquer = mix(turned, stripe, along.mul(upward).mul(striped));
  material.colorNode = mix(mix(lacquer, vec3(0.2, 0.195, 0.19), bare.x), vec3(0.42, 0.42, 0.43), bare.y);
  material.metalnessNode = mix(mix(metal, float(0), bare.x), float(0.85), bare.y);
  material.roughnessNode = mix(rough, mix(float(0.72), float(0.42), bare.y), bare.x);
  material.clearcoatNode = coat.mul(bare.x.oneMinus());

  // Every flake lies a little differently, so each catches the sun from another side. From afar they melt into a sheen.
  const cell = positionGeometry.mul(FLAKES).toVar();
  const seed = floor(cell);
  const spread = fract(sin(vec3(dot(seed, vec3(127.1, 311.7, 74.7)), dot(seed, vec3(269.5, 183.3, 246.1)), dot(seed, vec3(113.5, 271.9, 124.6)))).mul(43758.5453)).sub(0.5);
  const near = smoothstep(1.6, 0.35, max(max(fwidth(cell.x), fwidth(cell.y)), fwidth(cell.z)));
  material.normalNode = normalView.add(spread.mul(flakes).mul(near).mul(0.55)).normalize();
  material.clearcoatNormalNode = rained();

  return {
    material,
    set(look) {
      const finish = FINISHES[look.finish];
      color.value.setRGB(...COLORS[look.color]!.light);
      // Pearl turns toward the next color of the rainbow where one looks along it.
      const hue = { h: 0, s: 0, l: 0 };
      color.value.getHSL(hue);
      angled.value.setHSL((hue.h + 0.11) % 1, Math.min(hue.s * 0.9 + 0.08, 1), Math.min(hue.l * 1.5 + 0.03, 0.8));
      if (look.stripe >= 0) stripe.value.setRGB(...COLORS[look.stripe]!.light);
      striped.value = look.stripe >= 0 ? 1 : 0;
      [metal.value, rough.value, coat.value, flakes.value, shift.value] = [finish.metal, finish.rough, finish.coat, finish.flakes, finish.shift];
    },
  };
}

/** The smooth surface of lacquer or glass, with drops of rain standing on it. */
function rained(size = 0.012): Vec3Node {
  return Fn(() => {
    const out = normalView.toVar();
    If(wetness.greaterThan(0.01), () => void out.assign(rainedOn(size)));
    return out;
  })() as unknown as Vec3Node;
}

function rainedOn(size: number): Vec3Node {
  const { slope } = beads(flat(), size);
  // Which way across and up lie on the picture follows from how the pattern runs over it.
  const at = flat();
  const [dx, dy] = [dFdx(positionView), dFdy(positionView)];
  const [ux, uy] = [dFdx(at), dFdy(at)];
  const turn = ux.x.mul(uy.y).sub(ux.y.mul(uy.x));
  const flip = turn.sign().div(max(turn.abs(), 1e-9));
  const across = dx.mul(uy.y).sub(dy.mul(ux.y)).mul(flip);
  const along = dy.mul(ux.x).sub(dx.mul(uy.x)).mul(flip);
  const tipped = normalView.add(across.normalize().mul(slope.x).add(along.normalize().mul(slope.y)).mul(0.85));
  return tipped.normalize() as unknown as Vec3Node;
}

/** Where a flat pattern lies on a part: across and up for what faces ahead or back, along and up for the flanks, across and along for what faces up. */
function flat(): Vec2Node {
  const n = abs(normalGeometry);
  const p = positionGeometry;
  const onEnd = n.z.greaterThan(max(n.x, n.y));
  const onSide = n.x.greaterThan(n.y);
  return onEnd.select(p.xy, onSide.select(p.zy, p.xz)) as unknown as Vec2Node;
}

/** A net of six-sided holes: 1 on its wires, 0 in between. */
function honeycomb(): FloatNode {
  const size = 0.0125;
  const at = flat().div(size).toVar();
  const ratio = vec2(1, Math.sqrt(3));
  const a = fract(at.div(ratio)).sub(0.5).mul(ratio);
  const b = fract(at.div(ratio).add(0.5)).sub(0.5).mul(ratio);
  const nearest = dot(a, a).lessThan(dot(b, b)).select(a, b) as unknown as Vec2Node;
  const q = abs(nearest);
  const away = max(q.x, q.x.mul(0.5).add(q.y.mul(Math.sqrt(3) / 2)));
  const blur = max(fwidth(at.x), fwidth(at.y)).mul(0.7);
  return mix(smoothstep(blur.negate(), blur, away.sub(0.4)), float(0.32), smoothstep(0.35, 1, blur)) as FloatNode;
}

/** Bundles of carbon fiber, over and under each other. */
function twill(): Vec3Node {
  const at = flat().div(0.0035).toVar();
  const over = fract(floor(at.x).add(floor(at.y)).mul(0.25)).lessThan(0.5);
  const round = over.select(fract(at.x), fract(at.y)).sub(0.5).abs() as unknown as FloatNode;
  const blur = smoothstep(0.4, 1.2, max(fwidth(at.x), fwidth(at.y)));
  const shade = mix(over.select(float(0.03), float(0.012)).mul(round.mul(-1.1).add(1)), float(0.017), blur);
  return vec3(shade) as unknown as Vec3Node;
}

/** The island's number plate. */
function paintPlate(): CanvasTexture {
  const [width, height] = [520, 112];
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#d9d7cf';
  pen.fillRect(0, 0, width, height);
  pen.strokeStyle = '#23221f';
  pen.lineWidth = 4;
  pen.beginPath();
  pen.roundRect(6, 6, width - 12, height - 12, 10);
  pen.stroke();
  pen.fillStyle = '#1d4a52';
  pen.fillRect(12, 12, 62, height - 24);
  pen.fillStyle = '#e8c04a';
  pen.beginPath();
  // An evening star, like the island's name.
  for (let i = 0; i < 8; i++) {
    const [r, a] = [i % 2 ? 8 : 24, (i * Math.PI) / 4 - Math.PI / 2];
    pen.lineTo(43 + Math.cos(a) * r, 56 + Math.sin(a) * r);
  }
  pen.fill();
  pen.fillStyle = '#23221f';
  pen.font = "700 84px 'Overpass Variable', sans-serif";
  pen.textAlign = 'center';
  pen.textBaseline = 'alphabetic';
  pen.letterSpacing = '6px';
  pen.fillText('VS 2718', 300, 86);
  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = 8;
  return picture;
}

/** Darkens the road under the car, where hardly any sky is visible. Baked from the model itself. */
export function createOcclusionMaterial(map: Texture): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  material.opacityNode = texture(map).r.oneMinus().mul(0.94);
  return material;
}
