import { clamp, lerp } from '../core/math';

/** Boost the compressor makes at full shaft speed, in bar above the air outside. */
const FULL_SPEED_BOOST = 1.45;
/** Exhaust flow (share of the most the engine can make) needed to turn the turbine at all, and to reach full speed. */
const THRESHOLD_FLOW = 0.05;
const FULL_FLOW = 0.36;

/** Two small turbochargers acting as one: a spinning shaft pushed by exhaust and slowed by the air it compresses. */
export class Turbo {
  /** Shaft speed, 1 being the most it is built for. */
  speed = 0.1;
  /** Pressure in the pipe before the throttle, in bar above the air outside. */
  pipe = 0;
  /** How hard the blow-off valve is venting, 0 to 1. */
  blowOff = 0;

  private wastegate = 0;
  private venting = false;

  /**
   * `flow` is the exhaust flow as a share of the engine's most, `plate` the throttle opening, `wanted` the boost the
   * wastegate is set to hold.
   */
  step(dt: number, flow: number, plate: number, wanted: number): void {
    const free = Math.sqrt(Math.min(Math.max(flow - THRESHOLD_FLOW, 0) / (FULL_FLOW - THRESHOLD_FLOW), 2.2));
    const hold = Math.sqrt(Math.max(wanted, 0) / FULL_SPEED_BOOST);

    // The wastegate leads exhaust around the turbine once boost nears its setting. It moves with a small lag.
    const supply = FULL_SPEED_BOOST * this.speed * this.speed;
    const open = clamp((supply - (wanted - 0.34)) / 0.36, 0, 1);
    this.wastegate += (open - this.wastegate) * (1 - Math.exp(-dt / 0.03));
    const target = lerp(free, Math.min(free, hold), this.wastegate);

    // More exhaust spins it up faster. Off the throttle it coasts for seconds, which is why a quick lift costs little.
    const time = target > this.speed ? 0.085 / (flow + 0.04) : lerp(3, 0.6, plate);
    this.speed += (target - this.speed) * (1 - Math.exp(-dt / time));

    if (plate < 0.12 && this.pipe > 0.25) this.venting = true;
    else if (plate > 0.2 || this.pipe < 0.05) this.venting = false;

    if (this.venting) this.pipe -= this.pipe * (1 - Math.exp(-dt / 0.085));
    else this.pipe += (FULL_SPEED_BOOST * this.speed * this.speed - this.pipe) * (1 - Math.exp(-dt / 0.05));
    this.blowOff = this.venting ? clamp(this.pipe / 1.2, 0, 1) : 0;
  }
}
