import { clamp } from '../core/math';
import type { EngineSpec } from './car-spec';
import { Turbo } from './turbo';

const RPM = (2 * Math.PI) / 60;

/** Manifold pressure, in bar, at which the cylinders make just enough to turn themselves over. */
const DEAD_AIR = 0.2;
/** Lowest pressure the engine can pull behind a closed throttle. */
const DEEP_VACUUM = 0.18;

/** Below this the engine is dying. It gets a moment to save itself, as a real one does. */
const STALL_RPM = 420;
const STALL_SECONDS = 0.14;
const CATCH_SECONDS = 0.55;
/** After it catches, the engine gets this long to pull itself up to speed before it counts as stalled. */
const GRACE_SECONDS = 0.5;

/** This far past the red line the engine begins to wear, in rpm; see `wear`. */
const SPARE_RPM = 500;

/**
 * A four-stroke engine as its driver feels it. Air is what makes torque, and air arrives late: through a throttle that
 * takes time to open, a manifold that takes time to fill, and a turbo that takes time to spin up.
 */
export class Engine {
  running = false;
  cranking = false;
  /** Fuel is being cut at the rev limit right now. */
  limiting = false;
  /** 1 is a sound engine, 0 a dead one. */
  health = 1;
  /** Throttle plate opening, 0 to 1. */
  plate = 0;
  /** Pressure behind the throttle in bar above the air outside. Negative is vacuum. */
  boost = 0;
  /** Torque from the last step, in newton meters. */
  torque = 0;
  /** Torque it could give if nothing held it back. */
  available = 0;
  /** Something is holding the engine below what the pedal asks for. */
  held = false;

  private readonly turbo = new Turbo();
  private manifold = 1;
  private idleAir = 0.02;
  private crankTime = 0;
  private runTime = 0;
  private dyingTime = 0;
  private coasting = false;
  /** Torque per bar of air above `DEAD_AIR`, by rpm, worked out so a steady dyno run gives exactly the table. */
  private readonly perBar: [number, number][];

  constructor(readonly spec: EngineSpec) {
    this.perBar = spec.torque.map(([rpm, torque]) => [rpm, (torque + friction(rpm, spec)) / (this.steadyAir(rpm) - DEAD_AIR)]);
  }

  get blowOff(): number {
    return this.turbo.blowOff;
  }

  /** Turbo shaft speed, 0 to about 1. */
  get turboSpeed(): number {
    return this.spec.boostTarget > 0 ? this.turbo.speed : 0;
  }

  /** Skips the starter: running and settled at idle. */
  startRunning(): void {
    this.running = true;
    this.cranking = false;
    this.runTime = GRACE_SECONDS;
    this.manifold = 0.32;
    this.idleAir = 0.02;
  }

  /** Turns the starter on. It lets go once the engine catches. */
  crank(): void {
    if (this.running || this.cranking) return;
    this.cranking = true;
    this.crankTime = 0;
  }

  stop(): void {
    this.running = this.cranking = false;
  }

  /**
   * Advances by `dt` with the crankshaft turning at `speed` (rad/s) and returns the torque it puts out. Traction control
   * can hold the torque down to `limit`. The caller turns torque into motion, because what the engine drives decides that.
   */
  step(dt: number, pedal: number, speed: number, limit = Infinity): number {
    const { spec } = this;
    const rpm = speed / RPM;

    this.start(dt, rpm);
    this.wear(dt, rpm);
    this.breathe(dt, pedal, rpm);

    if (this.limiting ? rpm < spec.redlineRpm - 40 : rpm > spec.redlineRpm + 100) this.limiting = !this.limiting;
    // No fuel either while the car pushes the engine along on a closed throttle.
    if (this.coasting ? rpm < 1350 || pedal > 0.01 : rpm > 1700 && pedal < 0.01 && this.plate < 0.03) this.coasting = !this.coasting;

    let torque = 0;
    let free = 0;
    this.held = false;
    if (this.running && !this.limiting && !this.coasting) {
      const worn = 1 - 0.45 * (1 - this.health);
      free = table(this.perBar, rpm) * Math.max(this.manifold - DEAD_AIR, 0) * worn;
      torque = Math.min(free, Math.max(limit, 0) + friction(rpm, spec));
      this.held = torque < free * 0.97;
    }
    if (this.cranking) torque += 190 * clamp(1 - rpm / 270, 0, 1);

    const pumping = 32 * (1.03 - Math.min(this.manifold, 1.03));
    // Friction fades out near standstill: it stops an engine but never turns one backward.
    const drag = (friction(rpm, spec) + pumping) * clamp(speed / 6, 0, 1);
    this.torque = torque - drag;
    this.available = free - drag;
    return this.torque;
  }

