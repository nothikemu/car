/** Longest step, as a share of the time the spring takes to react. Longer ones are cut up. */
const FINE = 0.08;

/** A weight on a damped spring: it follows where it is told to go, a little late, and may swing past. */
export class Spring {
  private speed = 0;

  /** `rate` is how eagerly it follows, in 1/s. With a `damping` of 1 it never overshoots, with less it does. */
  constructor(
    private readonly rate: number,
    private readonly damping = 1,
    public value = 0,
  ) {}

  step(dt: number, goal: number): number {
    const steps = Math.ceil((dt * this.rate) / FINE);
    for (let i = 0; i < steps; i++) {
      const h = dt / steps;
      this.speed += (this.rate * this.rate * (goal - this.value) - 2 * this.damping * this.rate * this.speed) * h;
      this.value += this.speed * h;
    }
    return this.value;
  }

  /** Puts it somewhere, at rest. */
  set(value: number): void {
    this.value = value;
    this.speed = 0;
  }
}
