"""Instruments, drums, effects and mastering for songs.py. Every sound is computed, none is sampled.

Sounds are arrays of 32 or 64 bit floats at RATE. One dimension is mono, and (n, 2) is stereo.
Needs numpy, scipy and numba.
"""

import numpy as np
from numba import njit
from scipy import signal

RATE = 44100
TAU = 2 * np.pi

# ---------------------------------------------------------------- notes

STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def midi(name):
    """'F#4' or 'Bb3' as a number. A4 is 69."""
    i, semitone = 1, STEPS[name[0]]
    while name[i] in "#b":
        semitone += 1 if name[i] == "#" else -1
        i += 1
    return 12 * (int(name[i:]) + 1) + semitone


def hz(note):
    return 440.0 * 2.0 ** ((np.asarray(note, float) - 69) / 12)


def line(words):
    """'E5/3 r/1 D5/3' as (step, length, note), with lengths in sixteenths. r is a rest."""
    at, out = 0.0, []
    for word in words.split():
        name, length = word.split("/")
        if name != "r":
            out.append((at, float(length), midi(name)))
        at += float(length)
    return out


def chord(names):
    return [midi(name) for name in names.split()]


# ---------------------------------------------------------------- oscillators

SIZE = 4096
HARMONICS = np.array([1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1000])


def _tables(loud):
    """One cycle of a wave for every number of harmonics, so that none ever folds back."""
    x = np.arange(SIZE + 1) / SIZE * TAU
    rows = []
    for many in HARMONICS:
        k = np.arange(1, many + 1)
        rows.append((loud(k)[:, None] * np.sin(k[:, None] * x)).sum(0))
    return np.array(rows)


SAW = _tables(lambda k: 2 / np.pi / k)
SQUARE = _tables(lambda k: 4 / np.pi / k * (k % 2))
TRIANGLE = _tables(lambda k: 8 / np.pi**2 / k**2 * (k % 2) * np.where(k % 4 == 1, 1, -1))
SINE = _tables(lambda k: (k == 1) * 1.0)
# What vocal cords make: every harmonic weaker than in a saw.
CORDS = _tables(lambda k: k**-1.55)
WAVES = {"saw": SAW, "triangle": TRIANGLE}


@njit(cache=True, fastmath=True)
def _read(table, freq, phase):
    out = np.empty(len(freq))
    p = phase * SIZE
    for i in range(len(freq)):
        p += freq[i] * SIZE / RATE
        if p >= SIZE:
            p -= SIZE
        k = int(p)
        out[i] = table[k] + (table[k + 1] - table[k]) * (p - k)
    return out


def osc(tables, freq, phase=0.0):
    """A wave that follows `freq`, an array in Hz."""
    most = 19500 / max(freq.max(), 1)
    row = max(np.searchsorted(HARMONICS, most, "right") - 1, 0)
    return _read(tables[row], freq, phase % 1)


def steady(f, n):
    return np.full(n, float(f))


def seconds(n):
    return np.arange(n) / RATE


def count(length):
    return max(int(length * RATE), 1)


# ---------------------------------------------------------------- envelopes and filters


def adsr(gate, a, d, s, r):
    """Attack, decay, sustain and release as people set them on a synthesizer, in seconds. Dies out on its own."""
    n = count(gate + r * 6)
    t = seconds(n)
    e = np.clip(t / max(a, 1e-4), 0, 1) * (s + (1 - s) * np.exp(-np.maximum(t - a, 0) / max(d, 1e-4)))
    g = min(count(gate), n - 1)
    e[g:] = e[g - 1] * np.exp(-(t[g:] - t[g]) / max(r, 1e-4))
    e[-32:] *= np.linspace(1, 0, min(32, n))
    return e


@njit(cache=True, fastmath=True)
def _svf(x, cutoff, k, mode):
    """Andrew Simper's state variable filter, which stays calm however fast it is turned."""
    a = b = 0.0
    out = np.empty(len(x))
    for i in range(len(x)):
        g = np.tan(np.pi * min(max(cutoff[i], 10.0), 0.47 * RATE) / RATE)
        a1 = 1 / (1 + g * (g + k))
        a2 = g * a1
        v3 = x[i] - b
        v1 = a1 * a + a2 * v3
        v2 = b + a2 * a + g * a2 * v3
        a = 2 * v1 - a
        b = 2 * v2 - b
        out[i] = v2 if mode == 0 else (k * v1 if mode == 1 else x[i] - k * v1 - v2)
    return out


def _curve(cutoff, n):
    return np.full(n, float(cutoff)) if np.isscalar(cutoff) else np.asarray(cutoff, float)


def each(x, f):
    """Applies something for one channel to all channels."""
    return f(x) if x.ndim == 1 else np.stack([f(x[:, 0]), f(x[:, 1])], 1)


def low(x, cutoff, q=0.707):
    return each(x, lambda c: _svf(np.asarray(c, float), _curve(cutoff, len(c)), 1 / q, 0))


def band(x, cutoff, q=1.0):
    return each(x, lambda c: _svf(np.asarray(c, float), _curve(cutoff, len(c)), 1 / q, 1))


def high(x, cutoff, q=0.707):
    return each(x, lambda c: _svf(np.asarray(c, float), _curve(cutoff, len(c)), 1 / q, 2))


