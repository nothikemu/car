import { AdditiveBlending, Color, DoubleSide, MeshBasicNodeMaterial, type Material, type Node, type Texture } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  floor,
  fwidth,
  max,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  normalMap,
  normalView,
  normalWorldGeometry,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import type { Rgb } from '../../garage/paint';
import type { Trim } from '../../garage/trim';
import { CabinMaterial, type CabinLight } from './light';

type Vec2Node = Node<'vec2'>;
type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;
/** A color that can change later. */
type Tint = Vec3Node & { value: Color };

const rgb = (r: number, g: number, b: number) => new Color().setRGB(r, g, b);
const paint = (color: Color | Vec3Node): Vec3Node => (color instanceof Color ? vec3(color.r, color.g, color.b) : color);

/** Packed detail images from models/cockpit_textures.py, and the size of one tile in meters. */
export interface CockpitTextures {
  leather: Texture;
  suede: Texture;
  carbon: Texture;
  brushed: Texture;
  plastic: Texture;
  weave: Texture;
  carpet: Texture;
  /** Leather gathered along a double-stitched seam. */
  seam: Texture;
  /** The driver's gloves: seams, creases and holes, on a layout of their own. */
  glove: Texture;
  /** Fingerprints, dust, scratches and grime in the four channels. */
  wear: Texture;
}
const TILE = { leather: 0.2, suede: 0.12, carbon: 0.0168, brushed: 0.1, plastic: 0.04, weave: 0.022, carpet: 0.08, seam: 0.0248, wear: 0.4 };

/** Drawn by the game itself, see faces.ts and screens.ts. */
export interface CockpitPictures {
  dials: Record<'speed' | 'tach' | 'boost' | 'oil' | 'pressure' | 'water', Texture>;
  icons: Texture;
  /** One pixel per icon: the color it shines in, black when it is only printed. */
  iconLamps: Texture;
  mainScreen: Texture;
  roundScreen: Texture;
  labels: { vin: Texture; visor: Texture };
}

/** What the driver wears moves too, but the hands do not shade it the way they shade the wheel. */
const WORN = new Set(['glove', 'jacket', 'jacket_thread', 'snap']);
const DUST = rgb(0.3, 0.27, 0.23);
/** Meters across the glove's texture, from models/cockpit/hands.py. */
const GLOVE_WIDTH = 0.34;
/** The dials' light at full brightness, and the screens'. */
const DIAL_GLOW = 1;

export interface CockpitMaterials {
  /** Finds or makes the material for a part. `moving` parts turn with the steering wheel. */
  get(name: string, moving: boolean): Material;
  /** Backlight of dials and buttons, 0 to 1. */
  readonly backlight: { value: number };
  /** Brightness of the screens, set by the time of day. */
  readonly screens: { value: number };
  /** Shift lights, one value from 0 to 1 each. */
  readonly shiftLights: { array: unknown[] | null };
  readonly strip: { value: Color };
  /** Trims the cabin in other leather and thread, and lets another share of light through the dials. */
  trim(trim: Trim): void;
  /** The color of the body, for the parts of the cabin that are painted in it, and of its small colored parts. */
  match(body: Rgb, accent: Rgb): void;
}

