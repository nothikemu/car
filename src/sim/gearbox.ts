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
}

export interface GearboxSpec {
  /** First to sixth. */
  ratios: number[];
  reverse: number;
  final: number;
}

/** What the gearbox needs to know each step. Speeds are in rad/s at the engine and in m/s for the car. */
export interface Driving {
  throttle: number;
  brake: number;
  clutch: number;
  engineSpeed: number;
  speed: number;
}

/** What it asks for in return. */
export interface GearboxDemand {
  throttle: number;
  /** Clutch pedal, 0 up to 1 down. */
  clutch: number;
}

const RPM = (2 * Math.PI) / 60;

/** Seconds to open the clutch, move between gears, and close the clutch again. */
const BY_PADDLE = [0.025, 0.045, 0.04] as const;
const BY_HAND = [0.07, 0.14, 0.13] as const;
/** With a clutch pedal only the lever takes time. */
const LEVER = [0, 0.17, 0] as const;

/** A six-speed gearbox with synchronizers, and the shift logic for each mode. */
export class Gearbox {
  /** Engaged gear: 1 to 6, 0 for neutral, -1 for reverse. */
  gear = 1;
  mode: ShiftMode = 'automatic';
  readonly shift: ShiftProgress = { active: false, from: 1, to: 1, progress: 0 };
  /** Set for a moment when a shift is refused or the gears grind. */
  refused = 0;
  /** Seconds the automatic still leaves the driver's own choice alone. */
  handsOff = 0;

  private elapsed = 0;
  private sinceShift = 10;
  private readonly spec: GearboxSpec;

  constructor(
    private readonly car: CarSpec,
    private readonly redline = car.engine.redlineRpm,
  ) {
    this.spec = car.gearbox;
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

  /** Engine speed a gear would need at a road speed, in rpm. */
  rpmIn(gear: number, speed: number): number {
    return Math.abs((speed / this.car.rollingRadius) * this.ratio(gear)) / RPM;
  }

  /** The gear a driver would be in at this speed, cruising. */
  gearFor(speed: number): number {
    for (let g = 1; g < 6; g++) if (this.rpmIn(g, speed) < 4300) return g;
    return 6;
  }

  put(gear: number): void {
    this.gear = gear;
    Object.assign(this.shift, { active: false, from: gear, to: gear, progress: 0 });
    this.sinceShift = 10;
    this.refused = this.handsOff = 0;
  }

  /** Asks for a gear. Returns false when it is refused. */
  select(gear: number, driving: Driving): boolean {
    const to = clamp(Math.round(gear), -1, 6);
    if (to === this.gear && !this.shift.active) return true;
    if (this.shift.active) {
      // A second pull on the paddle while the first shift is running is honored right after.
      return false;
    }

    const wrongWay = (to === -1 && driving.speed > 1.5) || (to > 0 && driving.speed < -1.5);
    const overRev = this.mode !== 'clutch' && to > 0 && this.rpmIn(to, driving.speed) > this.redline + 120;
    const clutchUp = this.mode === 'clutch' && to !== 0 && driving.clutch < 0.6 && !this.revsMatch(to, driving);
    if (wrongWay || overRev || clutchUp) {
      this.refused = 0.25;
      return false;
    }

    Object.assign(this.shift, { active: true, from: this.gear, to, progress: 0 });
    this.elapsed = 0;
    return true;
  }

  step(dt: number, driving: Driving): GearboxDemand {
    this.refused = Math.max(0, this.refused - dt);
    this.sinceShift += dt;
    this.handsOff = Math.max(0, this.handsOff - dt);
    if (this.mode === 'automatic' && !this.shift.active) this.choose(driving);
    if (!this.shift.active) return { throttle: driving.throttle, clutch: driving.clutch };
    return this.moveLever(dt, driving);
  }

  private moveLever(dt: number, driving: Driving): GearboxDemand {
    const { shift } = this;
    const [open, across, close] = this.mode === 'paddles' ? BY_PADDLE : this.mode === 'clutch' ? LEVER : BY_HAND;
    this.elapsed += dt;
    const t = this.elapsed;
    shift.progress = Math.min(t / (open + across + close), 1);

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
    const { throttle, brake, speed } = driving;
    if (this.gear < 1 || this.sinceShift < 0.25) return;
    const rpm = this.rpmIn(this.gear, speed);

    const up = lerp(2200, this.redline - 90, smoothstep(0.05, 0.9, throttle) ** 1.15);
    if (this.handsOff > 0 && rpm < this.redline - 90 && rpm > 1100) return;
    if (this.gear < 6 && rpm > up && brake < 0.05) {
      this.select(this.gear + 1, driving);
      return;
    }

    if (this.gear === 1) return;
    const down = Math.max(lerp(1150, 3300, throttle * throttle), lerp(1150, 3600, brake));
    if (throttle > 0.85 && this.sinceShift > 0.7) {
      // Floored: go straight to the lowest gear that still has room to pull.
      for (let g = 1; g < this.gear; g++) {
        if (this.rpmIn(g, speed) < this.redline - 1300) {
          this.select(g, driving);
          return;
        }
      }
    }
    // First is for pulling away. Dropping into it while still rolling would jolt the car.
    if (this.gear === 2 && speed > 3.2 && throttle < 0.6) return;
    if (rpm < down && this.rpmIn(this.gear - 1, speed) < up - 250) this.select(this.gear - 1, driving);
  }
}
