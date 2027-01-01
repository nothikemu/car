import { CATALOG, offerOf, type Offer } from '../garage/catalog';
import type { Garage, Owned } from '../garage/garage';
import { COLORS, FINISHES, RIMS, type Finish, type Look, type Rgb, type Rims } from '../garage/paint';
import { PARTS, SLOTS, type Slot } from '../garage/parts';
import { rate, windOf, type Rating } from '../garage/rating';
import { applies, DIALS, untuned } from '../garage/tuning';
import { byId } from './dom';

const TABS = ['cars', 'paint', 'parts', 'setup'] as const;
type Tab = (typeof TABS)[number];

const BARS: readonly (readonly [keyof Omit<Rating, 'force'>, string])[] = [['speed', 'Top speed'], ['launch', 'Acceleration'], ['cornering', 'Cornering'], ['braking', 'Braking'], ['dirt', 'Off the road']];

interface Actions {
  /** Shows a car that stands there: one of the player's, or one from the shop. */
  show(offer: Offer, car: Owned | null): void;
  /** The paint changed. */
  painted(look: Look): void;
  /** Parts or set-up changed. */
  changed(car: Owned): void;
  rev(): void;
  close(): void;
}

/** Brown like the signs that point to an attraction: the player's cars, paint, parts and set-up, beside the car itself. */
export class GarageScreen {
  private readonly screen = byId('garage');
  private readonly pages = Object.fromEntries(TABS.map((tab) => [tab, byId(`garage-${tab}`)])) as Record<Tab, HTMLElement>;
  private readonly money = byId('garage-credits');
  private readonly go = byId<HTMLButtonElement>('garage-go');
  private readonly note = byId('garage-note');
  private readonly sell = byId<HTMLButtonElement>('garage-sell');
  /** Whether the player has asked to sell this car, and only has to say so again. */
  private sure = false;
  private tab: Tab = 'cars';
  /** The car that stands there now. */
  private offer: Offer = CATALOG[0]!;
  private slot: Slot = 'engine';
  /** The part that the player is thinking about. */
  private part = 0;

  constructor(
    private readonly garage: Garage,
    private readonly credits: () => number,
    private readonly actions: Actions,
  ) {
    this.screen.addEventListener('change', (event) => {
      const input = event.target as HTMLInputElement;
      if (input.name === 'garage-tab') this.turnTo(input.value as Tab);
    });
    this.go.addEventListener('click', () => this.act());
    this.sell.addEventListener('click', () => {
      const { car } = this;
      if (!car) return;
      if (!this.sure) {
        this.sure = true;
        return this.show();
      }
      this.sure = false;
      if (garage.sell(car)) this.actions.show(this.offer, null);
      this.show();
    });
    this.sell.addEventListener('blur', () => {
      if (!this.sure) return;
      this.sure = false;
      this.show();
    });
    byId('garage-close').addEventListener('click', actions.close);
    byId('garage-rev').addEventListener('click', actions.rev);
    this.fillCars();
    this.fillPaint();
    this.fillParts();
    this.fillSetup();
  }

  get visible(): boolean {
    return !this.screen.hidden;
  }

  /** Share of the picture's width that the sign covers. */
  get covers(): number {
    const { right } = byId('garage-sign').getBoundingClientRect();
    const share = right / Math.max(window.innerWidth, 1);
    return share < 0.7 ? share : 0;
  }