  private start(dt: number, rpm: number): void {
    this.runTime = this.running ? this.runTime + dt : 0;
    this.dyingTime = rpm < STALL_RPM && this.runTime > GRACE_SECONDS ? this.dyingTime + dt : 0;
    if (this.dyingTime > STALL_SECONDS || (this.dyingTime > 0 && rpm < 120)) this.running = false;
    if (!this.cranking) return;
    this.crankTime += rpm > 150 ? dt : 0;
    if (this.health === 0) {
      if (this.crankTime > 1.2) this.cranking = false;
    } else if (this.crankTime > CATCH_SECONDS) {
      this.cranking = false;
      this.running = true;
      this.manifold = 0.8;
      this.idleAir = 0.034;
    }
  }

  /** Revs far past the red cost the engine, faster the further past they go. */
  private wear(dt: number, rpm: number): void {
    const past = rpm - this.spec.redlineRpm - SPARE_RPM;
    if (past <= 0) return;
    this.health = Math.max(0, this.health - (past / 1000) ** 2 * 0.35 * dt);
    if (this.health === 0) this.stop();
  }

  private breathe(dt: number, pedal: number, rpm: number): void {
    const { spec } = this;

    if (this.running) {
      const error = (spec.idleRpm - rpm) / 1000;
      if (pedal < 0.02 && rpm < spec.idleRpm * 1.6) this.idleAir = clamp(this.idleAir + error * 0.022 * dt, 0.008, 0.06);
      const idle = pedal < 0.05 ? clamp(this.idleAir + error * 0.018, 0.004, 0.07) : this.idleAir;
      const wanted = Math.max(pedal ** 1.35, idle);
      this.plate += (wanted - this.plate) * (1 - Math.exp(-dt / 0.045));
    } else {
      this.plate += (0.03 - this.plate) * (1 - Math.exp(-dt / 0.1));
    }

    const flow = this.running ? (rpm / spec.redlineRpm) * (this.manifold / (1 + spec.boostTarget)) : 0;
    // The first third of the pedal is the engine breathing on its own. The rest asks for boost.
    if (spec.boostTarget > 0) this.turbo.step(dt, flow, this.plate, spec.boostTarget * clamp((pedal - 0.35) / 0.55, 0, 1));

    const target = Math.max(DEEP_VACUUM, (1 + this.turbo.pipe) * passing(this.plate, rpm, spec));
    const fill = rpm < 50 ? 0.3 : 0.035 + 0.05 * clamp(1 - rpm / spec.redlineRpm, 0, 1);
    this.manifold += ((rpm < 50 ? 1 : target) - this.manifold) * (1 - Math.exp(-dt / fill));
    this.boost = this.manifold - 1;
  }

  /** Air pressure the engine settles at with the throttle wide open at a fixed speed. */
  private steadyAir(rpm: number): number {
    const { spec } = this;
    if (spec.boostTarget === 0) return passing(1, rpm, spec);
    const turbo = new Turbo();
    let air = 1;
    for (let t = 0; t < 12; t += 0.004) {
      turbo.step(0.004, (rpm / spec.redlineRpm) * (air / (1 + spec.boostTarget)), 1, spec.boostTarget);
      air = (1 + turbo.pipe) * passing(1, rpm, spec);
    }
    return air;
  }
}

/** Share of the pressure before the throttle that gets past it. A fast engine empties the manifold sooner. */
function passing(plate: number, rpm: number, spec: EngineSpec): number {
  const x = (5.7 * plate ** 1.3 * spec.redlineRpm) / Math.max(rpm, 300);
  return x / Math.sqrt(1 + x * x);
}

/** Torque lost to the engine's own friction. */
function friction(rpm: number, spec: EngineSpec): number {
  const r = rpm / spec.redlineRpm;
  return 18 + 22 * r + 30 * r * r;
}

/** Straight-line lookup in a table sorted by its first column. */
export function table(points: [number, number][], x: number): number {
  let [x0, y0] = points[0]!;
  if (x <= x0) return y0;
  for (const [x1, y1] of points) {
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
    [x0, y0] = [x1, y1];
  }
  return y0;
}
