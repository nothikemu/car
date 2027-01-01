import { byId } from './dom';

export const CAMERAS = { tv: 'TV', behind: 'Behind', inside: 'Inside', around: 'Around' } as const;
export type ReplayCamera = keyof typeof CAMERAS;

interface Actions {
  /** Jumps to a time of the film, in seconds. */
  seek(time: number): void;
  camera(camera: ReplayCamera): void;
  photo(): void;
  close(): void;
}

const minutes = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** What plays the film: a narrow sign along the bottom, out of the way of the picture. */
export class ReplayBar {
  private readonly bar = byId('replay');
  private readonly button = byId<HTMLButtonElement>('replay-play');
  private readonly slide = byId<HTMLInputElement>('replay-time');
  private readonly clock = byId('replay-clock');
  playing = true;
  /** 1 is as fast as it happened. */
  speed = 1;
  camera: ReplayCamera = 'tv';

  constructor(actions: Actions) {
    this.button.addEventListener('click', () => this.play(!this.playing));
    this.slide.addEventListener('input', () => actions.seek(Number(this.slide.value)));
    byId('replay-photo').addEventListener('click', actions.photo);
    byId('replay-close').addEventListener('click', actions.close);
    this.bar.addEventListener('change', (event) => {
      const { name, value } = event.target as HTMLInputElement;
      if (name === 'replay-speed') this.speed = Number(value);
      if (name === 'replay-camera') actions.camera((this.camera = value as ReplayCamera));
    });
    byId('replay-cameras').append(
      ...Object.entries(CAMERAS).map(([id, name]) => {
        const label = document.createElement('label');
        label.append(Object.assign(document.createElement('input'), { type: 'radio', name: 'replay-camera', value: id }), Object.assign(document.createElement('span'), { textContent: name }));
        return label;
      }),
    );
  }

  get visible(): boolean {
    return !this.bar.hidden;
  }

  open(length: number): void {
    this.slide.max = String(length);
    [this.speed, this.camera] = [1, 'tv'];
    for (const [name, value] of [['replay-speed', '1'], ['replay-camera', 'tv']]) this.bar.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!.checked = true;
    this.play(true);
    this.bar.hidden = false;
    this.button.focus({ preventScroll: true });
  }

  /** Makes room, for a photo. */
  cover(yes: boolean): void {
    this.bar.classList.toggle('covered', yes);
  }

  hide(): void {
    this.bar.hidden = true;
  }

  play(yes: boolean): void {
    this.playing = yes;
    this.button.textContent = yes ? 'Pause' : 'Play';
  }

  /** Call each frame. */
  show(time: number, length: number): void {
    if (document.activeElement !== this.slide || this.playing) this.slide.value = String(time);
    const words = `${minutes(time)} of ${minutes(length)}`;
    if (this.clock.textContent !== words) this.clock.textContent = words;
  }
}