  open(): void {
    this.offer = offerOf(this.garage.chosen.id);
    this.screen.hidden = false;
    this.turnTo('cars');
    this.pages.cars.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  hide(): void {
    this.screen.hidden = true;
  }

  private get car(): Owned | undefined {
    return this.garage.owned(this.offer.id);
  }

  private turnTo(tab: Tab): void {
    // Paint, parts and set-up are for cars one owns.
    if (tab !== 'cars' && !this.car) this.look(offerOf(this.garage.chosen.id));
    this.tab = tab;
    this.sure = false;
    for (const name of TABS) {
      this.pages[name].hidden = name !== tab;
      this.screen.querySelector<HTMLInputElement>(`input[name="garage-tab"][value="${name}"]`)!.checked = name === tab;
    }
    this.part = this.car?.fitted[this.slot] ?? 0;
    this.show();
  }

  private look(offer: Offer): void {
    if (offer === this.offer) return;
    this.offer = offer;
    this.sure = false;
    this.actions.show(offer, this.garage.owned(offer.id) ?? null);
    this.part = this.car?.fitted[this.slot] ?? 0;
    this.show();
  }

  /** The main button: buys, gets in, fits, or puts the set-up back. */
  private act(): void {
    const { garage, offer, car } = this;
    if (this.tab === 'cars') {
      if (car) garage.choose(offer.id);
      else if (!garage.buy(offer)) return;
      else this.actions.show(offer, garage.chosen);
      if (car) this.actions.close();
    } else if (this.tab === 'parts' && car) {
      if (!garage.fit(car, this.slot, this.part)) return;
      this.actions.changed(car);
    } else if (this.tab === 'setup' && car) {
      garage.tune(car, untuned());
      this.actions.changed(car);
    }
    this.show();
  }

  /** Brings everything on the sign in line with the garage. */
  private show(): void {
    const { garage, offer, car, tab } = this;
    this.money.textContent = `${this.credits().toLocaleString('en-US')} credits`;

    for (const row of this.pages.cars.querySelectorAll<HTMLButtonElement>('.stop')) {
      const one = offerOf(row.dataset.id!);
      row.setAttribute('aria-pressed', String(one === offer));
      row.querySelector('b')!.textContent = garage.chosen.id === one.id ? 'Driving it' : garage.owned(one.id) ? 'Yours' : one.price.toLocaleString('en-US');
    }
    byId('garage-name').textContent = `${offer.maker} ${offer.name}`;
    byId('garage-about').textContent = offer.about;
    byId('garage-engine').textContent = `${offer.kind}. ${offer.engine}.`;

    if (car) {
      for (const swatch of this.pages.paint.querySelectorAll<HTMLButtonElement>('.swatch')) {
        const { part, color } = swatch.dataset as { part: 'color' | 'stripe' | 'accent'; color: string };
        swatch.setAttribute('aria-pressed', String(car.look[part] === Number(color)));
      }
      for (const key of ['finish', 'rims'] as const) {
        const input = this.pages.paint.querySelector<HTMLInputElement>(`input[name="garage-${key}"][value="${car.look[key]}"]`);
        if (input) input.checked = true;
      }
      this.showParts(car);
      for (const input of this.pages.setup.querySelectorAll<HTMLInputElement>('input')) {
        const key = input.dataset.key as keyof Owned['tuning'];
        input.value = String(car.tuning[key]);
        input.closest<HTMLElement>('.dial')!.hidden = !applies(key, offer.spec);
      }
    }

    const { go, note } = this;
    const cost = tab === 'cars' ? (car ? 0 : offer.price) : tab === 'parts' && car ? garage.costOf(car, this.slot, this.part) : 0;
    const missing = cost - this.credits();
    go.hidden = tab === 'paint';
    go.disabled = missing > 0 || (tab === 'parts' && car?.fitted[this.slot] === this.part);
    go.textContent = {
      cars: car ? (garage.chosen.id === offer.id ? 'Drive on' : 'Drive this one') : `Buy for ${cost.toLocaleString('en-US')}`,
      paint: '',
      parts: car?.fitted[this.slot] === this.part ? 'Fitted' : cost > 0 ? `Buy and fit for ${cost.toLocaleString('en-US')}` : 'Fit',
      setup: 'Back to factory set-up',
    }[tab];
    this.sell.hidden = tab !== 'cars' || !car || garage.stable.cars.length < 2;
    if (car) this.sell.textContent = this.sure ? `Yes, sell the ${offer.name}` : `Sell for ${garage.worth(car).toLocaleString('en-US')}`;
    this.sell.classList.toggle('danger', this.sure);
    note.hidden = missing <= 0;
    note.textContent = `${missing.toLocaleString('en-US')} credits short. Races, drift zones and speed traps pay.`;
    this.showRating();
  }

  private showParts(car: Owned): void {
    const page = this.pages.parts;
    for (const row of page.querySelectorAll<HTMLButtonElement>('.place')) {
      const slot = row.dataset.slot as Slot;
      row.setAttribute('aria-pressed', String(slot === this.slot));
      row.querySelector('b')!.textContent = PARTS[slot].parts[car.fitted[slot]]!.name;
    }
    const shelf = byId('garage-shelf');
    if (shelf.dataset.slot !== this.slot) {
      shelf.dataset.slot = this.slot;
      shelf.replaceChildren(
        ...PARTS[this.slot].parts.map(({ name, about }, i) => {
          const row = button('part', '');
          row.dataset.part = String(i);
          row.append(text('span', name), text('b', ''), text('small', about));
          row.addEventListener('click', () => {
            this.part = i;
            this.show();
          });
          return row;
        }),
      );
      // On a low screen the shelf may lie below the edge.
      requestAnimationFrame(() => shelf.scrollIntoView({ block: 'nearest' }));
    }
    for (const row of shelf.querySelectorAll<HTMLButtonElement>('.part')) {
      const i = Number(row.dataset.part);
      const cost = this.garage.costOf(car, this.slot, i);
      row.setAttribute('aria-pressed', String(i === this.part));
      row.querySelector('b')!.textContent = car.fitted[this.slot] === i ? 'Fitted' : cost > 0 ? cost.toLocaleString('en-US') : i === 0 ? '' : 'Yours';
    }
  }

  /** What the car is good for, and what the part under consideration would change. */
  private showRating(): void {
    const { garage, offer, car, tab } = this;
    const now = rate(car ? garage.specOf(car) : offer.spec);
    const then = tab === 'parts' && car ? rate(garage.specOf({ ...car, fitted: { ...car.fitted, [this.slot]: this.part } })) : now;
    byId('garage-force').textContent = then.force.toFixed(1);
    byId('garage-wind').textContent = windOf(then.force);
    const change = then.force - now.force;
    const more = byId('garage-change');
    more.textContent = Math.abs(change) < 0.05 ? '' : `${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(1)}`;
    for (const [key] of BARS) {
      const bar = byId(`garage-bar-${key}`);
      bar.style.setProperty('--now', String(now[key] / 10));
      bar.style.setProperty('--then', String(then[key] / 10));
      bar.setAttribute('aria-valuenow', then[key].toFixed(1));
    }
  }

  private fillCars(): void {
    byId('garage-list').replaceChildren(
      ...CATALOG.map((offer) => {
        const row = button('stop', '');
        row.dataset.id = offer.id;
        row.append(text('span', `${offer.maker} ${offer.name}`), text('b', ''));
        row.addEventListener('click', () => this.look(offer));
        row.addEventListener('dblclick', () => this.car && this.act());
        return row;
      }),
    );
    byId('garage-bars').replaceChildren(
      ...BARS.flatMap(([key, name]) => {
        const bar = Object.assign(document.createElement('i'), { id: `garage-bar-${key}` });
        bar.setAttribute('role', 'meter');
        bar.setAttribute('aria-label', name);
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '10');
        return [text('span', name), bar];
      }),
    );
  }