@njit(cache=True, fastmath=True)
def _ladder(x, cutoff, res, drive):
    s1 = s2 = s3 = s4 = 0.0
    out = np.empty(len(x))
    k = 4 * res
    for i in range(len(x)):
        g = np.tan(np.pi * min(max(cutoff[i], 10.0), 0.45 * RATE) / RATE)
        G = g / (1 + g)
        S = (G * G * G * s1 + G * G * s2 + G * s3 + s4) / (1 + g)
        u = np.tanh((x[i] * drive - k * S) / (1 + k * G**4))
        v = (u - s1) * G
        y = v + s1
        s1 = y + v
        v = (y - s2) * G
        y = v + s2
        s2 = y + v
        v = (y - s3) * G
        y = v + s3
        s3 = y + v
        v = (y - s4) * G
        y = v + s4
        s4 = y + v
        out[i] = y
    return out


def ladder(x, cutoff, res=0.2, drive=1.2):
    """Four poles and a little warmth, as in the old monophonic synthesizers."""
    return _ladder(np.asarray(x, float), _curve(cutoff, len(x)), res, drive) * (1 + res * 1.4) / drive**0.6


def shelf(x, f, db, top=True):
    """Lifts or lowers everything above or below a frequency."""
    a, w = 10 ** (db / 40), TAU * f / RATE
    c, s = np.cos(w), np.sin(w) / 2 * np.sqrt(2)
    t = 1 if top else -1
    r = 2 * np.sqrt(a) * s
    b = [a * ((a + 1) + t * (a - 1) * c + r), -2 * t * a * ((a - 1) + t * (a + 1) * c), a * ((a + 1) + t * (a - 1) * c - r)]
    d = [(a + 1) - t * (a - 1) * c + r, 2 * t * ((a - 1) - t * (a + 1) * c), (a + 1) - t * (a - 1) * c - r]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


def bell(x, f, db, q=1.0):
    """Lifts or lowers what is around a frequency."""
    a, w = 10 ** (db / 40), TAU * f / RATE
    c, s = np.cos(w), np.sin(w) / (2 * q)
    d0 = 1 + s / a
    return signal.lfilter(np.array([1 + s * a, -2 * c, 1 - s * a]) / d0, np.array([1, -2 * c / d0, (1 - s / a) / d0]), x, axis=0)


def warm(x, drive):
    """Soft clipping at four times the rate, so that what it adds does not fold back."""
    up = signal.resample_poly(x, 4, 1, axis=0)
    return signal.resample_poly(np.tanh(up * drive) / np.tanh(drive), 1, 4, axis=0)[: len(x)]


# ---------------------------------------------------------------- stereo


def spread(x, pan=0.0):
    """Puts a mono sound between the speakers, from -1 to 1, as loud everywhere."""
    if x.ndim == 2:
        return x
    a = (pan + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], 1) * np.sqrt(2)


def layer(*sounds):
    """Several sounds at once, however long each one is."""
    out = np.zeros((max(map(len, sounds)), 2))
    for x in sounds:
        out[: len(x)] += spread(x)
    return out


def widen(x, by):
    """More or less difference between left and right."""
    m, s = (x[:, 0] + x[:, 1]) / 2, (x[:, 0] - x[:, 1]) / 2 * by
    return np.stack([m + s, m - s], 1)


@njit(cache=True, fastmath=True)
def _wobble(x, delay):
    out = np.empty(len(x))
    for i in range(len(x)):
        p = i - delay[i]
        k = int(np.floor(p))
        f = p - k
        a = x[k] if k >= 0 else 0.0
        b = x[k + 1] if k + 1 >= 0 else 0.0
        out[i] = a + (b - a) * f
    return out


def chorus(x, rate=0.6, depth=0.0025, base=0.012, mix=0.5):
    """Three copies that drift in time, as in the string machines of the seventies."""
    x = spread(x)
    t = seconds(len(x))
    out = x * (1 - mix * 0.4)
    for i, pan in enumerate((-0.9, 0.9, 0.0)):
        drift = (base + depth * np.sin(TAU * rate * (1 + i * 0.13) * t + i * 2.1)) * RATE
        out = out + spread(_wobble(x.mean(1), drift), pan) * mix * 0.6
    return out


def tape(x):
    """An old recording: the speed wanders a little."""
    t = seconds(len(x))
    late = (0.006 + 0.0011 * np.sin(TAU * 0.7 * t) + 0.00035 * np.sin(TAU * 4.3 * t)) * RATE
    return each(x, lambda c: _wobble(np.asarray(c, float), late))


def phaser(x, rate=0.25, low_end=300, high_end=2400, mix=0.6):
    t = seconds(len(x))
    sweep = low_end * (high_end / low_end) ** (0.5 - 0.5 * np.cos(TAU * rate * t))

    def one(c):
        y = np.asarray(c, float)
        for i in range(3):
            y = y - 2 * _svf(y, sweep * (1 + 0.6 * i), 1.4, 1)
        return c * (1 - mix / 2) + y * mix / 2

    return each(x, one)


# ---------------------------------------------------------------- instruments. `f` in Hz, `gate` in seconds, `v` from 0 to 1


