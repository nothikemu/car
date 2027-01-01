import { FILMS, type Film } from '../render/film';
import type { PhotoCamera } from '../render/photo-camera';
import { byId } from './dom';

interface Actions {
  film(film: Film): void;
  hour(hour: number): void;
  take(): void;
  close(): void;
}

/** Where a page is not allowed to save files by itself, the one around it may do so, and asks the player first. */
interface Store {
  save(file: { filename: string; data: Blob }): Promise<unknown>;
}

const input = (name: string) => byId<HTMLInputElement>(`photo-${name}`);

/** Each slider: how it reads the camera, how it sets it, and what it says. Some run in powers, as a photographer's rings do. */
const SLIDES: Record<'lens' | 'aperture' | 'focus' | 'shutter' | 'light' | 'tilt', { get(camera: PhotoCamera): number; set(camera: PhotoCamera, value: number): void; say(camera: PhotoCamera): string }> = {
  lens: { get: (c) => Math.log(c.settings.lens), set: (c, v) => c.set({ lens: Math.exp(v) }), say: (c) => `${Math.round(c.settings.lens)} mm` },
  aperture: { get: (c) => Math.log2(c.settings.aperture), set: (c, v) => c.set({ aperture: 2 ** v }), say: (c) => `f/${c.settings.aperture.toFixed(1)}` },
  focus: { get: (c) => Math.log(c.focus), set: (c, v) => c.focusOn(Math.exp(v)), say: (c) => (c.focus < 1000 ? `${(c.focus * 3.281).toFixed(c.focus < 10 ? 1 : 0)} ft` : 'Far away') },
  shutter: { get: (c) => Math.log(c.settings.shutter), set: (c, v) => c.set({ shutter: Math.exp(v) }), say: (c) => `1/${Math.round(1 / c.settings.shutter)} s` },
  light: { get: (c) => c.settings.light, set: (c, v) => c.set({ light: v }), say: (c) => `${c.settings.light > 0 ? '+' : ''}${c.settings.light.toFixed(1)}` },
  tilt: { get: (c) => c.settings.tilt, set: (c, v) => c.set({ tilt: v }), say: (c) => `${c.settings.tilt.toFixed(0)}°` },
};

const BY_HAND = 'If nothing happens when you save it, press the picture for a while, or click it with the right button, and save it from there.';

export const clock = (hour: number): string => {
  const minutes = Math.round(hour * 60);
  return `${((Math.floor(minutes / 60) + 11) % 12) + 1}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'pm' : 'am'}`;
};

/** Brown, like the signs that point to a view: everything a photographer can set, and the picture once it is taken. */
export class PhotoScreen {
  private readonly sign = byId('photo');
  private readonly print = byId('print');
  private readonly picture = byId<HTMLImageElement>('print-picture');
  private readonly button = byId<HTMLButtonElement>('photo-take');
  private readonly note = byId('print-note');
  private url = '';
  private blob: Blob | null = null;
  private store: Store | null = null;
  private on = false;

  constructor(
    private readonly camera: PhotoCamera,
    actions: Actions,
  ) {
    for (const [name, { set }] of Object.entries(SLIDES)) {
      input(name).addEventListener('input', (event) => {
        set(camera, Number((event.target as HTMLInputElement).value));
        this.show();
      });
    }
    input('hour').addEventListener('input', () => {
      actions.hour(Number(input('hour').value));
      this.say('hour', clock(Number(input('hour').value)));
    });
    byId('photo-film').append(
      ...Object.entries(FILMS).map(([id, { name }]) => {
        const label = document.createElement('label');
        const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'film', value: id });
        label.append(radio, Object.assign(document.createElement('span'), { textContent: name }));
        radio.addEventListener('change', () => actions.film(id as Film));
        return label;
      }),
    );
    this.button.addEventListener('click', actions.take);
    byId('photo-close').addEventListener('click', actions.close);
    byId('print-close').addEventListener('click', actions.close);
    byId('print-again').addEventListener('click', () => this.putAway());
    const around = (window as { claude?: { use?(what: string): Promise<unknown> } }).claude;
    around?.use?.('downloads').then(
      (store) => (this.store = store as Store | null),
      () => {},
    );
    byId('print-save').addEventListener('click', (event) => {
      const { store, blob } = this;
      if (!store || !blob) return;
      event.preventDefault();
      store.save({ filename: 'vesper.png', data: blob }).then(
        () => (this.note.textContent = 'Saved.'),
        ({ code }: { code?: string }) => (this.note.textContent = code === 'declined' ? 'Not saved.' : BY_HAND),
      );
    });
  }

  get visible(): boolean {
    return this.on;
  }

  /** Whether the finished picture is up. */
  get printed(): boolean {
    return !this.print.hidden;
  }

  open(hour: number): void {
    this.on = true;
    this.sign.hidden = false;
    this.print.hidden = true;
    input('hour').value = String(hour);
    this.say('hour', clock(hour));
    document.querySelector<HTMLInputElement>('input[name="film"][value="natural"]')!.checked = true;
    this.show();
    this.progress(null);
    this.button.focus({ preventScroll: true });
  }

  hide(): void {
    this.on = false;
    this.sign.hidden = this.print.hidden = true;
    this.forget();
  }

  /** Puts the sign out of the picture, or brings it back. */
  toggle(): void {
    if (this.on && !this.printed) this.sign.hidden = !this.sign.hidden;
  }

  /** Brings the sliders in line with the camera. */
  show(): void {
    for (const [name, { get, say }] of Object.entries(SLIDES)) {
      if (document.activeElement !== input(name)) input(name).value = String(get(this.camera));
      this.say(name, say(this.camera));
    }
  }

  /** How far the picture is, 0 to 1, while it is being taken, or null. */
  progress(share: number | null): void {
    this.button.disabled = share !== null;
    this.button.textContent = share === null ? 'Take the picture' : `Taking it ${Math.round(share * 100)}%`;
  }

  /** Shows the finished picture. */
  finish(picture: Blob): void {
    this.forget();
    this.note.textContent = this.store ? '' : BY_HAND;
    this.blob = picture;
    this.url = URL.createObjectURL(picture);
    this.picture.src = this.url;
    byId<HTMLAnchorElement>('print-save').href = this.url;
    this.sign.hidden = true;
    this.print.hidden = false;
    this.progress(null);
    byId('print-save').focus({ preventScroll: true });
  }

  private putAway(): void {
    this.print.hidden = true;
    this.sign.hidden = false;
    this.forget();
  }

  private forget(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
    this.blob = null;
    this.picture.removeAttribute('src');
  }

  private say(name: string, words: string): void {
    this.sign.querySelector(`output[for="photo-${name}"]`)!.textContent = words;
  }
}
