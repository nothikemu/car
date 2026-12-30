import { createWishes, type Wishes } from './driver-controls';
import { GamepadInput } from './gamepad';
import type { Keyboard } from './keyboard';

export const GO_KEYS = ['KeyW', 'ArrowUp'];
export const DRIVE_KEYS = [...GO_KEYS, 'KeyA', 'KeyS', 'KeyD', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Space'];

/** What the player wants, from whichever they are using: keys or a gamepad. */
export class PlayerInput {
  readonly pad = new GamepadInput();
  private readonly wishes = createWishes();

  constructor(private readonly keyboard: Pick<Keyboard, 'isDown'>) {}

  /** Whether someone pulls a trigger or a stick, to get going from a sign. */
  wantsToGo(): boolean {
    const wishes = createWishes();
    return this.pad.read(wishes) && wishes.throttle > 0.3;
  }

  /** `awake` is false while a menu is open and nothing should reach the car. */
  read(awake: boolean): Wishes {
    const { wishes, keyboard } = this;
    const down = (...codes: string[]) => Number(awake && keyboard.isDown(...codes));
    wishes.throttle = down(...GO_KEYS);
    wishes.brake = down('KeyS', 'ArrowDown');
    wishes.steer = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft');
    wishes.clutch = down('ShiftLeft', 'ShiftRight');
    wishes.handbrake = down('Space');
    wishes.analog = false;
    // The pad is read even when nobody listens, so that its menu button still works.
    const touched = this.pad.read(wishes);
    if (touched && !awake) Object.assign(wishes, createWishes());
    return wishes;
  }
}