def saws(f, n, voices=7, cents=16, seed=0, tables=SAW, bend=None):
    """A wall of slightly different saws from left to right."""
    rng = np.random.default_rng(int(f * 97) + seed)
    out = np.zeros((n, 2))
    for i in range(voices):
        place = 0.0 if voices == 1 else i / (voices - 1) * 2 - 1
        off = cents * np.sign(place) * abs(place) ** 1.3
        freq = steady(f * 2 ** (off / 1200), n)
        if bend is not None:
            freq = freq * bend
        out += spread(osc(tables, freq, rng.random()), place * 0.85 * (1 if i % 2 else -1))
    return out / np.sqrt(voices)


def stab(f, gate, v=1.0, bright=5200, dark=500, fall=0.16, voices=5, cents=13):
    """A short bright chord note."""
    e = adsr(gate, 0.002, fall * 1.6, 0.25, 0.07)
    t = seconds(len(e))
    x = saws(f, len(e), voices, cents)
    return low(x, dark + (bright - dark) * v * np.exp(-t / fall), 0.9) * e[:, None] * v


def pluck(f, gate, v=1.0, bright=6000, dark=320, fall=0.09, res=0.35, tail=0.18):
    """A saw and a square through a filter that snaps shut."""
    e = adsr(min(gate, 0.12), 0.001, 0.22, 0.12, tail)
    t = seconds(len(e))
    x = osc(SAW, steady(f * 1.0012, len(e)), 0.1) * 0.6 + osc(SQUARE, steady(f * 0.9988, len(e)), 0.3) * 0.4
    return ladder(x, dark + (bright - dark) * (0.35 + 0.65 * v) * np.exp(-t / fall), res, 1.4) * e * v


def pad(f, gate, v=1.0, cutoff=1500, a=0.5, r=0.7, voices=6, cents=14, sway=0.13):
    e = adsr(gate, a, 2.0, 0.85, r)
    t = seconds(len(e))
    x = saws(f, len(e), voices, cents, 5)
    return low(x, cutoff * (1 + 0.35 * np.sin(TAU * sway * t + f)) * (0.6 + 0.4 * np.clip(t / (a * 2), 0, 1)), 0.75) * e[:, None] * v


def strings(f, gate, v=1.0, a=0.09, r=0.25, bright=4200):
    """Many bows, none quite in tune, with a vibrato that sets in late."""
    e = adsr(gate, a, 1.0, 0.85, r)
    n = len(e)
    t = seconds(n)
    out = np.zeros((n, 2))
    rng = np.random.default_rng(int(f * 31))
    for i in range(7):
        sway = 1 + 0.0035 * np.clip((t - 0.15) / 0.3, 0, 1) * np.sin(TAU * (5.1 + rng.random() * 0.9) * t + rng.random() * 6)
        out += spread(osc(SAW, f * 2 ** (rng.normal(0, 6) / 1200) * sway, rng.random()), rng.uniform(-0.9, 0.9))
    return high(low(out, bright * (0.5 + 0.5 * v), 0.7), 180) * e[:, None] * v / 2.6


def electric_piano(f, gate, v=0.8):
    """Two pairs of sines that bend each other: a tine that rings, and a body that barks when hit hard."""
    e = adsr(gate, 0.002, 1.5 * (220 / f) ** 0.35, 0.02, 0.16)
    t = seconds(len(e))
    w = TAU * f * t
    bark = (0.5 + 1.5 * v**2) * np.exp(-t / 0.55) * (1 + 0.15 * np.exp(-t / 0.05))
    tine = 0.34 * v * np.exp(-t / 0.11) * min((1900 / f), 4) / 4
    x = np.sin(w + bark * np.sin(w)) + 0.34 * np.sin(w * 1.0005 + tine * 6 * np.sin(w * 14)) + 0.18 * np.exp(-t / 0.4) * np.sin(2 * w)
    thump = np.sin(TAU * 92 * t) * np.exp(-t / 0.018) * 0.25 * v
    return (x * 0.55 + thump) * e * (0.35 + 0.65 * v)


def piano(f, gate, v=0.8, hard=1.0):
    """Three strings a note, each a little stiff, so that its overtones are sharp."""
    n = count(min(gate, 3.0) + 0.5)
    t = seconds(n)
    stiff = 0.00022 * (f / 220) ** 1.6
    out = np.zeros((n, 2))
    rng = np.random.default_rng(int(f * 13))
    for string, cents in enumerate((-1.3, 0.2, 1.5)):
        for k in range(1, 33):
            g = k * f * 2 ** (cents / 1200) * np.sqrt(1 + stiff * k * k)
            if g > 15000:
                break
            loud = k ** -(1.75 - 0.75 * v * hard) * (0.35 + abs(np.sin(np.pi * k * 0.13)))
            last = 2.3 * (220 / f) ** 0.5 / (1 + 0.24 * k)
            sound = np.sin(TAU * g * t + rng.random() * TAU) * loud * (0.75 * np.exp(-t / (last * 0.28)) + 0.25 * np.exp(-t / last))
            out += spread(sound, (string - 1) * 0.4)
    knock = low(rng.normal(size=n), 1400) * np.exp(-t / 0.012) * 0.5 * v
    off = np.exp(-np.maximum(t - gate, 0) / 0.07)
    out = (out * 0.5 + knock[:, None]) * off[:, None] * np.clip(t / 0.0012, 0, 1)[:, None]
    out[-200:] *= np.linspace(1, 0, 200)[:, None]
    return out * (0.3 + 0.7 * v)


