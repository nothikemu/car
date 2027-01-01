import { clamp, lerp, smoothstep } from '../core/math';
import type { CarSpec } from './car-spec';

/**
 * - `automatic`: the car chooses gears.
 * - `paddles`: the driver chooses, the car shifts in a tenth of a second.
 * - `manual`: the driver moves the lever, the car works the clutch and matches revs.
 * - `clutch`: the driver does everything, mistakes included.
 */
export type ShiftMode = 'automatic' | 'paddles' | 'manual' | 'clutch';

export const SHIFT_MODES: readonly ShiftMode[] = ['automatic', 'paddles', 'manual', 'clutch'];

export interface ShiftProgress {
  active: boolean;
  from: number;
  to: number;
  /** 0 when the shift starts, 1 when the clutch is home again. */
  progress: number;
  /** Way of the lever: 0 while it is still in the old gear, 1 once it is in the new one. */
  lever: number;
  /** The driver asked for it, not the automatic. */
  asked: boolean;
}

export interface GearboxSpec {
  /** From first to top gear, six at most. */
  ratios: number[];
  reverse: number;
  final: number;
  /** Time for a shift compared to the first car's. Left out it is the same. */
  swift?: number;
}

/** What the gearbox needs to know each step. Speeds are in rad/s at the engine and in m/s for the car. */
export interface Driving {
  throttle: number;
  brake: number;
  clutch: number;
  engineSpeed: number;
  speed: number;
  /** The car slides, or the handbrake is about to make it: 0 to 1. */
  sliding: number;
}

/** What it asks for in return. */
export interface GearboxDemand {
  throttle: number;
  /** Clutch pedal, 0 up to 1 down. */
  clutch: number;
}

const RPM = (2 * Math.PI) / 60;

/** Seconds to open the clutch, move between gears, and close the clutch again. */
const TIMES: Record<ShiftMode, readonly [open: number, across: number, close: number]> = {
  automatic: [0.05, 0.1, 0.1],
  paddles: [0.025, 0.045, 0.04],
  manual: [0.07, 0.17, 0.13],
  // The driver's own foot does the rest.
  clutch: [0, 0.18, 0],
};
/** Seconds a hand takes from the wheel to the lever, and how long it stays there after a shift in case of another. */
const REACH = 0.17;
export const HAND_STAYS = 1;

/** Seconds over which the automatic forgets that the driver was in a hurry. */
const CALM_DOWN = 3;

/** A gearbox with synchronizers, and the shift logic for each mode. */
export class Gearbox {
  /** Engaged gear: 1 to 6, 0 for neutral, -1 for reverse. */
  gear = 1;
  mode: ShiftMode = 'automatic';
  readonly shift: ShiftProgress = { active: false, from: 1, to: 1, progress: 0, lever: 1, asked: false };
  /** Set for a moment when a shift is refused or the gears grind. */
  refused = 0;
  /** Seconds the automatic still leaves the driver's own choice alone. */
  handsOff = 0;

  private elapsed = 0;
  /** The gear a driver asked for while a shift was still running. */
  private next: number | null = null;
  /** Seconds the running shift waits for the driver's hand, and how long that hand has had the clutch as a warning. */
  private wait = 0;
  private clutchDown = 0;
  private sinceShift = 10;
  /** How hard the driver was pushing lately, 0 to 1, and for how long the engine has been at its limit. */
  private hurry = 0;
  private atLimit = 0;
  private readonly spec: GearboxSpec;
  /** The highest gear, and how the engine's range of revs compares to the first car's. */
  readonly top: number;
  private readonly scale: number;

  constructor(
    private readonly car: CarSpec,
    private readonly redline = car.engine.redlineRpm,
  ) {
    this.spec = car.gearbox;
    this.top = car.gearbox.ratios.length;
    this.scale = this.redline / 7500;
  }

  /** A shift is running or only just finished, so engine and wheels may still be finding the same speed. */
  get settling(): boolean {
    return this.shift.active || this.sinceShift < 0.4;
  }

