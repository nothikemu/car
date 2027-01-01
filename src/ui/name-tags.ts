import { byId } from './dom';

/** Somebody with a name, and where it goes in the picture: 0 to 1 from the left and from the top, and meters away. */
export interface Named {
  name: string;
  place: number;
  spot: { x: number; y: number; away: number } | null;
}

/** Names show up to this distance, and fade over the last part of it, in meters. */
const SHOWN = 130;
const FADE = 40;

/** Small signs above the rivals: their place and their name. */
export class NameTags {
  private readonly root = byId('tags');
  private readonly tags: { tag: HTMLElement; place: HTMLElement; name: HTMLElement }[] = [];

  update(everyone: readonly Named[]): void {
    while (this.tags.length < everyone.length) {
      const [tag, place, name] = [document.createElement('p'), document.createElement('b'), document.createElement('span')];
      tag.append(place, name);
      this.root.append(tag);
      this.tags.push({ tag, place, name });
    }
    this.tags.forEach(({ tag, place, name }, i) => {
      const one = everyone[i];
      const spot = one?.spot;
      tag.hidden = !spot || spot.away > SHOWN;
      if (!one || !spot || tag.hidden) return;
      if (place.textContent !== String(one.place)) place.textContent = String(one.place);
      if (name.textContent !== one.name) name.textContent = one.name;
      tag.style.transform = `translate(${(spot.x * 100).toFixed(3)}vw, ${(spot.y * 100).toFixed(3)}vh) translate(-50%, -100%) scale(${Math.max(1 - spot.away / 260, 0.55).toFixed(3)})`;
      tag.style.opacity = String(Math.min((SHOWN - spot.away) / FADE, 1).toFixed(2));
    });
  }
}