@njit(cache=True, fastmath=True)
def _string(n, period, gain, bright, burst):
    size = int(period)
    frac = period - size
    buf = burst[: size + 2].copy()
    out = np.empty(n)
    last = 0.0
    p = 0
    for i in range(n):
        j = (p + 1) % (size + 1)
        now = buf[p] * frac + buf[j] * (1 - frac)
        out[i] = now
        last = now * bright + last * (1 - bright)
        buf[p] = last * gain
        p = j
    return out


def string(f, gate, v=0.8, last=2.2, bright=0.75, mute=False, pick=0.17):
    """A plucked string: a burst of noise that goes round and round and gets softer each time."""
    n = count(gate + 0.35)
    rng = np.random.default_rng(int(f * 7) + int(v * 50))
    # The filter in the loop delays a little as well.
    lag = (1 - bright) / bright
    period = RATE / f - lag
    burst = low(rng.uniform(-1, 1, int(period) + 64), 1800 + 9000 * v)
    comb = max(int(period * pick), 1)
    burst = burst - np.concatenate([np.zeros(comb), burst[:-comb]])
    t60 = 0.09 if mute else last * (220 / f) ** 0.4
    x = _string(n, period, 10 ** (-3 / (f * t60)), bright, burst)
    t = seconds(n)
    off = np.exp(-np.maximum(t - gate, 0) / 0.035)
    x = x * off
    x[-64:] *= np.linspace(1, 0, 64)
    return high(x, 70) * v * 1.2


def deep(f, gate, v=1.0, cutoff=900, res=0.25, punch=0.12, tail=0.05, sub=0.55):
    """A bass: a saw over a sine, with a filter that opens on every note."""
    e = adsr(gate, 0.003, 0.35, 0.65, tail)
    n = len(e)
    t = seconds(n)
    x = osc(SAW, steady(f, n), 0.0) * 0.7 + osc(SQUARE, steady(f * 1.003, n), 0.25) * 0.3
    top = ladder(x, 110 + (cutoff - 110) * v * (0.3 + 0.7 * np.exp(-t / punch)), res, 1.7)
    return (top * 0.75 + np.sin(TAU * f * t) * sub) * e * v


def reese(f, gate, v=1.0, cents=17, cutoff=700, sway=0.4, tail=0.06):
    """Saws that beat against each other over a clean sub."""
    e = adsr(gate, 0.006, 0.8, 0.9, tail)
    n = len(e)
    t = seconds(n)
    x = sum(osc(SAW, steady(f * 2 ** (c / 1200), n), p) for c, p in ((-cents, 0.1), (0, 0.45), (cents, 0.8)))
    x2 = sum(osc(SAW, steady(f * 2 ** (c / 1200), n), p) for c, p in ((-cents * 1.1, 0.6), (3, 0.2), (cents * 0.9, 0.3)))
    move = cutoff * 2 ** (0.9 * np.sin(TAU * sway * t))
    wide = np.stack([low(x, move, 1.1), low(x2, move, 1.1)], 1) / 3
    wide = high(np.tanh(wide * 2.2), 95)
    return (wide * 0.8 + (np.sin(TAU * f * t) * 0.8)[:, None]) * e[:, None] * v


def growl(f, gate, v=1.0, rate=4.0, vowel=(420, 1900), bite=3.0, tail=0.03, phase=0.0):
    """A bass that talks: sines bent by sines, through a mouth that opens and shuts `rate` times a second."""
    e = adsr(gate, 0.004, 1.0, 0.9, tail)
    n = len(e)
    t = seconds(n)
    mouth = 0.5 - 0.5 * np.cos(TAU * rate * t + phase)
    w = TAU * f * 2 * t
    x = np.sin(w + (0.6 + bite * mouth) * np.sin(w * 0.5 + 0.4) + (0.3 + 1.6 * mouth) * np.sin(w * 1.5))
    x = warm(x * (0.8 + 0.5 * mouth), 2.6)
    one = band(x, vowel[0] * (1 + 0.9 * mouth), 2.2) * 1.5
    two = band(x, vowel[0] * 2 + (vowel[1] - vowel[0] * 2) * mouth, 3.0) * 1.1
    top = high(x, 2600) * 0.16 * mouth
    body = np.tanh((one + two + top + x * 0.22) * 1.3)
    return (high(body, 120) * 0.85 + np.sin(TAU * f * t) * 0.9) * e * v


def lead(f, gate, v=0.8, slide=None, cutoff=3200, a=0.012, r=0.12, wide=9, shape="saw", sway=0.006):
    """A singing synthesizer. `slide` is the note it comes from."""
    e = adsr(gate, a, 0.9, 0.75, r)
    n = len(e)
    t = seconds(n)
    freq = steady(f, n)
    if slide:
        freq = f * (slide / f) ** np.exp(-t / 0.035)
    freq = freq * (1 + sway * np.clip((t - 0.22) / 0.35, 0, 1) * np.sin(TAU * 5.4 * t))
    left, right = (osc(WAVES[shape], freq * 2 ** (c / 1200), p) for c, p in ((-wide, 0.0), (wide, 0.37)))
    middle = osc(SAW, freq * 0.5, 0.2) * 0.35
    open_ = cutoff * (0.55 + 0.45 * v) * (1 + 0.8 * np.exp(-t / 0.16))
    return np.stack([low(left + middle, open_, 1.1), low(right + middle, open_, 1.1)], 1) * e[:, None] * v * 0.6


