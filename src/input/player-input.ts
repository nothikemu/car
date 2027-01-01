import type { Keys } from './bindings';
import { createWishes, type Wishes } from './driver-controls';
import { GamepadInput } from './gamepad';
import { SteeringWheel, type WheelSetup } from './steering-wheel';

/** What the player wants, from whichever they are using: keys, a gamepad or a steering wheel. */
export class PlayerInput {
  readonly pad = new GamepadInput();
  private readonly wheel: SteeringWheel;
  private readonly wishes = createWishes();
  /** Whether the last wish came from the gamepad. */
  onPad = false;

  /** `wheelSetup` gives the player's steering wheel, if they have set one up, and `shift` is called when they pull a paddle. */
  constructor(
    private readonly keys: Pick<Keys, 'isDown'>,
    private readonly wheelSetup: () => WheelSetup | null = () => null,
    shift: (by: 1 | -1) => void = () => {},
  ) {
    this.wheel = new SteeringWheel(shift);
  }

  private readWheel(out: Wishes): boolean {
    const setup = this.wheelSetup();
    this.pad.not = setup?.id ?? null;
    return setup !== null && this.wheel.read(setup, [...(navigator.getGamepads?.() ?? [])], out);
  }

  /** Whether someone pulls a trigger or presses a pedal, to get going from a sign. */
  wantsToGo(): boolean {
    const wishes = createWishes();
    return (this.readWheel(wishes) || this.pad.read(wishes)) && wishes.throttle > 0.3;
  }

  /** `awake` is false while a menu is open and nothing should reach the car. */
  read(awake: boolean): Wishes {
    const { wishes, keys } = this;
    const down = (...actions: Parameters<Keys['isDown']>) => Number(awake && keys.isDown(...actions));
    wishes.throttle = down('go');
    wishes.brake = down('brake');
    wishes.steer = down('right') - down('left');
    wishes.clutch = down('clutch');
    wishes.handbrake = down('handbrake');
    wishes.analog = wishes.direct = false;
    const pressed = wishes.throttle + wishes.brake + Math.abs(wishes.steer) + wishes.handbrake > 0;
    // Keys come first, for anyone who wants to help a friend at the wheel.
    const steered = this.readWheel(pressed ? createWishes() : wishes) && !pressed;
    // The pad is read even when nobody listens, so that its menu button still works.
    const touched = this.pad.read(wishes);
    if (touched || pressed || steered) this.onPad = touched;
    if (!awake) Object.assign(wishes, createWishes());
    return wishes;
  }
}
