import { clamp } from '../core/math';

const OUTSIDE = 20;
/** Heat stored per degree: coolant with the block around it, and oil. In joules. */
const WATER_MASS = 185_000;
const OIL_MASS = 28_000;
/** Heat passed between oil and water per degree of difference, in watts. */
const EXCHANGE = 1600;
const TANK_LITERS = 68;

export interface EngineLoad {
  /** Crankshaft power in watts; zero while coasting. */
  power: number;
  rpm: number;
  running: boolean;
  /** Speed of the air through the radiators in m/s. */
  airSpeed: number;
}

/** Temperatures, oil pressure and fuel: the slow side of an engine, and most of what the small gauges show. */
export class EngineHeat {
  /** In degrees Celsius. The car starts already driven, so nobody has to wait for it to warm up. */
  coolant = 74;
  oil = 66;
  /** In bar. */
  oilPressure = 0;
  /** In liters. */
  fuel = TANK_LITERS * 0.78;

  /** Share of a full tank. */
  get fuelShare(): number {
    return this.fuel / TANK_LITERS;
  }

  refill(): void {
    this.fuel = TANK_LITERS * 0.78;
    this.coolant = 84;
    this.oil = 82;
  }

  step(dt: number, { power, rpm, running, airSpeed }: EngineLoad): void {
    const made = Math.max(power, 0);
    const rubbing = running ? (18 + 0.0029 * rpm + 5.3e-7 * rpm * rpm) * rpm * 0.1047 : 0;

    // The thermostat keeps water out of the radiator until it is hot; a fan helps when the car stands still.
    const thermostat = clamp((this.coolant - 85) / 9, 0.02, 1);
    const fan = this.coolant > 98 ? 1300 : 0;
    const toWater = 0.44 * made + 0.45 * rubbing + (running ? 4000 : 0);
    const lost = (650 + fan + 42 * airSpeed) * thermostat * (this.coolant - OUTSIDE);
    const shared = EXCHANGE * (this.oil - this.coolant);
    this.coolant += ((toWater + shared - lost) / WATER_MASS) * dt;

    const toOil = 0.55 * rubbing + 0.08 * made;
    const oilLost = (80 + 4 * airSpeed) * (this.oil - OUTSIDE);
    this.oil += ((toOil - shared - oilLost) / OIL_MASS) * dt;

    // Cold oil is thick and holds pressure even at idle.
    const thickness = 0.75 + 1.6 * Math.exp(-(this.oil - 20) / 38);
    const wanted = running ? 5.8 * (1 - Math.exp((-rpm / 2100) * thickness)) : 0;
    this.oilPressure += (wanted - this.oilPressure) * (1 - Math.exp(-dt / 0.3));

    if (running) this.fuel = Math.max(0, this.fuel - (3.4e-4 * (rpm / 850) ** 0.9 + 1.16e-7 * made) * dt);
  }
}
