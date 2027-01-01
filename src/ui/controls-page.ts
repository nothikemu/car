import { ACTIONS, ALL, canBind, type Action, type Keys } from '../input/bindings';
import type { Keyboard } from '../input/keyboard';
import { createWishes } from '../input/driver-controls';
import { STEPS, SteeringWheel, WheelSetupGuide, type WheelSetup } from '../input/steering-wheel';
import { byId } from './dom';

/** Writes the player's keys on every sign that mentions one. */
export function labelKeys(keys: Pick<Keys, 'label'>): void {
  for (const one of document.querySelectorAll<HTMLElement>('kbd[data-key], b[data-key]')) one.textContent = keys.label(one.dataset.key as Action);
}

/** What a wheel is called, without the numbers that browsers add. */
export const wheelName = (id: string): string => id.replace(/\s*\(.*$/, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim() || 'Steering wheel';

/** The part of the menu where every key can be changed, and a steering wheel set up. */
export class ControlsPage {
  private readonly buttons = new Map<Action, HTMLButtonElement>();
  private readonly note = byId('keys-note');
  private readonly words = byId('wheel-text');
  private readonly set = byId<HTMLButtonElement>('wheel-set');
  private readonly skip = byId<HTMLButtonElement>('wheel-skip');
  private readonly remove = byId<HTMLButtonElement>('wheel-remove');
  private readonly live = byId('wheel-live');
  private readonly reader = new SteeringWheel(() => {});
  private asking: Action | null = null;
  private guide: WheelSetupGuide | null = null;

  constructor(
    private readonly keys: Keys,
    private readonly keyboard: Pick<Keyboard, 'ask'>,
    private readonly settings: { wheel: WheelSetup | null },
    private readonly changed: () => void,
  ) {
    byId('keys').append(
      ...ALL.map((action) => {
        const row = document.createElement('p');
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'key' });
        button.addEventListener('click', () => this.ask(action));
        this.buttons.set(action, button);
        row.append(Object.assign(document.createElement('span'), { textContent: ACTIONS[action].name }), button);
        return row;
      }),
    );
    byId('keys-reset').addEventListener('click', () => {
      this.leave();
      keys.reset();
      this.say('The usual keys are back.');
      changed();
      this.show();
    });
    this.set.addEventListener('click', () => {
      this.leave();
      this.guide = new WheelSetupGuide();
      this.show();
    });
    this.skip.addEventListener('click', () => {
      this.guide?.skip();
      this.finish();
    });
    this.remove.addEventListener('click', () => {
      if (this.guide) this.guide = null;
      else settings.wheel = null;
      changed();
      this.show();
    });
  }

  /** Whether the next key belongs to this page. */
  get waiting(): boolean {
    return this.asking !== null;
  }

  /** Lets go of everything that was begun. */
  leave(): void {
    this.keyboard.ask(null);
    this.asking = this.guide = null;
    this.say('');
  }

  private ask(action: Action): void {
    this.leave();
    this.asking = action;
    this.keyboard.ask((code) => {
      this.asking = null;
      if (code !== 'Escape') {
        if (canBind(code)) {
          const other = this.keys.bind(action, code);
          this.say(other ? `${ACTIONS[other].name} is on ${this.keys.label(other)} now.` : '');
          this.changed();
        } else this.say(`${this.keys.nameOf(code)} has to stay what it is. Try another key.`);
      }
      this.show();
    });
    this.show();
  }

  private say(words: string): void {
    this.note.textContent = words;
  }

  show(): void {
    for (const [action, button] of this.buttons) {
      const asked = action === this.asking;
      button.classList.toggle('asked', asked);
      button.textContent = asked ? 'Press a key' : this.keys.label(action);
      button.setAttribute('aria-label', asked ? `Press a key for: ${ACTIONS[action].name}` : `${ACTIONS[action].name}: ${this.keys.label(action)}. Change it`);
    }
    labelKeys(this.keys);
    const { guide } = this;
    const { wheel } = this.settings;
    this.words.textContent = guide && guide.step !== 'done' ? STEPS[guide.step] : wheel ? wheelName(wheel.id) : 'Plug one in, and a few movements tell the game how it works.';
    this.set.hidden = guide !== null;
    this.set.textContent = wheel ? 'Set it up again' : 'Set up a wheel';
    this.skip.hidden = !guide?.canSkip;
    this.remove.hidden = !guide && !wheel;
    this.remove.textContent = guide ? 'Stop' : 'Remove';
  }

  /** Watches the wheel while the page is open. */
  update(seconds: number): void {
    const devices = [...(navigator.getGamepads?.() ?? [])];
    if (this.guide) {
      const before = this.guide.step;
      this.guide.watch(seconds, devices);
      if (this.guide.step !== before) this.finish();
    }
    const wishes = createWishes();
    const there = !this.guide && this.reader.read(this.settings.wheel, devices, wishes);
    this.live.hidden = !there;
    if (!there) return;
    for (const [name, share] of [['steer', wishes.steer / 2 + 0.5], ['gas', wishes.throttle], ['brake', wishes.brake]] as const) this.live.querySelector<HTMLElement>(`[data-axis="${name}"]`)!.style.setProperty('--share', String(share));
  }

  private finish(): void {
    const found = this.guide?.result;
    if (found) {
      this.settings.wheel = found;
      this.guide = null;
      this.changed();
    }
    this.show();
  }
}
