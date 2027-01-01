import { clamp } from '../core/math';
import type { Wishes } from './driver-controls';

/** One axis of a wheel or a pedal, and its values at both ends. */
export interface Axis {
  axis: number;
  from: number;
  to: number;
}

/** How a player's steering wheel reports what it does. Every make has its own way. */
export interface WheelSetup {
  /** What the browser calls it. */
  id: string;
  /** From all the way left to all the way right. */
  steer: Axis;
  /** From let go to pressed down. */
  gas: Axis;
  brake: Axis;
  up?: number;
  down?: number;
  handbrake?: number;
}

interface Device {
  id: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean }[];
}

const read = ({ axis, from, to }: Axis, { axes }: Device): number => clamp(((axes[axis] ?? from) - from) / (to - from || 1), 0, 1);

/** Reads a wheel that was set up before. */
export class SteeringWheel {
  private readonly held = { up: false, down: false };

  /** `shift` is called with 1 or -1 when a paddle is pulled. */
  constructor(private readonly shift: (by: 1 | -1) => void) {}

  /** Writes what the wheel and the pedals ask for. Returns whether there is such a wheel. */
  read(setup: WheelSetup | null, devices: readonly (Device | null)[], out: Wishes): boolean {
    const device = setup && devices.find((one) => one?.id === setup.id);
    if (!setup || !device) return false;
    out.steer = read(setup.steer, device) * 2 - 1;
    // Worn pedals never quite come back to zero.
    out.throttle = clamp(read(setup.gas, device) * 1.04 - 0.02, 0, 1);
    out.brake = clamp(read(setup.brake, device) * 1.04 - 0.02, 0, 1);
    out.handbrake = Number(setup.handbrake !== undefined && (device.buttons[setup.handbrake]?.pressed ?? false));
    out.direct = out.analog = true;
    for (const [name, by] of [['up', 1], ['down', -1]] as const) {
      const button = setup[name];
      const pulled = button !== undefined && (device.buttons[button]?.pressed ?? false);
      if (pulled && !this.held[name]) this.shift(by);
      this.held[name] = pulled;
    }
    return true;
  }
}

/** What the player is asked to do, one after the other. */
export const STEPS = {
  left: 'Press any button on the wheel. Then turn it all the way to the left, and hold it there.',
  right: 'Now all the way to the right, and hold it there.',
  gas: 'Let go of the wheel. Press the gas all the way down, and let it come back.',
  brake: 'The same with the brake.',
  up: 'Pull the paddle for the next gear.',
  down: 'Pull the paddle for the gear below.',
  handbrake: 'Press a button for the handbrake.',
} as const;
export type Step = keyof typeof STEPS;
const ORDER = Object.keys(STEPS) as Step[];

/** This far has an axis to move to count, and this long it has to stay there, in seconds. */
const MOVED = 0.35;
const STILL = 0.35;
const QUIET = 0.02;

/** Finds out how a steering wheel works by asking the player to move one thing after the other. */
export class WheelSetupGuide {
  step: Step | 'done' = 'left';
  private readonly found: Partial<WheelSetup> = {};
  private device: Device | null = null;
  private rest: number[] = [];
  private last: number[] = [];
  private still: number[] = [];
  private most: { axis: number; value: number } | null = null;
  private pressed = new Set<number>();

  get result(): WheelSetup | null {
    return this.step === 'done' ? (this.found as WheelSetup) : null;
  }

  /** Goes on without a paddle. Everything else is needed. */
  skip(): void {
    if (this.canSkip) this.next();
  }

  get canSkip(): boolean {
    return this.step === 'up' || this.step === 'down' || this.step === 'handbrake';
  }

  private next(): void {
    this.step = ORDER[ORDER.indexOf(this.step as Step) + 1] ?? 'done';
    this.most = null;
    // What moved for the last step may still be on its way back.
    if (this.step === 'gas' || this.step === 'brake') this.rest = [...this.last];
  }

  /** Call often, with every device there is. */
  watch(dt: number, devices: readonly (Device | null)[]): void {
    if (this.step === 'done') return;
    const device = this.device ? devices.find((one) => one?.id === this.device!.id) : this.busiest(devices);
    if (!device) return;
    const { axes, buttons } = device;
    if (!this.device) {
      this.device = device;
      this.found.id = device.id;
    }
    axes.forEach((v, i) => {
      this.still[i] = Math.abs(v - (this.last[i] ?? v)) < QUIET ? (this.still[i] ?? 0) + dt : 0;
      this.last[i] = v;
    });
    const fresh = buttons.findIndex(({ pressed }, i) => pressed && !this.pressed.has(i));
    this.pressed = new Set(buttons.flatMap(({ pressed }, i) => (pressed ? [i] : [])));

    const { step, found } = this;
    if (step === 'left') {
      const axis = this.farthest(axes);
      if (axis !== null && this.still[axis]! > STILL) {
        found.steer = { axis, from: axes[axis]!, to: 0 };
        this.next();
      }
    } else if (step === 'right') {
      const { axis, from } = found.steer!;
      if (Math.abs(axes[axis]! - from) > 2 * MOVED && this.still[axis]! > STILL && Math.sign(axes[axis]! - this.rest[axis]!) !== Math.sign(from - this.rest[axis]!)) {
        found.steer!.to = axes[axis]!;
        this.next();
      }
    } else if (step === 'gas' || step === 'brake') {
      axes.forEach((v, axis) => {
        if (axis === found.steer!.axis) return;
        const way = Math.abs(v - this.rest[axis]!);
        if (way > MOVED && way > Math.abs((this.most ? this.most.value - this.rest[this.most.axis]! : 0))) this.most = { axis, value: v };
      });
      const { most } = this;
      // Pressed down, and let go of again. Many pedals only tell where they rest once they have been moved.
      if (most && Math.abs(axes[most.axis]! - most.value) > MOVED && this.still[most.axis]! > STILL) {
        found[step] = { axis: most.axis, from: axes[most.axis]!, to: most.value };
        this.next();
      }
    } else if (fresh >= 0) {
      found[step] = fresh;
      this.next();
    }
  }

  /** The device on which something moves. Notes where everything rests before. */
  private busiest(devices: readonly (Device | null)[]): Device | null {
    for (const device of devices) {
      if (!device || device.axes.length === 0) continue;
      const known = this.seen.get(device.id);
      if (!known) this.seen.set(device.id, [...device.axes]);
      else if (device.axes.some((v, i) => Math.abs(v - known[i]!) > MOVED)) {
        this.rest = known;
        return device;
      }
    }
    return null;
  }
  private readonly seen = new Map<string, number[]>();

  private farthest(axes: readonly number[]): number | null {
    let best: number | null = null;
    axes.forEach((v, i) => {
      const way = Math.abs(v - this.rest[i]!);
      if (way > MOVED && (best === null || way > Math.abs(axes[best]! - this.rest[best]!))) best = i;
    });
    return best;
  }
}
