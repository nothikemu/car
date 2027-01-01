/** A song in public/music, composed by models/music/songs.py. */
export interface Song {
  id: string;
  name: string;
  /** In seconds. */
  long: number;
  /** Beats per minute. */
  bpm: number;
}

export interface Station {
  id: string;
  name: string;
  /** Where it is on the dial, in MHz. */
  dial: string;
  about: string;
  songs: readonly Song[];
}

export const STATIONS: readonly Station[] = [
  {
    id: 'vesper', name: 'Vesper FM', dial: '98.4', about: 'House, live from the festival stage.',
    songs: [{ id: 'salt-and-gold', name: 'Salt and Gold', long: 192.8, bpm: 122 }, { id: 'open-water', name: 'Open Water', long: 186.8, bpm: 126 }],
  },
  {
    id: 'undertow', name: 'Undertow', dial: '101.7', about: 'Drum and bass for fast roads.',
    songs: [{ id: 'cinder', name: 'Cinder', long: 180.5, bpm: 174 }, { id: 'black-sand', name: 'Black Sand', long: 180.5, bpm: 174 }],
  },
  {
    id: 'night', name: 'Night Shift', dial: '88.9', about: 'Synthesizers and empty highways.',
    songs: [{ id: 'mile-marker', name: 'Mile Marker', long: 188.5, bpm: 104 }, { id: 'last-ferry', name: 'Last Ferry', long: 178.4, bpm: 88 }],
  },
  {
    id: 'coast', name: 'Slow Coast', dial: '93.1', about: 'Slow beats for the long way home.',
    songs: [{ id: 'low-tide', name: 'Low Tide', long: 171.9, bpm: 80 }, { id: 'windmills', name: 'Windmills', long: 173.9, bpm: 96 }],
  },
];
/** What plays on the stage. */
export const STAGE = STATIONS[0]!;

export const stationOf = (id: string): Station | null => STATIONS.find((one) => one.id === id) ?? null;

/** The stations in the order of the dial's button, with silence between the last and the first. */
export function after(id: string, by: 1 | -1 = 1): string {
  const all = [...STATIONS.map((one) => one.id), 'off'];
  return all[(Math.max(all.indexOf(id), 0) + by + all.length) % all.length]!;
}

export interface OnAir {
  station: Station;
  song: Song;
  /** Seconds since the song began. */
  at: number;
  next: Song;
}

/** What a station plays after so many seconds. Stations go on whether anybody listens or not. */
export function onAir(station: Station, time: number): OnAir {
  const { songs } = station;
  const whole = songs.reduce((sum, { long }) => sum + long, 0);
  let at = ((time % whole) + whole) % whole;
  let i = 0;
  while (i < songs.length - 1 && at >= songs[i]!.long) at -= songs[i++]!.long;
  return { station, song: songs[i]!, at, next: songs[(i + 1) % songs.length]! };
}
