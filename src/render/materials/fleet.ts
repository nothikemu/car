import { CanvasTexture, FrontSide, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, SRGBColorSpace, Vector4, type Node } from 'three/webgpu';
import { abs, attribute, cameraPosition, clamp, float, floor, Fn, If, max, mix, mod, mx_noise_float, normalize, normalWorldGeometry, output, positionGeometry, positionWorld, select, smoothstep, step, texture, transformNormalToView, varying, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { LAMPS_FROM, type DentedFleet } from '../dents';
import { uniformArray } from '../uniforms';
import { MOVES } from '../motion-blur';
import type { NightLights } from '../night';
import { isGone, throughHaze } from '../spokes';
import { throughGlass } from './through-glass';

type Vec4 = readonly [number, number, number, number];
interface Look {
  /** Color and metalness, then roughness, lacquer, and how much headlight comes straight back. */
  color: Vec4;
  surface: Vec4;
}

/** How each material of models/fleet.py looks. Paint gets its color from the car. */
const LOOKS: Record<string, Look> = {
  paint: { color: [0, 0, 0, 0.35], surface: [0.36, 1, 0, 0] },
  glass: { color: [0.006, 0.007, 0.008, 0], surface: [0.05, 1, 0, 0] },
  trim: { color: [0.012, 0.012, 0.013, 0], surface: [0.72, 0, 0, 0] },
  tire: { color: [0.017, 0.017, 0.018, 0], surface: [0.88, 0, 0, 0] },
  rim: { color: [0.2, 0.203, 0.21, 0.85], surface: [0.36, 0.4, 0, 0] },
  brake: { color: [0.42, 0.41, 0.4, 0.9], surface: [0.38, 0, 0, 0] },
  caliper: { color: [0.3, 0.03, 0.012, 0], surface: [0.4, 0.6, 0, 0] },
  headlight: { color: [0.62, 0.66, 0.7, 0], surface: [0.1, 1, 0.6, 0] },
  taillight: { color: [0.32, 0.008, 0.006, 0], surface: [0.2, 1, 3, 0] },
  exhaust: { color: [0.27, 0.24, 0.22, 1], surface: [0.3, 0, 0, 0] },
  plate: { color: [0.55, 0.55, 0.53, 0], surface: [0.4, 0, 6, 0] },
  indicator: { color: [0.42, 0.13, 0.01, 0], surface: [0.2, 1, 2, 0] },
  cargo: { color: [0.55, 0.55, 0.53, 0], surface: [0.5, 0, 0.2, 0] },
  chrome: { color: [0.5, 0.5, 0.51, 1], surface: [0.24, 0, 0, 0] },
  floor: { color: [0.011, 0.011, 0.011, 0], surface: [0.9, 0, 0, 0] },
};

/** Lamps: how bright with the lights on, and what braking adds. Headlights are meant to be seen from the front. */
const HEADLIGHT = 34;
const RUNNING = 1.1;
const TAILLIGHT = 1.2;
const BRAKELIGHT = 5.5;
const BLINKER = 5;

/** Size of the disc behind a race number, on the doors and on the roof, in meters. */
const DISC = { door: 0.235, roof: 0.27 };

/**
 * One material for every car that is not the player's. Each car brings its place as three rows of a matrix, its paint, a
 * second color with a race number, and what its lamps do.
 */
export function createFleetMaterial(kinds: readonly string[], night: NightLights, dents: DentedFleet): MeshPhysicalNodeMaterial {
  const [row0, row1, row2] = ['row0', 'row1', 'row2'].map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
  const paint = varying(attribute<'vec4'>('paint', 'vec4'));
  const livery = varying(attribute<'vec4'>('livery', 'vec4'));
  const signal = varying(attribute<'vec4'>('signal', 'vec4'));
  const bent = attribute<'vec4'>('bent', 'vec4');
  // Only sixteen of these fit, and they are all taken. So the number that tells of broken lamps travels along here.
  const extra = varying(vec3(attribute<'vec2'>('look', 'vec2'), bent.w));
  // Where the number sits on this car: z and y on the door, z on the roof, and where the roof begins.
  const spots = varying(attribute<'vec4'>('spots', 'vec4'));
  const own = varying(positionGeometry);
  const room = varying(attribute<'vec4'>('room', 'vec4'));
  // The camera in the car's frame: the rows of its matrix hold a turn and a place, which are easy to undo.
  const away = cameraPosition.sub(vec3(row0.w, row1.w, row2.w));
  const eye = varying(vec3(vec3(row0.x, row1.x, row2.x).dot(away), vec3(row0.y, row1.y, row2.y).dot(away), vec3(row0.z, row1.z, row2.z).dot(away)));
  const face = varying(attribute<'vec3'>('normal', 'vec3'));

  const material = new MeshPhysicalNodeMaterial();
  material.name = 'fleet';
  // Dents move a point and turn its normal, so both are worked out together.
  const turned = varyingProperty('vec4', 'fleetNormal') as unknown as Node<'vec4'> & { assign(v: unknown): void };
  const worn = turned.w;
  material.positionNode = Fn(() => {
    const { place: at, normal: n, worn: gone } = dents.bend(positionGeometry as unknown as Node<'vec3'>, attribute<'vec3'>('normal', 'vec3') as unknown as Node<'vec3'>, bent as unknown as Node<'vec4'>);
    turned.assign(vec4(row0.xyz.dot(n), row1.xyz.dot(n), row2.xyz.dot(n), gone));
    return vec3(row0.xyz.dot(at).add(row0.w), row1.xyz.dot(at).add(row1.w), row2.xyz.dot(at).add(row2.w));
  })();
  const normal = normalize(turned.xyz);
  material.normalNode = transformNormalToView(normal);
  // The lacquer has normals of its own, and would take the ones from before the car was turned.
  material.clearcoatNormalNode = transformNormalToView(normal);

  const kind = floor(extra.y.add(0.5)).toInt();
  const sky = extra.x;
  const table = (pick: (look: Look) => Vec4) => uniformArray<'vec4'>(kinds.map((name) => new Vector4(...pick(LOOKS[name]!))), 'vec4').element(kind) as unknown as Node<'vec4'>;
  const color = table((look) => look.color).toVar();
  const surface = table((look) => look.surface).toVar();
  const is = (name: string) => kind.equal(kinds.indexOf(name));

  // Paint, two stripes along the middle, and the number in a white disc.
  const racing = step(0.5, livery.w);
  const side = abs(own.x);
  const stripes = smoothstep(0.055, 0.06, side).mul(smoothstep(0.255, 0.25, side)).mul(smoothstep(0.25, 0.4, max(face.y, abs(face.z).mul(0.8)))).mul(racing);
  const painted = mix(paint.rgb, livery.rgb, stripes);
  const onDoor = vec2(select(own.x.greaterThan(0), own.z.sub(spots.x).negate(), own.z.sub(spots.x)), own.y.sub(spots.y)).div(DISC.door);
  const onRoof = vec2(own.x, own.z.sub(spots.z).negate()).div(DISC.roof);
  const above = step(spots.w, own.y);
  const spot = mix(onDoor, onRoof, above);
  const facing = mix(step(0.75, abs(face.x)), step(0.75, face.y), above);
  const { disc, ink } = raceNumber(spot, livery.w);
  const number = mix(vec3(0.62), vec3(0.012), ink);
  const body = mix(painted, number, disc.mul(facing).mul(racing));
  // Scratches: first down to the gray primer, then to the metal. As on the player's car, see createPaint in car.ts.
  const bare = Fn(() => {
    const out = vec2(0).toVar();
    If(is('paint').and(worn.greaterThan(0.01)), () => {
      const lines = mx_noise_float(own.mul(vec3(40, 240, 2.6))).add(mx_noise_float(own.mul(vec3(12, 75, 1.3))).mul(0.8));
      const through = smoothstep(0.08, 0.42, lines.mul(0.8).add(worn.mul(1.25)).sub(0.42));
      out.assign(vec2(through, smoothstep(0.55, 0.95, through.mul(worn.add(0.35)))));
    });
    return out;
  })().toVar();
  const scraped = mix(mix(body, vec3(0.2, 0.195, 0.19), bare.x), vec3(0.42, 0.42, 0.43), bare.y);
  const base = select(is('paint'), scraped, color.rgb).toVar();
  const metal = select(is('paint'), mix(paint.w.mul(disc.mul(facing).mul(racing).oneMinus()).mul(bare.x.oneMinus()), float(0.85), bare.y), color.w);

  material.colorNode = base;
  material.metalnessNode = metal;
  material.roughnessNode = mix(surface.x, mix(float(0.72), float(0.42), bare.y), bare.x);
  material.clearcoatNode = surface.y.mul(bare.x.oneMinus());
  material.clearcoatRoughnessNode = float(0.04);
  material.aoNode = sky;
  material.shadowSide = FrontSide;

  // On wheels the same number says how many of the spokes have become a haze, and the place of the number how large the rim is.
  material.maskNode = is('rim').and(isGone(signal.w as unknown as Node<'float'>, spots.x as unknown as Node<'float'>).greaterThan(0.5)).not();

  // Lamps that burn, and what street lamps and the player's headlights leave on the rest.
  const [brake, left, right, lights] = [signal.x, signal.y, signal.z, signal.w];
  const toEye = normalize(cameraPosition.sub(positionWorld));
  const ahead = max(normal.dot(toEye), 0);
  // Below zero the whole car is off.
  const burning = max(lights, 0);
  // Broken ones stay dark: the bits of a number say which.
  const broken = floor(extra.z.add(0.5).div(LAMPS_FROM));
  const works = (left: number, right: number) => select(own.x.lessThan(0), mod(floor(broken.div(left)), 2), mod(floor(broken.div(right)), 2)).oneMinus();
  const front = is('headlight').select(burning.mul(HEADLIGHT).mul(ahead.mul(ahead)).add(lights.equal(0).select(float(RUNNING), float(0))).mul(works(1, 2)), 0);
  const back = is('taillight').select(burning.mul(TAILLIGHT).add(brake.mul(BRAKELIGHT)).mul(works(4, 8)), 0);
  const blink = is('indicator').select(select(own.x.greaterThan(0), right, left).mul(BLINKER), 0);
  const glow = vec3(0.94, 0.97, 1).mul(front).add(vec3(1, 0.014, 0.008).mul(back)).add(vec3(1, 0.33, 0.02).mul(blink));
  const matte = night.shine(base.mul(metal.mul(0.8).oneMinus()).mul(sky) as unknown as Node<'vec3'>, { toCar: surface.z.add(0.05) as unknown as Node<'float'>, normal: normal as unknown as Node<'vec3'> });
  // Only glass has to look inside.
  const inside = Fn(() => {
    const seen = vec3(0).toVar();
    If(is('glass'), () => void seen.assign(throughGlass(own as unknown as Node<'vec3'>, own.sub(eye) as unknown as Node<'vec3'>, room as unknown as Node<'vec4'>)));
    return seen;
  })() as unknown as Node<'vec3'>;
  material.emissiveNode = glow.add(matte).add(inside).add(night.glints(normalWorldGeometry as Node<'vec3'>).mul(surface.y).mul(sky));
  material.outputNode = vec4(output.rgb, MOVES);
  return material;
}

/** Spokes that spin too fast to be seen one by one. Takes the same cars as `createFleetMaterial`. */
export function createSpokeHazeMaterial(): MeshStandardNodeMaterial {
  const [row0, row1, row2] = ['row0', 'row1', 'row2'].map((name) => attribute<'vec4'>(name, 'vec4')) as unknown as [Node<'vec4'>, Node<'vec4'>, Node<'vec4'>];
  const material = new MeshStandardNodeMaterial({ roughness: 0.42 });
  throughHaze(material);
  const [at, n] = [positionGeometry, attribute<'vec3'>('normal', 'vec3')];
  material.positionNode = vec3(row0.xyz.dot(at).add(row0.w), row1.xyz.dot(at).add(row1.w), row2.xyz.dot(at).add(row2.w));
  material.normalNode = transformNormalToView(normalize(varying(vec3(row0.xyz.dot(n), row1.xyz.dot(n), row2.xyz.dot(n)))));
  material.colorNode = vec3(...(LOOKS.rim!.color.slice(0, 3) as [number, number, number]));
  material.metalnessNode = float(LOOKS.rim!.color[3]);
  material.opacityNode = varying(attribute<'vec2'>('look', 'vec2').x).mul(varying(attribute<'vec4'>('signal', 'vec4').w));
  return material;
}

/** A white disc with a number of one or two digits. `at` runs from -1 to 1 across the disc. */
function raceNumber(at: Node<'vec2'>, value: Node<'float'>): { disc: Node<'float'>; ink: Node<'float'> } {
  const digits = drawDigits();
  const whole = floor(value.add(0.5));
  const two = step(9.5, whole);
  // Width and height of a digit with its margins. One alone may be larger.
  const half = mix(float(0.5), float(0.74), two);
  const tall = mix(float(1.72), float(1.34), two);
  // Which of the two digits, and where in it.
  const across = at.x.div(half);
  const second = step(0, across);
  const digit = select(two.greaterThan(0.5), select(second.greaterThan(0.5), mod(whole, 10), floor(whole.div(10))), whole);
  const u = select(two.greaterThan(0.5), clamp(across.sub(second), -1, 0).add(1), clamp(across.mul(0.5).add(0.5), 0, 1));
  const v = clamp(at.y.div(tall).add(0.5), 0, 1);
  const within = step(abs(across), 1).mul(step(abs(at.y), tall.mul(0.5)));
  const ink = texture(digits, vec2(digit.add(u).div(10), v)).r.mul(within);
  return { disc: smoothstep(1, 0.97, at.length()) as unknown as Node<'float'>, ink: ink as unknown as Node<'float'> };
}

function drawDigits(): CanvasTexture {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 192 });
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, 1280, 192);
  pen.fillStyle = '#fff';
  pen.font = "800 176px 'Overpass Variable', sans-serif";
  pen.textAlign = 'center';
  pen.textBaseline = 'alphabetic';
  for (let i = 0; i < 10; i++) pen.fillText(String(i), i * 128 + 64, 160, 116);
  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = 4;
  return picture;
}