  /** Total reduction from engine to wheels. Zero in neutral, negative in reverse. */
  ratio(gear = this.gear): number {
    if (gear === 0) return 0;
    return (gear < 0 ? -this.spec.reverse : this.spec.ratios[gear - 1]!) * this.spec.final;
  }

  /** The gear this will be in once every shift the driver asked for is through. */
  get bound(): number {
    return this.next ?? (this.shift.active ? this.shift.to : this.gear);
  }

  /** Engine speed a gear would need at a road speed, in rpm. */
  rpmIn(gear: number, speed: number): number {
    return Math.abs((speed / this.car.rollingRadius) * this.ratio(gear)) / RPM;
  }

  /** The gear a driver would be in at this speed, cruising. */
  gearFor(speed: number): number {
    for (let g = 1; g < this.top; g++) if (this.rpmIn(g, speed) < this.redline * 0.573) return g;
    return this.top;
  }

  put(gear: number): void {
    this.gear = gear;
    Object.assign(this.shift, { active: false, from: gear, to: gear, progress: 0, lever: 1 });
    this.sinceShift = 10;
    this.next = null;
    this.refused = this.handsOff = this.hurry = this.atLimit = 0;
  }

  /** Asks for a gear. Returns false when it is refused. */
  select(gear: number, driving: Driving, asked = true): boolean {
    const to = clamp(Math.round(gear), -1, this.top);
    if (to === this.gear && !this.shift.active) return true;
    if (this.shift.active) {
      // A second pull on the paddle while the first shift is running is honored right after.
      if (asked) this.next = to;
      return asked;
    }

    const wrongWay = (to === -1 && driving.speed > 1.5) || (to > 0 && driving.speed < -1.5);
    const overRev = this.mode !== 'clutch' && to > 0 && this.rpmIn(to, driving.speed) > this.redline + 120;
    const clutchUp = this.mode === 'clutch' && to !== 0 && driving.clutch < 0.6 && !this.revsMatch(to, driving);
    if (wrongWay || overRev || clutchUp) {
      this.refused = 0.25;
      return false;
    }

    Object.assign(this.shift, { active: true, from: this.gear, to, progress: 0, lever: 0, asked });
    this.elapsed = 0;
    const ready = this.sinceShift < HAND_STAYS ? REACH : this.mode === 'clutch' ? this.clutchDown : 0;
    this.wait = this.mode === 'manual' || this.mode === 'clutch' ? Math.max(REACH - TIMES[this.mode][0] - ready, 0) : 0;
    return true;
  }

  step(dt: number, driving: Driving): GearboxDemand {
    this.refused = Math.max(0, this.refused - dt);
    this.sinceShift += dt;
    this.clutchDown = driving.clutch > 0.5 ? this.clutchDown + dt : 0;
    this.handsOff = Math.max(0, this.handsOff - dt);
    this.hurry = Math.max(driving.throttle, this.hurry * Math.exp(-dt / CALM_DOWN));
    this.atLimit = driving.engineSpeed / RPM > this.redline - 40 ? this.atLimit + dt : 0;
    if (this.mode === 'automatic' && !this.shift.active) this.choose(driving);
    if (!this.shift.active) return { throttle: driving.throttle, clutch: driving.clutch };
    return this.moveLever(dt, driving);
  }

