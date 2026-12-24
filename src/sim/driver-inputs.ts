/** What the driver is doing, however it was entered: keyboard, gamepad, wheel or autopilot. */
export interface DriverInputs {
  /** 0 to 1. */
  throttle: number;
  /** 0 to 1. */
  brake: number;
  /** -1 (full left) to 1 (full right). */
  steer: number;
}

export function createDriverInputs(): DriverInputs {
  return { throttle: 0, brake: 0, steer: 0 };
}
