import { clamp, smoothstep, type Vec3 } from '../core/math';
import { exposureFor, heightOf, luminance, skylight, sunlight, towardSun, type Triple } from './sun';
import type { Conditions } from './weather';

/** A bright moon over the northern sea, high enough to light the slopes: degrees above the horizon, and from north toward east. */
const MOON_HEIGHT = 27;
const MOON_EAST = 24;
const [up, east] = [(MOON_HEIGHT * Math.PI) / 180, (MOON_EAST * Math.PI) / 180];
export const TO_MOON: Readonly<Vec3> = { x: Math.sin(east) * Math.cos(up), y: Math.sin(up), z: -Math.cos(east) * Math.cos(up) };
/** What it puts on a surface facing it, in the scene's units. */
const MOONLIGHT: Triple = [0.124, 0.156, 0.2];
/** What is left of the light on level ground on a night without a moon. */
const STARLIGHT = 0.045;

/** Share of the light of a clear sky and its sun that reaches the ground through a closed layer of cloud, and in a storm. */
const THROUGH_VEIL = 0.21;
const THROUGH_STORM = 0.11;
/** The sun is gone once the gray layer is this closed, and weakens from the first number on. */
const HIDDEN = { from: 0.3, all: 0.9 };

/** Share of light lost per meter of air: on a clear day by the sea with about 65 km of visibility, and what rain, cloud and fog add. */
const AIR = { clear: 0.00006, veil: 0.00006, rain: 0.00062, fog: 0.0074 };
/** Street lamps and headlights come on when the light on the ground falls below the first number, and all burn below the second. */
const LAMPS = { first: 2.3, all: 1.5 };

/** All the light there is at some moment. Everything that is drawn takes its brightness from here. */
export interface Daylight {
  /** The way to the sun, and how high it stands in degrees. */
  toSun: Vec3;
  height: number;
  /** The one light that throws shadows, sun or moon: the way to it, and what it puts on a surface facing it. */
  from: Vec3;
  direct: Triple;
  /** Whether that is the moon. */
  moonlit: boolean;
  /** Light of the sky on level ground, and of everything together. */
  sky: number;
  total: number;
  /** How much of the night sky shows, and of the glow before sunrise and after sunset. */
  dark: number;
  glow: number;
  /** Whether lamps burn, 0 to 1. */
  lamps: number;
  exposure: number;
  /** Share of light lost per meter of air. */
  haze: number;
}

/** Works out the light at an hour of the day under a certain sky. */
export function daylightAt(hour: number, { veil, rain, fog, storm }: Conditions): Daylight {
  const toSun = towardSun(hour);
  const height = heightOf(toSun);
  const sun = sunlight(height);
  const dark = smoothstep(-3.5, -11, height);

  const clear = skylight(height) + luminance(sun) * Math.max(toSun.y, 0);
  const closed = clear * (THROUGH_VEIL + (THROUGH_STORM - THROUGH_VEIL) * storm);
  const past = (1 - 0.6 * veil) * smoothstep(HIDDEN.all, HIDDEN.from, veil);
  const moon = dark * (1 - 0.93 * veil);
  const sunny = luminance(sun) * past;
  const moonlit = luminance(MOONLIGHT) * moon > sunny;

  const source = moonlit ? TO_MOON : toSun;
  // Shadows of a light at the horizon would have no end.
  const least = 0.022;
  const flat = Math.hypot(source.x, source.z);
  const y = Math.max(source.y, least);
  const k = Math.sqrt(1 - y * y) / flat;
  const from = { x: source.x * k, y, z: source.z * k };
  const direct = (moonlit ? MOONLIGHT.map((v) => v * moon) : sun.map((v) => v * past)) as unknown as Triple;

  const sky = skylight(height) * (1 - veil) + closed * veil + STARLIGHT * (1 - 0.5 * veil);
  const total = sky + luminance(direct) * from.y;
  return {
    toSun, height, from, direct, moonlit, sky, total, dark,
    glow: smoothstep(-15, -3, height) * smoothstep(9, -1, height),
    lamps: smoothstep(LAMPS.first, LAMPS.all, total),
    // A gray day should look like one, and a storm like trouble.
    exposure: exposureFor(total) * (1 - 0.1 * veil - 0.2 * storm),
    haze: AIR.clear + AIR.veil * veil + AIR.rain * rain + AIR.fog * clamp(fog, 0, 1) ** 2,
  };
}