# Formants of a soprano: how high, how loud in dB, and how wide each one is.
VOWELS = {
    "a": ((800, 1150, 2900, 3900, 4950), (0, -6, -22, -16, -34), (80, 90, 120, 130, 140)),
    "e": ((350, 2000, 2800, 3600, 4950), (0, -14, -13, -26, -40), (60, 100, 120, 150, 200)),
    "i": ((270, 2140, 2950, 3900, 4950), (0, -10, -18, -20, -34), (60, 90, 100, 120, 120)),
    "o": ((450, 800, 2830, 3800, 4950), (0, -9, -18, -18, -40), (70, 80, 100, 130, 135)),
    "u": ((325, 700, 2700, 3800, 4950), (0, -12, -26, -30, -46), (50, 60, 170, 180, 200)),
}


def sing(f, gate, words="a", v=0.8, slide=None, size=1.0, breath=0.05, sway=0.008, r=0.08, seed=0, a=0.018):
    """A voice that glides through the vowels in `words`. `size` shifts the formants: below 1 for a bigger person."""
    e = adsr(gate, a, 1.2, 0.8, r)
    n = len(e)
    t = seconds(n)
    rng = np.random.default_rng(int(f * 11) + seed)
    freq = f * (1 + sway * np.clip((t - 0.2) / 0.25, 0, 1) * np.sin(TAU * (5.3 + rng.random() * 0.5) * t + rng.random() * 6))
    freq = freq * ((slide / f) ** np.exp(-t / 0.045) if slide else 1 - 0.07 * np.exp(-t / 0.03))
    freq = freq * (1 + 0.003 * low(rng.normal(size=n), 9) * 30)
    source = osc(CORDS, freq, rng.random()) + rng.normal(size=n) * breath * (1 + 3 * np.exp(-t / 0.03))
    # Every vowel but the last one is short, like a consonant.
    steps = np.minimum(np.arange(len(words)) * min(0.075, gate / len(words)), gate)
    out = np.zeros(n)
    for i in range(5):
        place = np.interp(t, steps + 0.035, [VOWELS[w][0][i] * size for w in words])
        loud = np.interp(t, steps + 0.035, [VOWELS[w][1][i] for w in words])
        q = VOWELS[words[-1]][0][i] / VOWELS[words[-1]][2][i] / 1.5
        out += band(source, place, q) * 10 ** (loud / 20)
    return out * e * v * 1.5


# ---------------------------------------------------------------- drums


def noise(n, seed=1):
    return np.random.default_rng(seed).normal(size=n)


def kick(f=50, punch=170, fall=0.022, last=0.2, click=0.35, drive=2.0):
    n = count(last * 3.2)
    t = seconds(n)
    pitch = f + punch * np.exp(-t / fall) + punch * 0.22 * np.exp(-t / (fall * 4))
    x = np.sin(TAU * np.cumsum(pitch) / RATE)
    e = np.clip(t / 0.0008, 0, 1) * np.where(t < last * 0.35, 1, np.exp(-(t - last * 0.35) / (last * 0.5)))
    x = warm(x * e, drive) + high(noise(n), 2500) * np.exp(-t / 0.0022) * click
    return low(x, 9500) * np.minimum(1, (n - np.arange(n)) / 400)


def snare(f=190, ring=0.07, hiss=0.13, bright=7500, body=0.8, seed=2, drive=1.6):
    n = count(hiss * 5)
    t = seconds(n)
    tone = np.sin(TAU * np.cumsum(f * (1 + 0.7 * np.exp(-t / 0.008))) / RATE) * np.exp(-t / ring)
    tone += 0.5 * np.sin(TAU * f * 1.74 * t) * np.exp(-t / (ring * 0.6))
    air = high(low(noise(n, seed), bright), 900) * (0.7 * np.exp(-t / hiss) + 0.6 * np.exp(-t / 0.012))
    return warm(tone * body + air * 0.75, drive) * np.minimum(1, (n - np.arange(n)) / 400)


def clap(last=0.13, tone=1250, seed=3):
    n = count(0.6)
    t = seconds(n)
    out = []
    for side in (0, 1):
        e = sum(np.where(t >= s, np.exp(-(t - s) / 0.0065), 0) for s in (0, 0.0098 + side * 0.0006, 0.0205, 0.0295))
        e = e * 0.8 + np.where(t >= 0.03, np.exp(-(t - 0.03) / last), 0) * 0.75
        x = noise(n, seed + side) * 0.6 + noise(n, seed + 7) * 0.8
        out.append((band(x, tone, 1.1) * 1.3 + high(x, 2600) * 0.34) * e)
    return np.stack(out, 1) * np.minimum(1, (n - np.arange(n)) / 400)[:, None]


METAL = (263, 400, 421, 474, 587, 845)