export function createCockpitMaterials(light: CabinLight, textures: CockpitTextures, pictures: CockpitPictures): CockpitMaterials {
  const backlight = uniform(0.55);
  const screens = uniform(1);
  const strip = uniform(new Color(0));
  const dialGlow = uniform(1);
  const [hide, thread, mark, body, accent] = [0, 1, 2, 3, 4].map(() => uniform(new Color(0.1, 0.1, 0.1))) as unknown as (Vec3Node & { value: Color })[] as [Tint, Tint, Tint, Tint, Tint];
  const shiftLights = uniformArray<'float'>(Array.from({ length: 10 }, () => 0), 'float');

  const surface: Vec2Node = uv();
  /** One of the packed images, `turned` by a right angle if asked. */
  const read = (name: Exclude<keyof typeof TILE, 'wear'>, turned = false) => {
    const at = surface.div(TILE[name]);
    const packed = texture(textures[name], turned ? vec2(at.y, at.x) : at);
    return { slope: (turned ? packed.gr : packed.rg) as Vec2Node, rough: packed.b as FloatNode, tone: packed.a as FloatNode };
  };
  const bumps = (slope: Vec2Node, strength = 1) => normalMap(vec3(slope, 1), vec2(strength)) as unknown as Vec3Node;
  const wear = texture(textures.wear, surface.div(TILE.wear));

  /** Set while making materials for the steering wheel, which hands keep clean. */
  let handled = false;

  /** Dust gathers on what faces up, and dulls it. */
  const dusty = (color: Vec3Node, rough: FloatNode, share: number) => {
    const amount = handled ? share * 0.15 : share;
    const settled = smoothstep(0.15, 0.95, normalWorldGeometry.y).mul(wear.g).mul(amount * 0.6);
    return { color: mix(color, paint(DUST), clamp(settled.mul(0.5), 0, 1)) as Vec3Node, rough: mix(rough, float(0.95), clamp(settled.mul(0.8), 0, 1)) as FloatNode };
  };

  interface Look {
    color: Color | Vec3Node;
    /** The packed image that gives the surface its grain. */
    grain?: Exclude<keyof typeof TILE, 'wear'>;
    bump?: number;
    /** Added to the grain's own roughness, or the roughness itself without a grain. */
    rough?: number;
    dust?: number;
    metal?: number;
  }

  const make = ({ color, grain, bump = 1, rough = 0, dust = 1, metal = 0 }: Look): CabinMaterial => {
    const material = new CabinMaterial({ metalness: metal });
    // The brushed image runs up and down, but parts are laid out with their length sideways.
    const packed = grain && read(grain, grain === 'brushed');
    const base = packed ? (paint(color).mul(packed.tone.mul(2)) as Vec3Node) : paint(color);
    // Large faint patches keep any surface from looking poured from one can.
    const patchy = base.mul(wear.a.mul(0.24).add(0.88)) as Vec3Node;
    const settled = dusty(patchy, clamp((packed ? packed.rough : float(0)).add(rough), 0.03, 1) as FloatNode, dust);
    material.colorNode = settled.color;
    material.roughnessNode = settled.rough;
    if (packed) material.normalNode = bumps(packed.slope, bump);
    return material;
  };

  /** Metal brushed along its length: highlights stretch across the scratches. */
  const brushed = (color: Color, rough: number): CabinMaterial => {
    const material = make({ color, grain: 'brushed', bump: 1.2, rough, metal: 1, dust: 0.5 });
    material.anisotropy = 0.75;
    material.roughnessNode = clamp((material.roughnessNode as FloatNode).add(wear.r.mul(0.14)).add(wear.b.mul(0.2)), 0.08, 1);
    return material;
  };

  /** Black or colored gloss with the marks fingers leave on it. */
  const gloss = (color: Color | Vec3Node, smears = 1): CabinMaterial => {
    const material = new CabinMaterial({ clearcoat: 1 });
    const settled = dusty(paint(color), float(0.35), 0.8);
    material.colorNode = settled.color;
    material.roughnessNode = settled.rough;
    material.clearcoatRoughnessNode = clamp(wear.r.mul(0.4 * smears).add(wear.b.mul(0.1)).add(0.025), 0, 1);
    return material;
  };

  /** Leather along a seam: the same hide, pulled into gathers by the thread. */
  const sewn = (color: Color | Vec3Node): CabinMaterial => {
    const material = make({ color, grain: 'leather' });
    const pulled = texture(textures.seam, vec2(surface.x.div(TILE.seam), surface.y.div(TILE.seam).add(0.5)));
    const fade = smoothstep(0.0098, 0.007, surface.y.abs());
    const slope = read('leather').slope.add(pulled.rg.sub(0.5).mul(fade));
    material.normalNode = bumps(slope as Vec2Node);
    material.colorNode = (material.colorNode as Vec3Node).mul(mix(float(1), pulled.a.mul(2), fade));
    return material;
  };

  /** How much of a round hole covers this spot, in staggered rows `pitch` meters apart. Blurs to a tint far away. */
  const holes = (pitch: number, radius: number): FloatNode => {
    const at = surface.div(pitch);
    const staggered = vec2(at.x.add(floor(at.y).mod(2).mul(0.5)), at.y).fract().sub(0.5).length();
    const blur = fwidth(at.x).add(fwidth(at.y)).mul(0.5);
    return mix(smoothstep(blur.mul(0.6).add(0.02), blur.mul(-0.6).sub(0.02), staggered.sub(radius)), float(Math.PI * radius * radius), smoothstep(0.3, 0.7, blur)) as FloatNode;
  };

  const looks: Record<string, () => Material> = {
    seam_black: () => sewn(rgb(0.036, 0.034, 0.0335)),
    seam_tan: () => sewn(hide),
    leather_tan_pierced: () => {
      const material = make({ color: hide, grain: 'leather' });
      material.colorNode = (material.colorNode as Vec3Node).mul(holes(0.0052, 0.13).mul(0.9).oneMinus());
      return material;
    },
    belt: () => {
      const material = make({ color: rgb(0.034, 0.033, 0.033), grain: 'weave', bump: 1.2 });
      material.sheen = 0.6;
      material.sheenRoughness = 0.5;
      material.sheenColor = rgb(0.1, 0.1, 0.1);
      return material;
    },
    glove: () => {
      const material = new CabinMaterial();
      const sewn = texture(textures.glove, surface);
      const grain = texture(textures.leather, surface.mul(GLOVE_WIDTH / 0.16));
      const slope = sewn.rg.add(grain.rg.sub(0.5).mul(0.55));
      material.normalNode = bumps(slope as Vec2Node);
      // Black hide with tan thread. In the packed image only thread is this bright.
      const thread = smoothstep(0.7, 0.84, sewn.a);
      const hide = paint(rgb(0.03, 0.0275, 0.0265)).mul(pow(sewn.a.mul(2), float(1.35))).mul(grain.a.mul(0.7).add(0.7));
      material.colorNode = mix(hide, paint(rgb(0.5, 0.27, 0.115)), thread);
      material.roughnessNode = clamp(sewn.b.add(grain.b.sub(0.57).mul(0.6)), 0.2, 1);
      return material;
    },
    denim: () => {
      const material = make({ color: rgb(0.055, 0.075, 0.12), grain: 'weave', bump: 0.8, dust: 0.3 });
      material.sheen = 0.5;
      material.sheenRoughness = 0.6;
      material.sheenColor = rgb(0.07, 0.08, 0.1);
      return material;
    },
    snap: () => make({ color: rgb(0.62, 0.61, 0.59), rough: 0.18, metal: 1, dust: 0 }),
    jacket: () => {
      const material = make({ color: rgb(0.044, 0.049, 0.06), grain: 'suede', bump: 1.6, dust: 0 });
      material.sheen = 1;
      material.sheenRoughness = 0.6;
      material.sheenColor = rgb(0.05, 0.055, 0.065);
      return material;
    },
    jacket_thread: () => make({ color: rgb(0.5, 0.27, 0.115), rough: 0.66, dust: 0 }),
    knit: () => make({ color: rgb(0.026, 0.026, 0.028), grain: 'weave', bump: 1.6, rough: 0.2, dust: 0 }),
    label_vin: () => label(pictures.labels.vin, 0.35, 0.7),
    label_visor: () => label(pictures.labels.visor, 0.6, 0),
    leather_black: () => make({ color: rgb(0.036, 0.034, 0.0335), grain: 'leather', bump: 1 }),
    leather_tan: () => make({ color: hide, grain: 'leather', bump: 1 }),
    leather_mark: () => make({ color: mark, grain: 'leather', bump: 0.8, dust: 0 }),
    leather_grip: () => {
      // Pierced so palms can breathe, and polished by them.
      const material = make({ color: rgb(0.034, 0.032, 0.0315), grain: 'leather', bump: 0.8, dust: 0 });
      material.colorNode = (material.colorNode as Vec3Node).mul(holes(0.0046, 0.13).mul(0.9).oneMinus());
      material.roughnessNode = (material.roughnessNode as FloatNode).sub(wear.a.mul(0.16));
      return material;
    },
    suede: () => suede(rgb(0.03, 0.029, 0.031)),
    suede_light: () => suede(rgb(0.155, 0.16, 0.166)),
    carpet: () => make({ color: rgb(0.035, 0.034, 0.034), grain: 'carpet', bump: 1.4 }),
    plastic: () => make({ color: rgb(0.038, 0.037, 0.0375), grain: 'plastic' }),
    plastic_black: () => make({ color: rgb(0.022, 0.022, 0.0225), grain: 'plastic', bump: 0.7 }),
    plastic_white: () => make({ color: rgb(0.62, 0.61, 0.58), rough: 0.4 }),
    rubber: () => make({ color: rgb(0.032, 0.032, 0.0325), grain: 'plastic', bump: 0.5, rough: 0.12 }),
    thread: () => make({ color: thread, rough: 0.62, dust: 0.3 }),
    thread_dark: () => make({ color: rgb(0.055, 0.04, 0.03), rough: 0.62, dust: 0.3 }),
    aluminum: () => brushed(rgb(0.76, 0.755, 0.745), 0.02),
    aluminum_dark: () => brushed(rgb(0.115, 0.115, 0.12), 0.06),
    anodized_red: () => brushed(rgb(0.62, 0.025, 0.018), 0.0),
    chrome: () => {
      const material = make({ color: rgb(0.83, 0.825, 0.815), rough: 0.05, metal: 1, dust: 0.3 });
      material.roughnessNode = clamp(wear.r.mul(0.25).add(0.05), 0, 1);
      return material;
    },
    piano: () => gloss(rgb(0.004, 0.004, 0.0045)),
    carbon,
    walnut,
    // What other cars have where the first one has carbon.
    painted: () => gloss(body),
    brushed: () => brushed(rgb(0.36, 0.36, 0.37), 0.08),
    plain: () => make({ color: rgb(0.03, 0.031, 0.033), grain: 'plastic', bump: 1.2 }),
    accent: () => gloss(accent),
    speaker: () => {
      const material = make({ color: rgb(0.1, 0.1, 0.105), rough: 0.42, metal: 1 });
      const hole = holes(0.0024, 0.3);
      material.colorNode = (material.colorNode as Vec3Node).mul(hole.mul(0.96).oneMinus());
      material.roughnessNode = mix(material.roughnessNode as FloatNode, float(1), hole);
      return material;
    },
    light_line: () => {
      const material = make({ color: rgb(0.25, 0.25, 0.26), rough: 0.35 });
      material.emissiveNode = strip;
      return material;
    },
    led: () => {
      const which = floor(surface.x.mul(10));
      const lit = shiftLights.element(which.toInt()) as unknown as FloatNode;
      const hue = mix(mix(vec3(0.05, 1, 0.12), vec3(1, 0.62, 0.02), smoothstep(1.5, 2.5, distanceFromEnds(which))), vec3(1, 0.03, 0.02), smoothstep(3.5, 3.9, distanceFromEnds(which)));
      const material = make({ color: rgb(0.05, 0.05, 0.052), rough: 0.15, dust: 0 });
      material.emissiveNode = hue.mul(lit).mul(9);
      return material;
    },
    needle: () => {
      const material = make({ color: rgb(0.85, 0.09, 0.012), rough: 0.35, dust: 0 });
      material.emissiveNode = paint(rgb(1, 0.11, 0.015)).mul(backlight.mul(0.9));
      return material;
    },
    icons: () => {
      const material = new CabinMaterial({ roughness: 0.55, transparent: true, depthWrite: false });
      const cell = uv().mul(16).floor().add(0.5).div(16);
      const lamp = texture(pictures.iconLamps, cell).level(float(0)).rgb;
      const shape = texture(pictures.icons, uv()).r;
      // Warning lights hide behind black glass until they are lit. They fill the third row of the sheet.
      const row = float(1).sub(uv().y).mul(16).floor();
      const hidden = smoothstep(0.01, 0.05, row.sub(2).abs());
      const shown = max(hidden, max(lamp.r, max(lamp.g, lamp.b)).mul(4)).clamp(0.035, 1);
      material.colorNode = paint(rgb(0.55, 0.54, 0.51));
      material.opacityNode = shape.mul(shown);
      material.emissiveNode = lamp.mul(2.2).add(paint(rgb(1, 0.8, 0.58)).mul(backlight.mul(0.5)));
      material.polygonOffset = true;
      material.polygonOffsetFactor = material.polygonOffsetUnits = -4;
      return material;
    },
    screen_main: () => screen(pictures.mainScreen, 1),
    screen_tach: () => screen(pictures.roundScreen, 0.6),
    glass_gauge: () => {
      // Clear glass: only what it mirrors is visible.
      const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
      const ray = positionViewDirection.negate().reflect(normalView) as Vec3Node;
      const slant = clamp(dot(normalView, positionViewDirection), 0, 1).oneMinus();
      const mirrored = light.reflection(ray, wear.r.mul(0.5).add(0.02) as FloatNode).mul(pow(slant, float(5)).mul(0.96).add(0.035));
      const haze = light.bakedLight().mul(wear.g.mul(0.012).add(wear.r.mul(0.006)));
      material.colorNode = mirrored.add(haze);
      return material;
    },
  };

  /** Brushed microfiber: a soft bright edge where the fibers catch the light from behind. */
  function suede(color: Color): CabinMaterial {
    const material = make({ color, grain: 'suede', bump: 1, rough: 0.05 });
    material.sheen = 1;
    material.sheenRoughness = 0.55;
    material.sheenColor = color.clone().multiplyScalar(2.6).lerp(rgb(0.06, 0.06, 0.065), 0.35);
    return material;
  }

  /** Twill under lacquer. Each bundle of fibers shines along its own direction, so the weave flickers as you move. */
  function carbon(): CabinMaterial {
    const packed = read('carbon');
    const material = new CabinMaterial({ metalness: 0.55, clearcoat: 1 });
    const settled = dusty(paint(rgb(0.05, 0.05, 0.053)).mul(packed.tone.mul(2)) as Vec3Node, float(0.36), 0.8);
    material.colorNode = settled.color;
    material.roughnessNode = settled.rough;
    material.normalNode = bumps(packed.slope, 0.8);
    material.clearcoatNormalNode = bumps(texture(textures.plastic, surface.div(0.35)).rg as Vec2Node, 0.012);
    material.clearcoatRoughnessNode = clamp(wear.r.mul(0.3).add(wear.b.mul(0.12)).add(0.02), 0, 1);
    material.anisotropyNode = mix(vec2(0, 0.85), vec2(0.85, 0), packed.rough) as never;
    return material;
  }

  /** Polished wood. Its grain runs along the part: across the dash, and around the rim of a wheel. */
  function walnut(): CabinMaterial {
    const [long, wide] = handled ? [surface.y, surface.x] : [surface.x, surface.y];
    const bend = mx_fractal_noise_float(vec3(long.mul(5), wide.mul(22), 3), 2) as unknown as FloatNode;
    const rings = sin(wide.mul(620).add(bend.mul(9))).mul(0.5).add(0.5);
    const fibers = mx_noise_float(vec3(long.mul(26), wide.mul(1500), 0)) as unknown as FloatNode;
    const shade = clamp(rings.mul(0.55).add(fibers.mul(0.3)).add(bend.mul(0.45)).add(0.2), 0, 1);
    const material = new CabinMaterial({ clearcoat: 1 });
    const settled = dusty(mix(vec3(0.05, 0.014, 0.005), vec3(0.27, 0.105, 0.034), shade) as Vec3Node, mix(float(0.5), float(0.36), shade) as FloatNode, 0.6);
    material.colorNode = settled.color;
    material.roughnessNode = settled.rough;
    material.clearcoatRoughnessNode = clamp(wear.r.mul(0.25).add(wear.b.mul(0.1)).add(0.03), 0, 1);
    return material;
  }

  function label(print: Texture, rough: number, metal: number): CabinMaterial {
    const material = make({ color: rgb(1, 1, 1), rough, metal, dust: 0.4 });
    material.colorNode = texture(print).rgb.mul(0.8);
    return material;
  }

  /** Glass over a lit picture. */
  function screen(picture: Texture, smears: number): CabinMaterial {
    const material = gloss(rgb(0.003, 0.003, 0.0035), smears);
    material.emissiveNode = texture(picture).rgb.mul(screens);
    return material;
  }

  /** Black metal brushed out from the middle, so a wedge of light swings around it, with painted markings. */
  function dial(face: Texture): CabinMaterial {
    const printed = texture(face).rgb;
    const marks = smoothstep(0.05, 0.2, max(printed.r, max(printed.g, printed.b)));
    const material = new CabinMaterial();
    const out = uv().sub(0.5);
    const scratch = texture(textures.brushed, vec2(out.y.atan(out.x).mul(5), out.length())).a;
    material.colorNode = mix(paint(rgb(0.034, 0.034, 0.037)).mul(scratch.mul(1.6).add(0.2)), printed, marks);
    material.metalnessNode = marks.oneMinus().mul(0.8);
    material.roughnessNode = mix(float(0.42), float(0.7), marks);
    material.anisotropyNode = out.normalize().mul(0.7) as never;
    material.emissiveNode = printed.mul(marks).mul(backlight).mul(dialGlow).mul(DIAL_GLOW);
    return material;
  }

  const made = new Map<string, Material>();
  return {
    backlight,
    screens,
    shiftLights,
    strip,
    trim(trim) {
      hide.value.setRGB(...trim.hide);
      thread.value.setRGB(...trim.thread);
      mark.value.setRGB(...trim.mark);
      dialGlow.value = trim.dials.glow;
    },
    match(paintwork, details) {
      body.value.setRGB(...paintwork);
      accent.value.setRGB(...details);
    },
    get(name, moving) {
      const key = moving ? `${name} moving` : name;
      const known = made.get(key);
      if (known) return known;
      handled = moving;
      const face = name.startsWith('dial_') ? pictures.dials[name.slice(5) as keyof CockpitPictures['dials']] : undefined;
      const material = face ? dial(face) : looks[name]?.();
      if (!material) throw new Error(`The cockpit uses an unknown material "${name}"`);
      if (material instanceof CabinMaterial) light.shine(material, moving, moving && !WORN.has(name));
      material.name = name;
      if (name === 'windows') material.side = DoubleSide;
      made.set(key, material);
      return material;
    },
  };
}

/** How far a shift light is from the outer end of its row of five. */
function distanceFromEnds(which: FloatNode): FloatNode {
  return which.sub(4.5).abs().oneMinus().add(3.5) as FloatNode;
}