  private moveLever(dt: number, driving: Driving): GearboxDemand {
    const { shift } = this;
    const swift = this.spec.swift ?? 1;
    const [open, across, close] = TIMES[this.mode].map((time) => time * swift) as [number, number, number];
    this.elapsed += dt;
    const t = this.elapsed - this.wait;
    shift.progress = Math.min(this.elapsed / (this.wait + open + across + close), 1);
    shift.lever = clamp((t - open) / across, 0, 1);

    // The hand is still on its way. Until it arrives the car just drives on.
    if (t < 0) return { throttle: driving.throttle, clutch: driving.clutch };
    if (t < open) return { throttle: 0, clutch: Math.max(t / open, driving.clutch) };

    if (t < open + across) {
      this.gear = 0;
      if (this.mode === 'clutch') return { throttle: driving.throttle, clutch: driving.clutch };
      return { throttle: this.blip(driving), clutch: 1 };
    }

    if (this.gear !== shift.to) {
      // With a real clutch pedal, letting it up too early leaves the lever in neutral.
      if (this.mode === 'clutch' && shift.to !== 0 && driving.clutch < 0.5 && !this.revsMatch(shift.to, driving)) {
        this.put(0);
        this.refused = 0.25;
        return { throttle: driving.throttle, clutch: driving.clutch };
      }
      this.gear = shift.to;
    }
    if (t >= open + across + close) {
      shift.active = false;
      this.sinceShift = 0;
      const { next } = this;
      this.next = null;
      if (next !== null) this.select(next, driving);
      return { throttle: driving.throttle, clutch: driving.clutch };
    }
    const home = (t - open - across) / close;
    return { throttle: lerp(this.blip(driving), driving.throttle, home * home), clutch: Math.max(1 - home, driving.clutch) };
  }

  /** Throttle that brings the engine to the speed the next gear needs. Only a downshift needs any. */
  private blip(driving: Driving): number {
    const { to } = this.shift;
    if (to === 0) return 0;
    const wanted = this.rpmIn(to, driving.speed);
    if (wanted < 1200) return 0;
    return clamp((wanted - driving.engineSpeed / RPM) / 900, 0, 0.9);
  }

  private revsMatch(gear: number, driving: Driving): boolean {
    return Math.abs(this.rpmIn(gear, driving.speed) - driving.engineSpeed / RPM) < 300;
  }

  /** The automatic's judgment: late shifts when the driver is in a hurry, early ones when not. */
  private choose(driving: Driving): void {
    const { throttle, brake, speed, sliding } = driving;
    if (this.gear < 1 || this.sinceShift < 0.25) return;
    const rpm = this.rpmIn(this.gear, speed);

    if (sliding > 0.5) {
      this.chooseSliding(driving, rpm);
      return;
    }
    const up = lerp(2200 * this.scale, this.redline - 90, smoothstep(0.05, 0.9, Math.max(throttle, this.hurry * 0.75)) ** 1.15);
    if (this.handsOff > 0 && rpm < this.redline - 90 && rpm > 1100) return;
    if (this.gear < this.top && rpm > up && brake < 0.05) {
      this.select(this.gear + 1, driving, false);
      return;
    }

    if (this.gear === 1) return;
    const down = Math.max(lerp(1150, 3300 * this.scale, throttle * throttle), lerp(1150, 3600 * this.scale, brake));
    if (throttle > 0.85 && this.sinceShift > 0.5) {
      const best = this.lowestWithRoom(speed);
      if (best < this.gear) {
        this.select(best, driving, false);
        return;
      }
    }
    // First is for pulling away. Dropping into it while still rolling would jolt the car.
    if (this.gear === 2 && speed > 3.2 && throttle < 0.6) return;
    if (rpm < down && this.rpmIn(this.gear - 1, speed) < up - 250) this.select(this.gear - 1, driving, false);
  }

  /** In a slide it goes to the gear that can keep the rear wheels spinning, once, and then stays out of the way. */
  private chooseSliding(driving: Driving, rpm: number): void {
    if (this.atLimit > 0.25 && this.gear < 4) {
      this.select(this.gear + 1, driving, false);
      return;
    }
    const best = Math.max(this.lowestWithRoom(driving.speed), 2);
    if (this.gear > best && rpm < 4200 * this.scale) this.select(best, driving, false);
  }

  /** The lowest gear that still has room to pull. First only counts at walking pace: it has more than the tires can use. */
  private lowestWithRoom(speed: number): number {
    for (let g = 1; g < this.top; g++) if (this.rpmIn(g, speed) < this.redline * (g === 1 ? 0.47 : 0.827)) return g;
    return this.top;
  }
}
