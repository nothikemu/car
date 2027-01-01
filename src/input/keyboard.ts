/** Keys that would scroll the page if the browser handled them too. */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

/** Tracks held keys by physical position (`KeyboardEvent.code`), so WASD works on any keyboard layout. */
export class Keyboard {
  private readonly held = new Set<string>();
  private readonly presses = new Map<string, () => void>();
  private readonly listening = new AbortController();
  /** Hears of every key that goes down. */
  onAny: ((code: string) => void) | null = null;
  private asked: ((code: string) => void) | null = null;

  constructor(target: EventTarget) {
    const { signal } = this.listening;
    target.addEventListener('keydown', (e) => this.down(e as KeyboardEvent), { signal });
    target.addEventListener('keyup', (e) => this.held.delete((e as KeyboardEvent).code), { signal });
    // The browser stops reporting key releases once the page loses focus, so assume every key was let go.
    target.addEventListener('blur', () => this.releaseAll(), { signal });
    target.addEventListener('visibilitychange', () => this.releaseAll(), { signal });
  }

  isDown(...codes: string[]): boolean {
    return codes.some((code) => this.held.has(code));
  }

  /** Calls `action` once each time the key goes down. */
  onPress(code: string, action: () => void): void {
    this.presses.set(code, action);
  }

  /** Gives the next key to `answer`, and to nobody else. Null takes the question back. */
  ask(answer: ((code: string) => void) | null): void {
    this.asked = answer;
  }

  releaseAll(): void {
    this.held.clear();
  }

  dispose(): void {
    this.listening.abort();
    this.releaseAll();
  }

  private down(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { asked } = this;
    if (asked) {
      event.preventDefault();
      this.asked = null;
      asked(event.code);
      return;
    }
    // A focused button needs its Space key, and sliders and switches need the arrows as well.
    const onControl = (event.target as Partial<Element> | null)?.closest?.('button, input') != null;
    if (SCROLL_KEYS.has(event.code) && !onControl) event.preventDefault();
    if (event.repeat || this.held.has(event.code)) return;
    this.held.add(event.code);
    this.presses.get(event.code)?.();
    this.onAny?.(event.code);
  }
}
