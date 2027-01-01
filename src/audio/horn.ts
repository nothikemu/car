/** A car's horn: two notes a third apart, as plain and as loud as the law wants it. */
export class Horn {
  private readonly level: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly notes: OscillatorNode[];

  constructor(
    private readonly context: BaseAudioContext,
    out: AudioNode,
  ) {
    this.level = context.createGain();
    this.level.gain.value = 0;
    // The trumpet lets little through below its own pitch, and rings a little above two kilohertz.
    const bell = context.createBiquadFilter();
    Object.assign(bell, { type: 'peaking' });
    bell.frequency.value = 2300;
    bell.gain.value = 9;
    bell.Q.value = 1.1;
    const thin = context.createBiquadFilter();
    thin.type = 'highpass';
    thin.frequency.value = 350;
    this.tone = context.createBiquadFilter();
    this.tone.type = 'lowpass';
    bell.connect(thin).connect(this.tone).connect(this.level).connect(out);
    this.notes = [0, 1].map(() => {
      const note = context.createOscillator();
      note.type = 'sawtooth';
      note.connect(bell);
      note.start();
      return note;
    });
  }

  /** `mass` is the car's, in kg: small cars beep, trucks blare. */
  press(on: boolean, mass: number, inside: boolean): void {
    const now = this.context.currentTime;
    const low = 405 * (1450 / mass) ** 0.55;
    this.notes.forEach((note, i) => note.frequency.setTargetAtTime(low * (i ? 1.256 : 1), now, 0.004));
    this.tone.frequency.setTargetAtTime(inside ? 1600 : 7500, now, 0.01);
    this.level.gain.setTargetAtTime(on ? (inside ? 0.05 : 0.075) : 0, now, on ? 0.008 : 0.025);
  }
}
