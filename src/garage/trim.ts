import type { CarId } from './catalog';
import type { Rgb } from './paint';

/** Colors of the instruments, as the page writes them. */
export interface DialStyle {
  ground: string;
  ink: string;
  faint: string;
  hot: string;
  /** The rev counter may have a face of its own: its ground and its ink. */
  tach?: { ground: string; ink: string; faint: string };
  /** How much of the light behind them comes through at night. Pale faces need little. */
  glow: number;
}

/** What a cabin is made of. All cars share its shape. */
export interface Trim {
  /** Leather on the seats, doors and lower dash, the thread that holds it, and the band at the top of the steering wheel. */
  hide: Rgb;
  thread: Rgb;
  mark: Rgb;
  /** Strips across the dash, the console and the backs of the seats. */
  panel: 'carbon' | 'walnut' | 'painted' | 'brushed' | 'plain';
  dials: DialStyle;
  /** Shift paddles behind the steering wheel. */
  paddles: boolean;
}

const DARK: DialStyle = { ground: '#000000', ink: '#f3ead8', faint: '#b9ae9c', hot: '#ff3a1c', glow: 1 };

export const TRIMS: Record<CarId, Trim> = {
  coupe: { hide: [0.46, 0.25, 0.122], thread: [0.62, 0.33, 0.14], mark: [0.49, 0.265, 0.128], panel: 'carbon', dials: DARK, paddles: true },
  finch: { hide: [0.06, 0.062, 0.068], thread: [0.62, 0.09, 0.012], mark: [0.52, 0.085, 0.006], panel: 'painted', dials: { ...DARK, ink: '#ffffff', faint: '#a9b4bd' }, paddles: true },
  kite: { hide: [0.022, 0.036, 0.075], thread: [0.62, 0.62, 0.6], mark: [0.62, 0.4, 0.012], panel: 'plain', dials: { ...DARK, ink: '#ffdc4a', faint: '#b8a35c' }, paddles: true },
  condor: { hide: [0.125, 0.016, 0.011], thread: [0.5, 0.42, 0.3], mark: [0.125, 0.016, 0.011], panel: 'walnut', dials: { ground: '#d9ccaa', ink: '#14110d', faint: '#4b4337', hot: '#b0200c', glow: 0.24 }, paddles: false },
  gheppio: { hide: [0.24, 0.01, 0.007], thread: [0.62, 0.42, 0.03], mark: [0.55, 0.3, 0.01], panel: 'carbon', dials: { ...DARK, ink: '#ffffff', tach: { ground: '#eab60a', ink: '#14110d', faint: '#3d3208' }, glow: 0.8 }, paddles: true },
  osprey: { hide: [0.2, 0.125, 0.07], thread: [0.42, 0.3, 0.16], mark: [0.2, 0.125, 0.07], panel: 'brushed', dials: { ...DARK, ink: '#e2f2e4', faint: '#93b59c', hot: '#ff8a1c' }, paddles: false },
};
