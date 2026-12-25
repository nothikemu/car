/** What the driver is doing, however it was entered: keyboard, gamepad, wheel or autopilot. */
export interface DriverInputs {
  /** 0 to 1. */
  throttle: number;
  /** 0 to 1. */
  brake: number;
  /** -1 (full left) to 1 (full right). */
  steer: number;
  /** Clutch pedal, 0 (up) to 1 (down). Only matters in the mode with a clutch pedal. */
  clutch: number;
  /** 0 to 1. Holds the rear wheels and lets the engine run free. */
  handbrake: number;
}

export function createDriverInputs(): DriverInputs {
  return { throttle: 0, brake: 0, steer: 0, clutch: 0, handbrake: 0 };
}
