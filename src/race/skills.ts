import { MPH } from '../core/math';
import type { VehicleState } from '../sim/vehicle-state';

/** Sliding counts from this angle on, in degrees, and above this speed, in m/s. */
const DRIFT_FROM = 12;
const DRIFT_SPEED = 8;
/** This fast counts by itself. */
const FAST = 140 * MPH;
/** All wheels in the air for this long is a jump. */
const JUMP = 0.35;
/** Seconds without anything worth points after which a chain is over. */
const CALM = 2.6;
/** A knock this hard breaks the chain. */
const BREAKS = 0.1;
/** Every so many points the whole chain counts once more, up to five times. */
const STEP = 1500;
const MOST = 5;
/** Points for one credit. */
const RATE = 10;
/** Side by side with less than this between the cars, in meters, and this much faster, in m/s, is a close call. */
const CLOSE = 1.1;
const RUSH = 8;

export interface Neighbor {
  position: { x: number; z: number };
  velocity: { x: number; z: number };
  halfLength: number;
  halfWidth: number;
}

/** What the player sees of a chain. */
export interface Chain {
  /** What earned the last points. */
  label: string;
  points: number;
  times: number;
  /** Whether it is still growing, was just booked, or just lost. */
  state: 'none' | 'on' | 'booked' | 'lost';
}

/** Angle between where a car points and where it goes, in degrees. */
export function driftAngle({ speed, sideways }: Pick<VehicleState, 'speed' | 'sideways'>): number {
  return (Math.atan2(Math.abs(sideways), Math.abs(speed)) * 180) / Math.PI;
}

/** Points a slide earns per second: more for more angle and more speed. */
export function driftRate(state: Pick<VehicleState, 'speed' | 'sideways'>): number {
  const pace = Math.hypot(state.speed, state.sideways);
  const angle = driftAngle(state);
  if (angle < DRIFT_FROM || angle > 100 || pace < DRIFT_SPEED) return 0;
  return Math.min(angle, 55) * (pace / MPH) * 0.1;
}

/** Counts what makes driving fun: sliding, jumping, going fast and getting past others by a hair. */
export class Skills {
  readonly chain: Chain = { label: '', points: 0, times: 1, state: 'none' };
  private quiet = 0;
  private air = 0;
  private readonly passing = new Map<Neighbor, number>();
  private clock = 0;

  /** `book` gets the credits when a chain ends well. */
  constructor(private readonly book: (credits: number) => void) {}

  reset(): void {
    Object.assign(this.chain, { label: '', points: 0, times: 1, state: 'none' });
    this.quiet = this.air = 0;
    this.passing.clear();
  }

  update(dt: number, state: VehicleState, neighbors: readonly Neighbor[]): void {
    const { chain } = this;
    this.clock += dt;
    this.quiet += dt;
    if (chain.state === 'on' && state.hit > BREAKS) {
      chain.state = 'lost';
      this.quiet = 0;
      this.passing.clear();
      return;
    }

    const grounded = state.wheels.some((wheel) => wheel.load > 0);
    this.air = grounded ? 0 : this.air + dt;
    const rate = grounded ? driftRate(state) : 0;
    if (rate > 0) this.add('Drift', rate * dt);
    if (this.air > JUMP) this.add('Jump', 450 * dt);
    if (state.speed > FAST) this.add('High speed', 45 * dt);
    this.lookForClose(state, neighbors);

    if (this.quiet < CALM) return;
    if (chain.state === 'on') {
      chain.state = 'booked';
      this.quiet = 0;
      this.book(this.worth);
    } else if (chain.state !== 'none') this.reset();
  }

  /** Something got in the way and is not there anymore. Heavier things are worth more. */
  wreck(mass: number): void {
    this.add('Wreckage', 30 + Math.min(mass, 200) * 0.9);
  }

  /** Credits the chain is worth. */
  get worth(): number {
    return Math.round((this.chain.points * this.chain.times) / RATE);
  }

  private add(label: string, points: number): void {
    const { chain } = this;
    if (chain.state !== 'on') Object.assign(chain, { points: 0, state: 'on' });
    chain.label = label;
    chain.points += points;
    chain.times = Math.min(1 + Math.floor(chain.points / STEP), MOST);
    this.quiet = 0;
  }

  private lookForClose({ position: p, orientation: q, speed, sideways }: VehicleState, neighbors: readonly Neighbor[]): void {
    const heading = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const [vx, vz] = [-sin * speed + cos * sideways, -cos * speed - sin * sideways];
    for (const other of neighbors) {
      const [dx, dz] = [other.position.x - p.x, other.position.z - p.z];
      if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
      const [ahead, aside] = [-dx * sin - dz * cos, Math.abs(dx * cos - dz * sin)];
      const beside = Math.abs(ahead) < other.halfLength + 1.6 && aside - other.halfWidth - 0.95 < CLOSE;
      const rush = Math.hypot(vx - other.velocity.x, vz - other.velocity.z);
      if (beside && rush > RUSH && !this.passing.has(other)) this.passing.set(other, this.clock);
      else if (!beside && this.passing.has(other)) {
        // Past it, and nothing touched.
        if (this.clock - this.passing.get(other)! < 1.6) {
          const against = vx * other.velocity.x + vz * other.velocity.z < 0;
          this.add(against ? 'Oncoming, by a hair' : 'Close pass', against ? 320 : 200);
        }
        this.passing.delete(other);
      }
    }
    if (this.passing.size > 20) this.passing.clear();
  }
}
