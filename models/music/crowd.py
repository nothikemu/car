"""What the town and the festival sound like apart from the music: people who talk, cheer and clap, fireworks, and things that
a car knocks over.

    python models/music/crowd.py

Writes public/sounds/*.mp3. Every voice is computed, by the same mouth that sings in songs.py.
"""

from pathlib import Path

import numpy as np

import songs
from studio import *

songs.OUT = Path(__file__).resolve().parents[2] / "public" / "sounds"
#: Seconds after which the talk starts over. The file has one more, so that a loop can start and end inside of it.
LOOP = 24


def mouth(source, shapes, size, t, times):
    """Sends a voice through a mouth that moves from vowel to vowel."""
    out = np.zeros(len(t))
    for i in range(4):
        place = np.interp(t, times, [VOWELS[s][0][i] * size for s in shapes])
        loud = 10 ** (np.interp(t, times, [VOWELS[s][1][i] for s in shapes]) / 20)
        out += band(source, place, (7, 9, 14, 16)[i]) * loud
    return out


def talker(rng, length):
    """Somebody who says something, listens, and says something again. No words, but the rhythm of them."""
    n = count(length)
    t = seconds(n)
    woman = rng.random() < 0.5
    pitch = rng.uniform(170, 235) if woman else rng.uniform(92, 140)
    size = rng.uniform(0.98, 1.08) if woman else rng.uniform(0.8, 0.9)
    at, times, shapes, heights, loud = rng.uniform(-2, 1.5), [0.0], ["e"], [1.0], [0.0]
    while at < length:
        ends = at + rng.uniform(1.0, 3.6)
        start = at
        while at < ends:
            syllable = rng.uniform(0.13, 0.27)
            if at > 0:
                # A sentence starts high and comes down.
                height = 1.18 - 0.3 * (at - start) / (ends - start) + rng.normal(0, 0.07)
                times += [at, at + syllable * 0.3, at + syllable * 0.75]
                shape = rng.choice(list("aeiou"))
                shapes += [shape, shape, rng.choice(list("eiu"))]
                heights += [height, height * 1.03, height * 0.97]
                loud += [0.08, rng.uniform(0.6, 1), 0.3]
            at += syllable
        times.append(at)
        shapes.append("e")
        heights.append(1.0)
        loud.append(0.0)
        at += rng.uniform(0.5, 4.5)
    times, order = np.unique(np.array(times), return_index=True)
    pick = lambda values: [values[i] for i in order]
    freq = pitch * np.interp(t, times, pick(heights))
    source = osc(CORDS, freq, rng.random()) + rng.normal(size=n) * 0.12
    return mouth(source, pick(shapes), size, t, times) * np.interp(t, times, pick(loud))


def talk():
    rng = np.random.default_rng(3)
    n = count(LOOP)
    out = np.zeros((count(LOOP + 1), 2))
    for _ in range(64):
        far = rng.uniform(1, 9)
        x = low(talker(rng, LOOP + 1), 9000 / far**0.7) / far**0.8
        out += spread(x, rng.uniform(-1, 1))
    # The last second fades into the first, so that it goes around without a seam.
    fade = np.linspace(0, 1, count(1))[:, None]
    out[: count(1)] = out[: count(1)] * np.sqrt(fade) + out[n : n + count(1)] * np.sqrt(1 - fade)
    out = out[:n]
    wet = rooms(np.concatenate([out, out]), hall(1.1, 3500, 0.01, 61))[n:]
    out = out / loud_(out) + wet / loud_(wet) * 0.5
    return np.concatenate([out, out[: count(1)]])


def loud_(x):
    return np.sqrt((x**2).mean())


