import type { Keyboard } from './keyboard';

/** Everything a key can do, and the keys that do it unless the player says otherwise. */
export const ACTIONS = {
  go: { name: 'Go', keys: ['KeyW', 'ArrowUp'] },
  brake: { name: 'Brake, reverse', keys: ['KeyS', 'ArrowDown'] },
  left: { name: 'Steer left', keys: ['KeyA', 'ArrowLeft'] },
  right: { name: 'Steer right', keys: ['KeyD', 'ArrowRight'] },
  handbrake: { name: 'Handbrake', keys: ['Space'] },
  rewind: { name: 'Rewind', keys: ['KeyB'] },
  view: { name: 'Inside, outside', keys: ['KeyC'] },
  map: { name: 'Map', keys: ['KeyM'] },
  road: { name: 'Back to the road', keys: ['KeyR'] },
  photo: { name: 'Photo', keys: ['KeyP'] },
  radio: { name: 'Next station', keys: ['KeyN'] },
  time: { name: 'Next time of day', keys: ['KeyT'] },
  lookLeft: { name: 'Look left', keys: ['KeyZ'] },
  lookRight: { name: 'Look right', keys: ['KeyX'] },
  shiftUp: { name: 'Shift up', keys: ['KeyE'] },
  shiftDown: { name: 'Shift down', keys: ['KeyQ'] },
  clutch: { name: 'Clutch', keys: ['ShiftLeft', 'ShiftRight'] },
  join: { name: 'Take a race', keys: ['Enter'] },
  horn: { name: 'Horn', keys: ['KeyH'] },
  full: { name: 'Full screen', keys: ['KeyF'] },
} as const satisfies Record<string, { name: string; keys: readonly string[] }>;
export type Action = keyof typeof ACTIONS;
export const ALL = Object.keys(ACTIONS) as Action[];

/** The keys that a player has chosen. Everything else stays as it was. */
export type Bindings = Partial<Record<Action, string>>;

/** These open the menu and pick gears, and cannot be given away. */
const TAKEN = /^(Escape|Digit[0-9]|F[0-9]+|Tab|MetaLeft|MetaRight|ControlLeft|ControlRight|AltLeft|AltRight)$/;
export const canBind = (code: string): boolean => !TAKEN.test(code);

const WORDS: Record<string, string> = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ShiftLeft: 'Shift', ShiftRight: 'Shift', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', NumpadEnter: 'Enter', CapsLock: 'Caps' };

/** Listens for what keys mean instead of for the keys themselves. */
export class Keys {
  private readonly actions = new Map<Action, (() => void)[]>();
  /** What is printed on the keys of this keyboard, where the browser tells. */
  private printed: { get(code: string): string | undefined } | null = null;

  constructor(
    private readonly keyboard: Pick<Keyboard, 'isDown'> & { onAny: ((code: string) => void) | null },
    private readonly chosen: () => Bindings,
  ) {
    keyboard.onAny = (code) => {
      for (const [action, todo] of this.actions) if (this.codes(action).includes(code)) for (const act of todo) act();
    };
  }

  /** The keys for an action, the player's own first. */
  codes(action: Action): readonly string[] {
    const own = this.chosen();
    const [usual, ...more] = ACTIONS[action].keys;
    return [own[action] ?? usual, ...more].filter((code, i) => i === 0 || !ALL.some((other) => other !== action && own[other] === code));
  }

  isDown(...actions: Action[]): boolean {
    return actions.some((action) => this.keyboard.isDown(...this.codes(action)));
  }

  /** Calls `act` once each time a key for it goes down. */
  onPress(action: Action, act: () => void): void {
    this.actions.set(action, [...(this.actions.get(action) ?? []), act]);
  }

  /**
   * Gives an action another key. Whatever had that key as its first one gets the old one, so that nothing is left
   * without, and is returned.
   */
  bind(action: Action, code: string): Action | null {
    if (!canBind(code)) return null;
    const own = this.chosen();
    const old = this.codes(action)[0]!;
    if (old === code) return null;
    const other = ALL.find((one) => one !== action && this.codes(one)[0] === code) ?? null;
    if (other) own[other] = old;
    own[action] = code;
    for (const one of ALL) if (own[one] === ACTIONS[one].keys[0]) delete own[one];
    return other;
  }

  /** Back to the usual keys. */
  reset(): void {
    const own = this.chosen();
    for (const action of ALL) delete own[action];
  }

  /** What to call an action's key. */
  label(action: Action): string {
    return this.nameOf(this.codes(action)[0]!);
  }

  nameOf(code: string): string {
    const letter = this.printed?.get(code);
    if (/^Key[A-Z]$/.test(code)) return (letter ?? code.slice(3)).toUpperCase();
    return WORDS[code] ?? letter?.toUpperCase() ?? code.replace(/^(Key|Digit|Numpad)/, '');
  }

  /** Asks the browser what is printed on the keys. Few can tell. */
  async read(): Promise<void> {
    const { keyboard } = navigator as { keyboard?: { getLayoutMap?(): Promise<{ get(code: string): string | undefined }> } };
    try {
      this.printed = (await keyboard?.getLayoutMap?.()) ?? null;
    } catch {
      // Not allowed inside another page. The names of the usual layout are a good guess.
    }
  }
}
