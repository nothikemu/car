import type { Detail } from '../render/picture-scale';
import type { Level } from '../race/race';
import type { ShiftMode } from '../sim/gearbox';
import type { Bindings } from '../input/bindings';
import type { WheelSetup } from '../input/steering-wheel';
import { HOURS, partOf, type DayPart } from '../world/sun';
import type { Sky } from '../world/weather';
import type { ControlsPage } from './controls-page';
import { byId } from './dom';

/** Everything the player can choose. The menu, the keys and the game all look at the same one. */
export interface Settings {
  /** Hour of the day, and whether it moves on. */
  hour: number;
  passing: boolean;
  /** The weather, and whether it changes by itself. */
  sky: Sky;
  changing: boolean;
  inside: boolean;
  gearbox: ShiftMode;
  /** How much the car looks after itself. */
  help: 'full' | 'some' | 'none';
  /** How fast the others in a race are, and whether the road shows the way. */
  level: Level;
  line: boolean;
  /** Whether the names of the others hang above their cars. */
  names: boolean;
  /** Whether other cars are on the roads. */
  traffic: boolean;
  detail: Detail | 'auto';
  /** Meters up and back from where the seat stands, and degrees wider than usual. */
  seat: { height: number; reach: number; fov: number };
  readout: boolean;
  /** Whether the world smears as it rushes past. */
  blur: boolean;
  /** The player's own keys, their steering wheel, and how much a gamepad shakes, 0 to 1. */
  keys: Bindings;
  wheel: WheelSetup | null;
  rumble: number;
  /** The station the radio is tuned to, or 'off'. */
  radio: string;
  /** Loudness of everything, of the player's own engine, of the radio, and of all the rest, 0 to 1. */
  volume: { all: number; engine: number; music: number; around: number };
}

export const defaultSettings = (): Settings => ({ hour: HOURS.afternoon, passing: false, sky: 'fair', changing: false, inside: true, gearbox: 'automatic', help: 'full', level: 'medium', line: true, names: true, traffic: true, detail: 'auto', seat: { height: 0, reach: 0, fov: 0 }, readout: false, blur: true, keys: {}, wheel: null, rumble: 0.8, radio: 'vesper', volume: { all: 0.8, engine: 0.9, music: 0.7, around: 0.9 } });

interface MenuActions {
  /** A setting has changed. */
  change(): void;
  close(): void;
  backToRoad(): void;
  map(): void;
  garage(): void;
  photo(): void;
  replay(): void;
  benchmark(): void;
  giveUp(): void;
}

/** The sign with all the choices that nobody needs while driving. Changes show behind it at once. */
export class Menu {
  private readonly sign = byId('menu');
  private readonly seat = { height: byId<HTMLInputElement>('seat-height'), reach: byId<HTMLInputElement>('seat-reach'), fov: byId<HTMLInputElement>('seat-fov') };
  private readonly volume = { all: byId<HTMLInputElement>('volume-all'), engine: byId<HTMLInputElement>('volume-engine'), music: byId<HTMLInputElement>('volume-music'), around: byId<HTMLInputElement>('volume-around') };
  private readonly readout = byId<HTMLInputElement>('show-readout');
  private readonly blur = byId<HTMLInputElement>('motion-blur');
  private readonly line = byId<HTMLInputElement>('show-line');
  private readonly names = byId<HTMLInputElement>('show-names');
  private readonly traffic = byId<HTMLInputElement>('with-traffic');
  private readonly passing = byId<HTMLInputElement>('time-passes');
  private readonly changing = byId<HTMLInputElement>('weather-changes');
  private readonly rumble = byId<HTMLInputElement>('rumble');
  /** Where keys are changed. */
  controls: ControlsPage | null = null;

