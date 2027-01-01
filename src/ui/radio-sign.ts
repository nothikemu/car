import { stationOf, type OnAir } from '../audio/radio';
import { byId } from './dom';

/** Seconds that the sign stays up. */
const STAYS = 5;
/** The ends of the dial, in MHz. */
const [FROM, TO] = [87, 109];

/** A blue sign with the dial of a radio. It comes up when a new song begins or the player turns to another station. */
export class RadioSign {
  private readonly sign = byId('radio');
  private readonly song = byId('radio-song');
  private readonly station = byId('radio-station');
  private shown = '';
  private left = 0;

  /** `tuned` is the station in the settings, and `now` what it plays, once the sound is on. */
  update(seconds: number, tuned: string, now: OnAir | null, hidden: boolean): void {
    const station = stationOf(tuned);
    const playing = station && now?.station.id === station.id ? now.song.name : '';
    const what = `${tuned} ${playing}`;
    if (what !== this.shown && (playing || !station)) {
      // Silence at the start is nothing to talk about.
      if (this.shown !== '' || station) this.left = STAYS;
      this.shown = what;
      this.song.textContent = playing || 'Radio off';
      this.station.textContent = station ? `${station.name} ${station.dial}` : '';
      if (station) this.sign.style.setProperty('--at', String((Number(station.dial) - FROM) / (TO - FROM)));
      this.sign.classList.toggle('off', !station);
    }
    this.left -= seconds;
    this.sign.hidden = hidden || this.left <= 0;
  }
}