  private fillPaint(): void {
    const paint = (look: Partial<Look>) => {
      const { car } = this;
      if (!car) return;
      this.garage.paint(car, look);
      this.actions.painted(car.look);
      this.show();
    };
    const swatches = (part: 'color' | 'stripe' | 'accent', none: boolean) => {
      const box = byId(`garage-${part}`);
      const one = (name: string, color: number, light: Rgb | null) => {
        const swatch = button(`swatch${light ? '' : ' none'}`, '');
        swatch.title = name;
        swatch.setAttribute('aria-label', name);
        Object.assign(swatch.dataset, { part, color: String(color) });
        if (light) swatch.style.setProperty('--color', onScreen(light));
        swatch.addEventListener('click', () => paint({ [part]: color }));
        return swatch;
      };
      box.replaceChildren(...(none ? [one('None', -1, null)] : []), ...COLORS.map(({ name, light }, i) => one(name, i, light)));
    };
    swatches('color', false);
    swatches('stripe', true);
    swatches('accent', false);
    const pick = (key: 'finish' | 'rims', names: [string, string][]) => {
      const box = byId(`garage-${key}`);
      box.replaceChildren(
        ...names.map(([value, name]) => {
          const label = document.createElement('label');
          const input = Object.assign(document.createElement('input'), { type: 'radio', name: `garage-${key}`, value });
          input.addEventListener('change', () => paint({ [key]: value as Finish & Rims }));
          label.append(input, text('span', name));
          return label;
        }),
      );
    };
    pick('finish', Object.entries(FINISHES).map(([key, { name }]) => [key, name]));
    pick('rims', Object.entries(RIMS).map(([key, { name }]) => [key, name]));
  }

  private fillParts(): void {
    byId('garage-places').replaceChildren(
      ...SLOTS.map((slot) => {
        const row = button('place', '');
        row.dataset.slot = slot;
        row.append(text('span', PARTS[slot].name), text('b', ''));
        row.addEventListener('click', () => {
          this.slot = slot;
          this.part = this.car?.fitted[slot] ?? 0;
          this.show();
        });
        return row;
      }),
    );
  }

  private fillSetup(): void {
    this.pages.setup.replaceChildren(
      ...DIALS.map(({ key, name, low, high, about }) => {
        const dial = Object.assign(document.createElement('div'), { className: 'dial', title: about });
        const input = Object.assign(document.createElement('input'), { type: 'range', min: '-1', max: '1', step: '0.1', id: `garage-dial-${key}` });
        input.dataset.key = key;
        input.addEventListener('input', () => {
          const { car } = this;
          if (!car) return;
          this.garage.tune(car, { [key]: Number(input.value) });
          this.actions.changed(car);
          this.showRating();
        });
        const label = Object.assign(document.createElement('label'), { htmlFor: input.id, textContent: name });
        dial.append(label, input, text('small', low), text('small', high));
        return dial;
      }),
    );
  }
}

const text = (tag: 'span' | 'b' | 'small', words: string) => Object.assign(document.createElement(tag), { textContent: words });
const button = (className: string, words: string) => Object.assign(document.createElement('button'), { className, textContent: words });

/** A share of light as a color for the page, a little brighter than life so that dark ones can be told apart. */
function onScreen(light: Rgb): string {
  return `rgb(${light.map((v) => Math.round(255 * Math.min(1.13 * v ** (1 / 2.4), 1))).join(' ')})`;
}