def hat(last=0.035, tone=8200, seed=4, metal=0.5):
    n = count(last * 7 + 0.01)
    t = seconds(n)
    ring = sum(osc(SQUARE, steady(m * 4.1, n), i * 0.17) for i, m in enumerate(METAL)) / 6
    x = ring * metal + noise(n, seed) * 0.5
    return high(high(x, tone * 0.8), tone, 1.2) * np.exp(-t / last) * np.clip(t / 0.0006, 0, 1)


def shaker(v=1.0, last=0.028, seed=5):
    n = count(0.16)
    t = seconds(n)
    return band(noise(n, seed), 7200 + 900 * v, 0.9) * np.clip(t / 0.016, 0, 1) ** 1.5 * np.exp(-np.maximum(t - 0.016, 0) / last) * v


def ride(last=0.5, seed=6):
    n = count(last * 4)
    t = seconds(n)
    rng = np.random.default_rng(seed)
    x = sum(np.sin(TAU * g * t + rng.random() * 6) * rng.uniform(0.3, 1) * np.exp(-t / (last * rng.uniform(0.4, 1.2))) for g in rng.uniform(2800, 11000, 26)) / 9
    bell_ = np.sin(TAU * 1180 * t) * np.exp(-t / 0.18) * 0.06
    return (x + bell_ + high(noise(n, seed), 7000) * np.exp(-t / 0.05) * 0.5) * np.minimum(1, (n - np.arange(n)) / 2000) * 0.6


def crash(last=1.3, seed=7):
    n = count(last * 3.4)
    t = seconds(n)
    rng = np.random.default_rng(seed)
    out = []
    for side in (0, 1):
        x = high(noise(n, seed + side), 3500) * np.exp(-t / (last * 0.55)) * 0.7
        for g in rng.uniform(1900, 12500, 40):
            x = x + np.sin(TAU * g * t + rng.random() * 6) * np.exp(-t / (last * rng.uniform(0.3, 1))) * 0.12
        out.append(x)
    return np.stack(out, 1) * np.minimum(1, (n - np.arange(n)) / 4000)[:, None] * 0.6


def tom(f=110, last=0.25):
    n = count(last * 4)
    t = seconds(n)
    x = np.sin(TAU * np.cumsum(f * (1 + 0.55 * np.exp(-t / 0.03))) / RATE) * np.exp(-t / last)
    return warm(x + low(noise(n, 9), 3000) * np.exp(-t / 0.014) * 0.4, 1.4) * np.minimum(1, (n - np.arange(n)) / 800)


def rim(seed=8):
    n = count(0.08)
    t = seconds(n)
    return (np.sin(TAU * 480 * t) * 0.6 + np.sin(TAU * 1720 * t) * 0.6 + high(noise(n, seed), 3000) * 0.25) * np.exp(-t / 0.009)


def riser(length, start=300, end=9000, seed=10):
    """Noise that climbs, for the bars before everything starts."""
    n = count(length)
    share = np.linspace(0, 1, n)
    x = np.stack([noise(n, seed), noise(n, seed + 1)], 1)
    return band(x, start * (end / start) ** share, 1.6) * (share**1.8)[:, None]


def fall(length, start=7000, end=200, seed=12):
    n = count(length)
    share = np.linspace(0, 1, n)
    x = np.stack([noise(n, seed), noise(n, seed + 1)], 1)
    return band(x, start * (end / start) ** share, 1.2) * ((1 - share) ** 2)[:, None]


def boom(f=45, last=1.1):
    n = count(last * 3)
    t = seconds(n)
    x = np.sin(TAU * np.cumsum(f * (1 + 2.2 * np.exp(-t / 0.05))) / RATE) * np.exp(-t / last)
    return (warm(x, 1.5) + low(noise(n, 14), 900) * np.exp(-t / 0.2) * 0.3) * np.minimum(1, (n - np.arange(n)) / 2000)


# ---------------------------------------------------------------- rooms


def hall(last=2.2, soft=5500, wait=0.02, seed=20, early=0.5):
    """The echo of a room: noise whose high notes die first, after the first few reflections."""
    n = count(last * 1.2 + wait)
    t = np.maximum(seconds(n) - wait, 0)
    rng = np.random.default_rng(seed)
    out = np.zeros((n, 2))
    edges = (90, 180, 360, 720, 1440, 2880, 5760, 11520)
    for i, f in enumerate(edges):
        stays = last * (1.15 - 0.1 * i) * (1 if f < soft else 0.55)
        x = signal.sosfilt(signal.butter(2, [f / 1.41, min(f * 1.41, RATE * 0.48)], "band", fs=RATE, output="sos"), rng.normal(size=(n, 2)), axis=0)
        out += x * np.exp(-6.9 * t / stays)[:, None] * (1 if f < soft else 0.5)
    out *= (np.clip(t / 0.03, 0, 1) * (seconds(n) >= wait))[:, None]
    for _ in range(18):
        k = count(wait * 0.6 + rng.uniform(0.004, 0.07))
        out[min(k, n - 1), rng.integers(2)] += rng.choice([-1, 1]) * early * rng.uniform(1, 3)
    return out / np.sqrt((out**2).sum() / 2)


def rooms(x, ir, tone=(220, 9000)):
    """Sends a stereo sound through a room."""
    x = low(high(x, tone[0]), tone[1])
    return np.stack([signal.fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in (0, 1)], 1)