def shout(rng):
    """One 'woo' or 'yeah'."""
    length = rng.uniform(0.7, 2.2)
    n = count(length)
    t = seconds(n)
    share = t / length
    woman = rng.random() < 0.55
    top = rng.uniform(420, 760) if woman else rng.uniform(230, 420)
    freq = top * (0.72 + 0.42 * np.sin(np.pi * share**0.6)) * (1 + 0.012 * np.sin(TAU * rng.uniform(5, 7) * t))
    source = osc(CORDS, freq, rng.random()) + rng.normal(size=n) * 0.35
    shapes = rng.choice(["uuo", "uou", "eaa", "iea", "aao"])
    x = mouth(source, shapes, 1.05 if woman else 0.88, t, np.linspace(0, length, 3))
    return np.tanh(x * 2) * np.clip(t / 0.06, 0, 1) * np.clip((length - t) / (length * 0.45), 0, 1)


def claps(rng, length, many, shape):
    """Many pairs of hands."""
    out = np.zeros((count(length), 2))
    for _ in range(many):
        rate, phase = rng.uniform(3.4, 5.2), rng.random()
        m = count(0.03)
        t = seconds(m)
        hand = band(rng.normal(size=m), rng.uniform(800, 2300), 1.4) * np.exp(-t / rng.uniform(0.003, 0.007))
        far, pan = rng.uniform(1, 7), rng.uniform(-1, 1)
        hand = spread(hand, pan) / far
        for k in range(int(length * rate)):
            at = (k + phase) / rate + rng.normal(0, 0.012)
            i = count(max(at, 0))
            if i + m < len(out):
                out[i : i + m] += hand * shape(at) * rng.uniform(0.6, 1)
    return out


def cheer():
    rng = np.random.default_rng(5)
    length = 5.5
    out = np.zeros((count(length), 2))
    for _ in range(90):
        x = shout(rng) / rng.uniform(1, 6)
        i = count(abs(rng.normal(0, 0.45)) + 0.02)
        end = min(i + len(x), len(out))
        out[i:end] += spread(x, rng.uniform(-1, 1))[: end - i]
    hands = claps(rng, length, 110, lambda at: np.clip(at / 0.7, 0, 1) * np.clip((length - at) / 2.6, 0, 1))
    out = out / loud_(out) + hands / loud_(hands) * 0.8
    wet = rooms(out, hall(1.3, 4200, 0.015, 63))
    return (out + wet / loud_(wet) * 0.35) * np.clip((length - seconds(len(out))) / 1.2, 0, 1)[:, None]


def firework():
    """A shell that bursts far up: a thump, its echo from the hills, and stars that crackle as they go out."""
    rng = np.random.default_rng(7)
    length = 4.2
    n = count(length)
    t = seconds(n)
    thump = np.sin(TAU * np.cumsum(38 + 70 * np.exp(-t / 0.05)) / RATE) * np.exp(-t / 0.28)
    crack = low(rng.normal(size=n), 2600) * np.exp(-t / 0.02) * 1.2 + low(rng.normal(size=n), 500) * np.exp(-t / 0.16) * 0.9
    out = spread(warm(thump + crack, 1.8))
    out = np.array(out)
    for _ in range(170):
        i = count(rng.normal(1.55, 0.35))
        m = count(0.02)
        if 0 < i < n - m:
            snap = band(rng.normal(size=m), rng.uniform(1500, 5200), 1.2) * np.exp(-seconds(m) / 0.0025) * rng.uniform(0.05, 0.22)
            out[i : i + m] += spread(snap, rng.uniform(-0.6, 0.6))
    wet = rooms(out, hall(3.6, 2600, 0.12, 65), (40, 5000))
    return (out + wet / np.abs(wet).max() * 0.55) * np.clip((length - t) / 0.8, 0, 1)[:, None]


def modes(t, pitches, lasts, louds):
    """Something stiff that was struck: a few tones of its own, each dying at its own pace."""
    return sum(np.sin(TAU * f * t + i) * np.exp(-t / last) * loud for i, (f, last, loud) in enumerate(zip(pitches, lasts, louds)))


