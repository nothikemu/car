import type { Challenges, Outcome } from '../race/challenges';
import { starsFor } from '../race/career';
import type { Skills } from '../race/skills';
import { byId } from './dom';

/** Seconds that a result stays up. */
const STAYS = 4.5;

/** Points while they are made, and what came of a drift zone or a speed trap. */
export class ScoreHud {
  private readonly panel = byId('score');
  private readonly label = byId('score-label');
  private readonly points = byId('score-points');
  private readonly times = byId('score-times');
  private readonly outcome = byId('outcome');
  private left = 0;

  tell({ name, text, stars, best }: Outcome): void {
    byId('outcome-name').textContent = name;
    byId('outcome-text').textContent = best ? `${text}, your best` : text;
    showStars(byId('outcome-stars'), stars);
    this.outcome.hidden = false;
    this.left = STAYS;
  }

  update(dt: number, { chain, worth }: Skills, zone: Challenges['zone'], quiet: boolean): void {
    this.left = Math.max(this.left - dt, 0);
    if (this.left === 0 || quiet) this.outcome.hidden = true;

    const shows = !quiet && (zone !== null || (chain.state !== 'none' && chain.points >= 60));
    this.panel.hidden = !shows;
    if (!shows) return;
    this.panel.dataset.state = chain.state;
    if (zone) {
      set(this.label, zone.spec.name);
      set(this.points, Math.round(zone.points).toLocaleString('en-US'));
      this.times.hidden = false;
      showStars(this.times, starsFor(zone.points, zone.spec.marks));
      return;
    }
    set(this.label, chain.state === 'lost' ? 'Lost it' : chain.state === 'booked' ? 'Credits' : chain.label);
    set(this.points, (chain.state === 'booked' ? worth : Math.round(chain.points)).toLocaleString('en-US'));
    this.times.hidden = chain.times < 2 || chain.state !== 'on';
    set(this.times, `× ${chain.times}`);
  }
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Three stars, as many of them full as were earned. */
export function showStars(element: HTMLElement, stars: number): void {
  const text = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  if (element.textContent === text) return;
  element.textContent = text;
  element.setAttribute('aria-label', `${stars} of 3 stars`);
}
