import type { Purse, Stable } from '../garage/garage';

/** What the player has achieved so far. */
export interface Progress {
  credits: number;
  /** Best place and best time in seconds for each race that was finished. */
  races: Record<string, { place: number; time: number }>;
  /** Best result of each drift zone, in points, and each speed trap, in m/s. */
  drifts: Record<string, number>;
  speeds: Record<string, number>;
  /** Their cars. Missing before the first visit to the garage. */
  stable?: Stable;
}

export const newProgress = (): Progress => ({ credits: 0, races: {}, drifts: {}, speeds: {} });

/** Keeps score. Whoever creates it decides where the progress is kept. */
export class Career implements Purse {
  constructor(
    readonly progress: Progress,
    private readonly save: (progress: Progress) => void,
  ) {}

  get credits(): number {
    return this.progress.credits;
  }

  earn(credits: number): void {
    this.progress.credits += credits;
    this.save(this.progress);
  }

  /** Books a finished race. Tells whether the time is the best so far. */
  finishRace(id: string, place: number, time: number, prize: number): { best: boolean } {
    const known = this.progress.races[id];
    const best = !known || time < known.time;
    this.progress.races[id] = { place: Math.min(place, known?.place ?? Infinity), time: Math.min(time, known?.time ?? Infinity) };
    this.earn(prize);
    return { best };
  }

  /** Books a result where more is better. Tells whether it is the best so far. */
  private raise(table: Record<string, number>, id: string, value: number): boolean {
    if (value <= (table[id] ?? 0)) return false;
    table[id] = value;
    this.save(this.progress);
    return true;
  }

  drift(id: string, points: number): boolean {
    return this.raise(this.progress.drifts, id, points);
  }

  speed(id: string, speed: number): boolean {
    return this.raise(this.progress.speeds, id, speed);
  }
}

/** How many of three stars a result earns. */
export function starsFor(value: number, marks: readonly [number, number, number]): number {
  return marks.filter((mark) => value >= mark).length;
}

/** Minutes, seconds and tenths, or hundredths. */
export function clockTime(seconds: number, digits = 1): string {
  // Never rounded up: a time of 59.98 is not a minute yet.
  const whole = Math.floor(Math.max(seconds, 0) * 10 ** digits + 1e-6) / 10 ** digits;
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${(whole - minutes * 60).toFixed(digits).padStart(3 + digits, '0')}`;
}