def falls(length, strikes, seed):
    """One strike after another. `strikes` are (when, how loud, what it sounds like from its start)."""
    n = count(length)
    out = np.zeros((n, 2))
    rng = np.random.default_rng(seed)
    for at, loud, sound in strikes:
        i = count(at)
        x = spread(sound, rng.uniform(-0.35, 0.35))
        end = min(i + len(x), n)
        out[i:end] += x[: end - i] * loud
    wet = rooms(out, hall(0.7, 4200, 0.006, seed), (150, 9000))
    out = out + wet / max(np.abs(wet).max(), 1e-9) * np.abs(out).max() * 0.16
    return out * np.clip((length - seconds(n)) / 0.15, 0, 1)[:, None]


def clatter():
    """A wooden chair that is hit and tumbles over stone."""
    rng = np.random.default_rng(11)
    strikes = []
    for k, at in enumerate((0, 0.045, 0.1, 0.27, 0.34, 0.52, 0.6, 0.78, 0.93, 1.12)):
        t = seconds(count(0.25))
        f = rng.uniform(0.8, 1.35)
        knock = modes(t, np.array([310, 560, 940, 1480, 2350, 3600]) * f, (0.035, 0.03, 0.022, 0.016, 0.011, 0.007), (1, 0.9, 0.8, 0.6, 0.5, 0.35))
        knock += band(rng.normal(size=len(t)), 1700 * f, 0.9) * np.exp(-t / 0.007) * 1.4
        strikes.append((at + rng.uniform(0, 0.02), (1 if k < 2 else 0.62 * 0.82**k) * rng.uniform(0.7, 1), knock))
    return falls(1.5, strikes, 71)


def clang():
    """A steel post that is torn off, rings, and comes down."""
    rng = np.random.default_rng(12)
    strikes = []
    for at, loud, high_ in ((0, 1, 1), (0.012, 0.5, 1.02), (0.95, 0.62, 0.98), (1.16, 0.3, 1.01), (1.3, 0.16, 0.99)):
        t = seconds(count(1.5))
        ring = modes(t, np.array([174, 443, 861, 1408, 2093, 2905, 3840, 5160]) * high_, (0.5, 0.42, 0.34, 0.27, 0.2, 0.14, 0.1, 0.06), (0.5, 0.8, 1, 0.8, 0.7, 0.5, 0.4, 0.3))
        thud = low(rng.normal(size=len(t)), 900) * np.exp(-t / 0.03) * 5 + band(rng.normal(size=len(t)), 2600, 0.7) * np.exp(-t / 0.01) * 2.4
        strikes.append((at, loud, ring * 0.6 + thud))
    return falls(2.4, strikes, 73)


def flop():
    """An umbrella or an awning that folds up: cloth, and the wooden pole in it."""
    rng = np.random.default_rng(13)
    t = seconds(count(0.5))
    cloth = lambda f, last: band(rng.normal(size=len(t)), f * np.exp(-t * 2), 0.8) * np.clip(t / 0.012, 0, 1) * np.exp(-t / last)
    pole = modes(t, (240, 610, 1130, 1900), (0.05, 0.035, 0.025, 0.015), (1, 0.7, 0.5, 0.3))
    return falls(1.1, [(0, 1, cloth(700, 0.06) * 2 + pole * 0.7), (0.06, 0.7, cloth(1500, 0.09) * 1.5), (0.33, 0.6, cloth(500, 0.07) * 2), (0.5, 0.5, pole), (0.62, 0.3, cloth(900, 0.06) + pole * 0.5)], 75)


def main():
    for name, make, lufs in (("crowd", talk, -20), ("cheer", cheer, -14), ("firework", firework, -14), ("clatter", clatter, -16), ("clang", clang, -16), ("flop", flop, -18)):
        x = high(make(), 30)
        x = limit(x * 10 ** ((lufs - loudness(x)) / 20), -1.5)
        path = songs.write(name, x, "-b:a 112k")
        s = spectrum(x)
        print(f"{name:9s} {len(x) / RATE:5.1f} s {path.stat().st_size // 1000:4d} KB {loudness(x):6.1f} LUFS peak {20 * np.log10(np.abs(x).max()):5.1f} dB  octaves", " ".join(f"{b}:{v:+.0f}" for b, v in zip(BANDS, s - s.max())))


if __name__ == "__main__":
    main()