@njit(cache=True, fastmath=True)
def _echo(x, delay, feedback, lowpass, highpass):
    n = len(x)
    out = np.zeros((n, 2))
    lo = np.zeros(2)
    hi = np.zeros(2)
    for i in range(n):
        for c in range(2):
            # Each repeat comes back on the other side.
            back = out[i - delay, 1 - c] if i >= delay else 0.0
            now = (x[i - delay, c] if i >= delay else 0.0) * (1.0 if c == 0 else 0.55) + back * feedback
            lo[c] += (now - lo[c]) * lowpass
            hi[c] += (lo[c] - hi[c]) * highpass
            out[i, c] = lo[c] - hi[c]
    return out


def echo(x, time, feedback=0.45, top=4200, bottom=300):
    return _echo(np.asarray(x, float), count(time), feedback, 1 - np.exp(-TAU * top / RATE), 1 - np.exp(-TAU * bottom / RATE))


# ---------------------------------------------------------------- loudness


@njit(cache=True, fastmath=True)
def _follow(level, attack, release):
    out = np.empty(len(level))
    e = 0.0
    for i in range(len(level)):
        e += (level[i] - e) * (attack if level[i] > e else release)
        out[i] = e
    return out


def compress(x, threshold=-18, ratio=3.0, attack=0.01, release=0.12, knee=6.0):
    """Turns down what is louder than `threshold`, in dB."""
    loud = np.abs(x).max(1) if x.ndim == 2 else np.abs(x)
    e = _follow(loud.astype(float), 1 - np.exp(-1 / (attack * RATE)), 1 - np.exp(-1 / (release * RATE)))
    over = 20 * np.log10(np.maximum(e, 1e-6)) - threshold
    less = np.where(over > knee / 2, over, np.where(over < -knee / 2, 0, (over + knee / 2) ** 2 / (2 * knee))) * (1 / ratio - 1)
    gain = 10 ** (less / 20)
    return x * (gain[:, None] if x.ndim == 2 else gain)


@njit(cache=True, fastmath=True)
def _limit(peak, ahead, release):
    """The gain that keeps every peak below 1, known `ahead` samples early."""
    n = len(peak)
    out = np.empty(n)
    need = np.ones(n)
    for i in range(n):
        if peak[i] > 1:
            g = 1 / peak[i]
            for j in range(max(0, i - ahead), i + 1):
                # It gets there in a straight line.
                want = 1 - (1 - g) * (1 - (i - j) / (ahead + 1))
                if want < need[j]:
                    need[j] = want
    g = 1.0
    for i in range(n):
        g = need[i] if need[i] < g else g + (need[i] - g) * release
        out[i] = min(g, need[i])
    return out


def limit(x, ceiling=-1.0, ahead=0.004, release=0.09):
    top = 10 ** (ceiling / 20)
    # Between the samples a wave goes higher than at them.
    fine = np.abs(signal.resample_poly(x, 4, 1, axis=0)).max(1)[: len(x) * 4].reshape(-1, 4).max(1)
    return x * _limit(fine / top, count(ahead), 1 - np.exp(-1 / (release * RATE)))[:, None]


