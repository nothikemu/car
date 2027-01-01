import { Color, type Node } from 'three/webgpu';
import { Fn, clamp, dot, hash, log2, mat3, max, mix, pow, sRGBTransferOETF, screenCoordinate, screenUV, smoothstep, time, vec3, vec4 } from 'three/tsl';
import { uniform } from './uniforms';

/**
 * How scene light becomes a picture: the AgX film curve, which rolls bright light off gently instead of clipping it,
 * with contrast and color put back in afterwards. Plain AgX is flat and turns bright reds salmon.
 */

/** How long the film is exposed. world/daylight.ts says how long for each moment: 0.42 brings asphalt in the afternoon sun to a middle gray. */
export const exposure = uniform(0.42);

/** Stops brighter or darker than that, as a factor. */
export const push = uniform(1);

/** Kinds of film for the photo mode: contrast, strength of colors, a tint, and how much the darkest parts fade to gray. */
export const FILMS = {
  natural: { name: 'Natural', contrast: 1.22, saturation: 1.28, tint: [1, 1, 1], fade: 0 },
  warm: { name: 'Warm', contrast: 1.2, saturation: 1.24, tint: [1.07, 1, 0.86], fade: 0.01 },
  cold: { name: 'Cold', contrast: 1.26, saturation: 1.08, tint: [0.9, 1, 1.13], fade: 0.008 },
  faded: { name: 'Faded', contrast: 1.02, saturation: 0.86, tint: [1.03, 1, 0.95], fade: 0.055 },
  silver: { name: 'Silver', contrast: 1.42, saturation: 0, tint: [1, 1, 1], fade: 0.006 },
} as const;
export type Film = keyof typeof FILMS;
const look = { contrast: uniform(1.22), saturation: uniform(1.28), tint: uniform(new Color(1, 1, 1)), fade: uniform(0) };

export function loadFilm(film: Film): void {
  const { contrast, saturation, tint, fade } = FILMS[film];
  [look.contrast.value, look.saturation.value, look.fade.value] = [contrast, saturation, fade];
  look.tint.value.setRGB(...(tint as unknown as [number, number, number]));
}

/** A lens passes less light toward the corners of the picture. This is the share left there. */
const CORNER_LIGHT = 0.66;
/** Strength of the film's grain, strongest in the darker half of the picture. */
const GRAIN = 0.026;

/** Range of light the curve covers, in stops around middle gray. */
const DARKEST = -12.47393;
const BRIGHTEST = 4.026069;

/** Mixes the color channels a little, as film dyes do, so strong colors fade toward white when very bright. By rows. */
const INTO_FILM = mat3(
  0.842479062253094, 0.0784335999999992, 0.0792237451477643,
  0.0423282422610123, 0.878468636469772, 0.0791661274605434,
  0.0423756549057051, 0.0784336, 0.879142973793104,
);
const OUT_OF_FILM = mat3(
  1.19687900512017, -0.0980208811401368, -0.0990297440797205,
  -0.0528968517574562, 1.15190312990417, -0.0989611768448433,
  -0.0529716355144438, -0.0980434501171241, 1.15107367264116,
);

/** Polynomial fit of the AgX contrast curve, on values from 0 to 1. */
const curve = (x: Node<'vec3'>) => {
  const x2 = x.mul(x);
  const x4 = x2.mul(x2);
  return x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232);
};

export const develop = /*@__PURE__*/ Fn(([light]: [Node<'vec4'>]) => {
  const fromMiddle = screenUV.sub(0.5).length();
  const falloff = mix(1, CORNER_LIGHT, smoothstep(0.32, 0.74, fromMiddle));
  const exposed = INTO_FILM.mul(max(light.rgb.mul(falloff).mul(exposure).mul(push), vec3(1e-10)));
  const toned = curve(clamp(log2(exposed).sub(DARKEST).div(BRIGHTEST - DARKEST), 0, 1));

  // A new pattern every frame, as each frame of film has its own.
  const pixel = screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(4099));
  const speck = hash(pixel.add(time.mul(60).floor().mod(251).mul(7919))).sub(0.5);
  const grain = speck.mul(GRAIN).mul(toned.g.mul(toned.g.oneMinus()).mul(3).add(0.12));

  const contrasted = pow(max(toned.add(grain), vec3(0)), vec3(look.contrast));
  const brightness: Node<'float'> = dot(contrasted, vec3(0.2126, 0.7152, 0.0722));
  const graded = OUT_OF_FILM.mul(mix(vec3(brightness), contrasted, look.saturation));

  // The curve's output is display values for a 2.2 gamma screen. Turn them back to light, then encode for sRGB.
  const display = mix(pow(max(graded, vec3(0)), vec3(2.2)).mul(look.tint), vec3(0.34, 0.35, 0.37), look.fade);
  return vec4(sRGBTransferOETF(clamp(display, 0, 1)) as Node<'vec3'>, 1);
});
