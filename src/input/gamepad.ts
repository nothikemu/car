import { clamp } from '../core/math';
import type { Wishes } from './driver-controls';

/** Buttons of the standard layout, by the names on the most common pads. */
export const PAD = { a: 0, b: 1, x: 2, y: 3, left: 4, right: 5, brake: 6, gas: 7, view: 8, menu: 9, horn: 10, up: 12, down: 13, west: 14, east: 15 } as const;

/** Sticks never rest exactly in the middle. */
const DEAD = 0.09;

/** How far a stick is pushed, with its loose middle taken out and finer control close to it. */
export function stick(value: number): number {
  const pushed = clamp((Math.abs(value) - DEAD) / (0.97 - DEAD), 0, 1);
  return Math.sign(value) * pushed ** 1.5;
}

/** The first gamepad that is plugged in. Browsers show it once a button was pressed. */
export class GamepadInput {
  private readonly presses = new Map<number, () => void>();
  private readonly held = new Set<number>();
  /** The right stick, for looking around, and the left one, for walking with a camera. */
  readonly look = { x: 0, y: 0 };
  readonly move = { x: 0, y: 0 };

  /** What a steering wheel calls itself, which is no gamepad even if the browser says so. */
  not: string | null = null;

  constructor(private readonly pads: () => (Gamepad | null)[] = () => [...(navigator.getGamepads?.() ?? [])]) {}

  /** The pad itself, or null. */
  get device(): Gamepad | null {
    return this.pads().find((p) => p?.connected && p.mapping === 'standard' && p.id !== this.not) ?? null;
  }

  /** Calls `action` once each time the button goes down. */
  onPress(button: number, action: () => void): void {
    this.presses.set(button, action);
  }

  /** Whether a button is down right now. */
  holds(button: number): boolean {
    return this.device?.buttons[button]?.pressed ?? false;
  }

  /** Reads the pad into `out`. Returns false, and leaves `out` alone, when there is no pad or nobody touches it. */
  read(out: Wishes): boolean {
    const pad = this.device;
    if (!pad) {
      this.held.clear();
      this.look.x = this.look.y = this.move.x = this.move.y = 0;
      return false;
    }
    for (const [button, action] of this.presses) {
      const down = pad.buttons[button]?.pressed ?? false;
      if (down && !this.held.has(button)) action();
      if (down) this.held.add(button);
      else this.held.delete(button);
    }
    this.look.x = stick(pad.axes[2] ?? 0);
    this.look.y = stick(pad.axes[3] ?? 0);
    this.move.x = stick(pad.axes[0] ?? 0);
    this.move.y = stick(pad.axes[1] ?? 0);

    const steer = stick(pad.axes[0] ?? 0);
    const [throttle, brake] = [pad.buttons[PAD.gas]?.value ?? 0, pad.buttons[PAD.brake]?.value ?? 0];
    const handbrake = Number(pad.buttons[PAD.a]?.pressed ?? false);
    if (steer === 0 && throttle < 0.02 && brake < 0.02 && !handbrake) return false;
    Object.assign(out, { steer, throttle, brake, handbrake, analog: true });
    return true;
  }
}