  constructor(
    private readonly settings: Settings,
    { change, close, backToRoad, map, garage, photo, replay, benchmark, giveUp }: MenuActions,
  ) {
    this.sign.addEventListener('input', () => {
      this.controls?.leave();
      this.read();
      this.show();
      change();
    });
    byId('menu-close').addEventListener('click', close);
    byId('menu-road').addEventListener('click', backToRoad);
    byId('menu-map').addEventListener('click', map);
    byId('menu-garage').addEventListener('click', garage);
    byId('menu-photo').addEventListener('click', photo);
    byId('menu-replay').addEventListener('click', replay);
    byId('menu-measure').addEventListener('click', benchmark);
    byId('menu-give-up').addEventListener('click', giveUp);
  }

  get visible(): boolean {
    return !this.sign.hidden;
  }

  /** During a race the menu offers the way out of it instead of the map and the benchmark. */
  open(racing: boolean): void {
    this.show();
    byId('menu-map').hidden = byId('menu-garage').hidden = racing;
    byId<HTMLButtonElement>('menu-measure').disabled = racing;
    byId('menu-give-up').hidden = !racing;
    this.sign.hidden = false;
    byId('menu-close').focus({ preventScroll: true });
  }

  hide(): void {
    this.controls?.leave();
    this.sign.hidden = true;
  }

  /** Brings the switches in line with the settings, which keys can change too. */
  show(): void {
    const { settings } = this;
    const tab = this.picked('menu-tab');
    for (const page of this.sign.querySelectorAll<HTMLElement>('.page')) page.hidden = page.id !== `menu-${tab}`;
    this.controls?.show();
    this.rumble.value = String(settings.rumble);
    this.pick('time', partOf(settings.hour));
    this.pick('sky', settings.sky);
    this.passing.checked = settings.passing;
    this.changing.checked = settings.changing;
    this.pick('view', settings.inside ? 'inside' : 'outside');
    this.pick('gearbox', settings.gearbox);
    this.pick('help', settings.help);
    this.pick('detail', settings.detail);
    this.pick('level', settings.level);
    this.pick('radio', settings.radio);
    this.line.checked = settings.line;
    this.names.checked = settings.names;
    this.traffic.checked = settings.traffic;
    for (const name of ['height', 'reach', 'fov'] as const) this.seat[name].value = String(settings.seat[name]);
    for (const name of ['all', 'engine', 'music', 'around'] as const) this.volume[name].value = String(settings.volume[name]);
    this.readout.checked = settings.readout;
    this.blur.checked = settings.blur;
    for (const name of ['gearbox', 'help', 'detail', 'radio'] as const) {
      for (const text of this.sign.querySelectorAll<HTMLElement>(`[data-${name}]`)) text.hidden = text.dataset[name] !== settings[name];
    }
  }

  private read(): void {
    const { settings } = this;
    const part = this.picked('time') as DayPart;
    if (part !== partOf(settings.hour)) settings.hour = HOURS[part];
    settings.sky = this.picked('sky') as Sky;
    settings.passing = this.passing.checked;
    settings.changing = this.changing.checked;
    settings.inside = this.picked('view') === 'inside';
    settings.gearbox = this.picked('gearbox') as ShiftMode;
    settings.help = this.picked('help') as Settings['help'];
    settings.detail = this.picked('detail') as Settings['detail'];
    settings.level = this.picked('level') as Level;
    settings.radio = this.picked('radio');
    settings.line = this.line.checked;
    settings.names = this.names.checked;
    settings.traffic = this.traffic.checked;
    for (const name of ['height', 'reach', 'fov'] as const) settings.seat[name] = Number(this.seat[name].value);
    for (const name of ['all', 'engine', 'music', 'around'] as const) settings.volume[name] = Number(this.volume[name].value);
    settings.readout = this.readout.checked;
    settings.blur = this.blur.checked;
    settings.rumble = Number(this.rumble.value);
  }

  private pick(name: string, value: string): void {
    this.sign.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!.checked = true;
  }

  private picked(name: string): string {
    return this.sign.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)!.value;
  }
}
