import { clamp, smoothstep } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';

/** How a gamepad shakes: its heavy motor and its light one, 0 to 1. */
export interface Shake {
  strong: number;
  weak: number;
}

/** What the driver would feel through the seat and the wheel, as far as two small motors can tell it. */
export function shakeOf({ speed, wheels, hit, rub, limiting, clunk, brake, rpm, running }: VehicleState, time: number): Shake {
  const pace = Math.min(Math.abs(speed) / 30, 1);
  const loose = wheels.reduce((sum, wheel) => sum + (wheel.load > 0 ? wheel.loose : 0), 0) / 4;
  const front = smoothstep(0.95, 1.6, Math.max(wheels[0].slip, wheels[1].slip)) * pace;
  const rear = smoothstep(1, 1.9, Math.max(wheels[2].slip, wheels[3].slip)) * Math.min(Math.abs(speed) / 8, 1);
  // Brakes at the limit chatter, and so does the rev limiter.
  const chatter = Math.sin(time * 92) > 0 ? 1 : 0.2;
  const locking = brake > 0.3 ? front * chatter * 0.5 : 0;
  const idle = running && rpm < 1400 ? 0.02 : 0;
  return {
    strong: clamp(hit * 1.3 + rub * 0.4 + loose * pace * 0.24 + clunk * 0.2 + (limiting ? 0.25 * chatter : 0), 0, 1),
    weak: clamp(hit + rub * 0.5 + loose * pace * 0.34 + front * 0.22 + rear * 0.3 + locking + idle, 0, 1),
  };
}

interface Motors {
  vibrationActuator?: { playEffect?(type: 'dual-rumble', effect: { duration: number; strongMagnitude: number; weakMagnitude: number }): Promise<unknown> } | null;
}

/** Seconds between two orders to the motors. Each lasts a little longer, so that there is no gap. */
const EVERY = 0.06;
const FELT = 0.015;

/** Makes the gamepad in the player's hands shake. */
export class Rumble {
  private time = 0;
  private wait = 0;
  private shook = false;

  /** `strength` is the player's choice, 0 to 1. */
  update(dt: number, pad: Motors | null, state: VehicleState, strength: number): void {
    this.time += dt;
    if ((this.wait -= dt) > 0) return;
    this.wait = EVERY;
    const { strong, weak } = strength > 0 && dt > 0 ? shakeOf(state, this.time) : { strong: 0, weak: 0 };
    const felt = Math.max(strong, weak) * strength > FELT;
    if (!felt && !this.shook) return;
    this.shook = felt;
    // Some browsers have no motors to offer, and some refuse. Neither is worth a word.
    pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: EVERY * 1000 * 1.6, strongMagnitude: strong * strength, weakMagnitude: weak * strength })?.catch?.(() => {});
  }
}