def _weigh(x):
    """How loud frequencies are to people, after ITU-R BS.1770."""
    f0, g, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = np.tan(np.pi * f0 / RATE)
    vh = 10 ** (g / 20)
    vb = vh**0.4996667741545416
    a0 = 1 + k / q + k * k
    x = signal.lfilter([(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], x, axis=0)
    f0, q = 38.13547087602444, 0.5003270373238773
    k = np.tan(np.pi * f0 / RATE)
    a0 = 1 + k / q + k * k
    return signal.lfilter([1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0], x, axis=0)


def loudness(x):
    """In LUFS, with quiet parts left out."""
    x = _weigh(spread(x) if x.ndim == 1 else x)
    size, hop = count(0.4), count(0.1)
    if len(x) < size:
        x = np.concatenate([x, np.zeros((size - len(x), 2))])
    sums = np.concatenate([np.zeros((1, 2)), np.cumsum(x**2, 0)])
    at = np.arange(0, len(x) - size + 1, hop)
    power = ((sums[at + size] - sums[at]) / size).sum(1)
    loud = -0.691 + 10 * np.log10(np.maximum(power, 1e-12))
    keep = loud > -70
    if not keep.any():
        return -120.0
    gate = -0.691 + 10 * np.log10(power[keep].mean()) - 10
    return float(-0.691 + 10 * np.log10(power[keep & (loud > gate)].mean()))


# Octave bands of finished records, in dB against each other.
BANDS = (40, 80, 160, 315, 630, 1250, 2500, 5000, 10000)
RECORDS = (-3.5, 0, -2.5, -5, -7, -8.5, -10.5, -12.5, -17)


def spectrum(x):
    """Loudness in octaves, in dB."""
    mono = x if x.ndim == 1 else x.mean(1)
    f, p = signal.welch(mono, RATE, nperseg=min(16384, len(mono)))
    return np.array([10 * np.log10(p[(f >= b / 1.41) & (f < b * 1.41)].sum() + 1e-14) for b in BANDS])


def balance(x, target=RECORDS, most=5.0, share=0.7):
    """Brings the spectrum closer to that of finished records, as a mastering engineer would, but never by much."""
    have = spectrum(x)
    off = np.array(target) - have
    off = np.clip((off - np.median(off)) * share, -most, most)
    freq = np.concatenate([[0, 20], BANDS, [16000, RATE / 2]])
    gain = np.concatenate([[off[0]] * 2, off, [off[-1]] * 2])
    ir = signal.firwin2(4095, freq / (RATE / 2), 10 ** (gain / 20))
    out = np.stack([signal.fftconvolve(x[:, c], ir, "same") for c in (0, 1)], 1)
    return out, off


def master(x, lufs=-13.0, target=RECORDS):
    x = high(x, 27)
    x = compress(x / max(np.abs(x).max(), 1e-9), -15, 1.7, 0.03, 0.18)
    x, off = balance(x, target)
    for _ in range(3):
        x = x * 10 ** ((lufs - loudness(x)) / 20)
        x = limit(np.tanh(x * 0.9) / 0.9 if np.abs(x).max() > 1.3 else x)
    return x, off


# ---------------------------------------------------------------- the desk


class Desk:
    """A song on its way: one stereo track for each part, in time with the beat."""

    def __init__(self, bpm, bars, tail=4.0, swing=0.0, seed=1):
        self.bpm, self.bars, self.swing = bpm, bars, swing
        self.step = 60 / bpm / 4
        self.length = bars * 16 * self.step
        self.n = count(self.length + tail)
        self.tracks = {}
        self.cache = {}
        self.hits = []
        # Every note as it was written: (track, sixteenth, length, note).
        self.score = []
        self.rng = np.random.default_rng(seed)

    def time(self, bar, step=0.0):
        late = self.swing * self.step if step % 2 == 1 else 0.0
        return (bar * 16 + step) * self.step + late

    def put(self, track, sound, bar, step=0.0, gain=1.0, pan=0.0, loose=0.0):
        """Adds a sound to a track. `loose` is how far off the beat a person might be, in seconds."""
        t = self.tracks.setdefault(track, np.zeros((self.n, 2), np.float32))
        at = count(max(self.time(bar, step) + (self.rng.normal(0, loose) if loose else 0), 0)) if bar or step else 0
        sound = spread(sound, pan)
        end = min(at + len(sound), self.n)
        if end > at:
            t[at:end] += (sound[: end - at] * gain).astype(np.float32)

    def note(self, track, make, bar, step, length, note, v=0.8, gain=1.0, pan=0.0, loose=0.0, **how):
        """Plays one note, `length` in sixteenths. The same note twice is made only once."""
        self.score.append((track, bar * 16 + step, length, note))
        key = (make.__name__, round(length, 3), note, round(v, 2), *sorted(how.items()))
        if key not in self.cache:
            self.cache[key] = make(float(hz(note)), length * self.step, v=round(v, 2), **how).astype(np.float32)
        self.put(track, self.cache[key], bar, step, gain, pan, loose)

    def beat(self, track, sound, bar, pattern, gain=1.0, pan=0.0, loose=0.0):
        """'x...X...' plays a drum on every letter: X is loud, x softer, o a ghost."""
        for step, mark in enumerate(pattern.replace(" ", "")):
            if mark != ".":
                self.put(track, sound, bar, step, gain * {"X": 1.0, "x": 0.72, "o": 0.38}[mark], pan, loose)

    def clashes(self, melodies, chords):
        """Melody notes that last, and rub against the chord under them: a half step from one of its notes without being one."""
        out = []
        for track, at, length, note in self.score:
            if track not in melodies or length < 3:
                continue
            under = {n % 12 for t, a, l, n in self.score if t in chords and a <= at + 1 and a + l > at + 1}
            if under and note % 12 not in under and any((note - n) % 12 in (1, 11) for n in under):
                out.append((track, int(at // 16), at % 16, length, note, sorted(under)))
        return out

    def pump(self, track, depth=0.75, back=0.17):
        """Everything makes way for the kick, and comes back before the next one."""
        t = seconds(self.n)
        gain = np.ones(self.n)
        for hit in self.hits:
            k = count(hit) if hit else 0
            m = min(count(back * 4), self.n - k)
            s = t[:m]
            gain[k : k + m] = np.minimum(gain[k : k + m], 1 - depth * np.exp(-((s / back) ** 1.6)) * np.clip(s / 0.002, 0, 1))
        self.tracks[track] *= gain[:, None].astype(np.float32)

    def shape(self, track, f):
        self.tracks[track] = f(self.tracks[track]).astype(np.float32)

    def level(self, track, lufs):
        """Makes a track as loud as it should be in the mix, measured where it plays."""
        x = self.tracks[track]
        self.tracks[track] = x * np.float32(10 ** ((lufs - loudness(x)) / 20))

    def mix(self, sends=(), **levels):
        """Adds everything up. `sends` are (effect, loudness, {track: share})."""
        for track, lufs in levels.items():
            self.level(track, lufs)
        out = sum(self.tracks.values()).astype(float)
        for effect, lufs, shares in sends:
            wet = effect(sum(self.tracks[track].astype(float) * share for track, share in shares.items()))
            out += wet * 10 ** ((lufs - loudness(wet)) / 20)
        return out
