/** Notes of a signal: when, which pitch, how long, how loud, and how hard. */
type Note = readonly [at: number, hertz: number, long: number, loud: number, shape: OscillatorType];

const SIGNALS = {
  /** A red light of the start. */
  light: [[0, 523, 0.2, 0.5, 'square'], [0, 523, 0.24, 0.6, 'sine']],
  go: [[0, 1047, 0.7, 0.45, 'square'], [0, 1047, 0.8, 0.7, 'sine']],
  lap: [[0, 784, 0.12, 0.5, 'triangle'], [0.11, 1175, 0.3, 0.55, 'triangle']],
  finish: [[0, 523, 0.18, 0.5, 'triangle'], [0.13, 659, 0.18, 0.5, 'triangle'], [0.26, 784, 0.18, 0.5, 'triangle'], [0.39, 1047, 0.9, 0.65, 'triangle'], [0.39, 523, 0.9, 0.35, 'triangle'], [0.39, 784, 0.9, 0.3, 'triangle']],
  star: [[0, 1319, 0.1, 0.4, 'sine'], [0.08, 1976, 0.5, 0.45, 'sine'], [0.08, 3951, 0.2, 0.1, 'sine']],
  points: [[0, 988, 0.07, 0.3, 'triangle'], [0.06, 1319, 0.18, 0.35, 'triangle']],
  lost: [[0, 330, 0.14, 0.4, 'triangle'], [0.12, 247, 0.3, 0.4, 'triangle']],
  tick: [[0, 1700, 0.018, 0.22, 'triangle']],
} as const satisfies Record<string, readonly Note[]>;

export type Signal = keyof typeof SIGNALS;

/** Plays one of the game's own signals, which belong to nobody in the world. */
export function playSignal(context: BaseAudioContext, to: AudioNode, name: Signal): void {
  for (const [at, hertz, long, loud, shape] of SIGNALS[name] as readonly Note[]) {
    const start = context.currentTime + at;
    const note = context.createOscillator();
    const level = context.createGain();
    note.type = shape;
    note.frequency.value = hertz;
    level.gain.setValueAtTime(0, start);
    level.gain.linearRampToValueAtTime(loud * (shape === 'square' ? 0.25 : 1), start + 0.006);
    level.gain.exponentialRampToValueAtTime(0.0008, start + long);
    note.connect(level).connect(to);
    note.start(start);
    note.stop(start + long + 0.02);
  }
}
