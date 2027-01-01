"""The songs on the radio, written note by note and played by the instruments in studio.py.

    python models/music/songs.py [song ...]

Writes public/music/*.mp3 and prints how loud and how bright each one came out. Needs numpy, scipy, numba and ffmpeg.
Composed for this project. Nothing in here is sampled from, or modeled on, any existing recording.
"""

import subprocess
import sys
from pathlib import Path

import numpy as np

from studio import *

OUT = Path(__file__).resolve().parents[2] / "public" / "music"


def play(desk, track, make, bar, names, rhythm, loose=0.003, strum=0.0, pan=0.0, **how):
    """Plays a chord on every (step, length, loudness) of a rhythm. `strum` is the time from string to string."""
    notes = chord(names) if isinstance(names, str) else names
    for i, (step, length, v) in enumerate(rhythm):
        order = notes if i % 2 == 0 else notes[::-1]
        for k, note in enumerate(order):
            desk.note(track, make, bar, step + k * strum / desk.step, length, note, v, 1 / np.sqrt(len(notes)), pan, loose, **how)


def tune(desk, track, make, bar, words, v=0.8, up=0, syllables=None, slides=False, loose=0.004, gain=1.0, **how):
    """Plays a melody from `line`, over as many bars as it takes."""
    before = None
    for i, (step, length, note) in enumerate(line(words)):
        more = dict(how)
        if syllables:
            more["words"] = syllables[i % len(syllables)]
        if slides and before is not None and abs(before - note) < 8:
            more["slide"] = float(hz(before + up))
        accent = v * (1.0 if step % 4 == 0 else 0.9)
        desk.note(track, make, bar + int(step // 16), step % 16, length * 0.96, note + up, accent, gain, 0, loose, **more)
        before = note


def walk(desk, track, make, bar, root, steps, **how):
    """A bass line: (step, interval, length, loudness) over a root."""
    for step, interval, length, v in steps:
        desk.note(track, make, bar, step, length, root + interval, v, loose=0.002, **how)


def four(desk, bar, bars, sound, pattern="X...X...X...X..."):
    """The kick, which also tells everything else when to duck."""
    for b in range(bar, bar + bars):
        desk.beat("kick", sound, b, pattern)
        desk.hits += [desk.time(b, i) for i, mark in enumerate(pattern) if mark != "."]


# ---------------------------------------------------------------- Vesper FM: house


def salt_and_gold():
    """Nu-disco in A minor: an octave bass, a muted guitar, strings, and a voice that sings no words."""
    d = Desk(122, 96, swing=0.14, seed=3)
    chords = ["A3 C4 E4 G4", "B3 D4 E4 A4", "B3 D4 E4 G4", "C4 E4 G4 B4"]
    turn = ["A3 C4 E4 G4", "B3 D4 G4 A4", "G3 C4 E4 B4", "A3 C4 E4 G4"]
    strung = ["A4 C5 E5", "B4 D5 G5", "B4 D5 G5", "C5 E5 G5"]
    roots = [29, 31, 28, 33]
    turned = [29, 31, 28, 33]
    big, tiny, wide = kick(49, 185, 0.02, 0.2), hat(0.03), hat(0.17, 7600)
    hands = layer(clap(), snare(205, 0.05, 0.1, 6500, 0.35) * 0.4)
    groove = [(0, 0, 2.4, 1), (3, 0, 0.9, 0.7), (4, 12, 1.4, 0.85), (6, 0, 1.6, 0.9), (8, 0, 1.4, 0.8), (10, 12, 1.2, 0.85), (11, 0, 0.9, 0.65), (12, 12, 1.2, 0.8), (14, 7, 1.6, 0.85)]
    other = [(0, 0, 2.4, 1), (3, 12, 0.9, 0.75), (4, 0, 1.2, 0.7), (6, 12, 1.4, 0.9), (8, 0, 1.4, 0.8), (10, 0, 0.9, 0.7), (11, 12, 0.9, 0.8), (13, 10, 0.9, 0.7), (14, 12, 0.9, 0.85), (15, 7, 0.9, 0.7)]

    def drums(b, n, hats=True):
        four(d, b, n, big)
        for i in range(b, b + n):
            d.beat("clap", hands, i, "....X.......X..." if i % 4 < 3 else "....X.......X..o")
            if hats:
                d.beat("open", wide, i, "..X...X...X...X.", 0.8, 0.15)
                d.beat("hats", tiny, i, "x.ox.ox.x.ox.oxo", 0.8, -0.2, 0.002)
                d.beat("shaker", shaker(0.9), i, "oxoxoxoxoxoxoxox", 0.9, 0.35, 0.003)

    def band_(b, n, bass=True, keys=True, guitar=True):
        for i in range(n):
            bar, k = b + i, i % 4
            voicing = (turn if i % 8 >= 4 else chords)[k]
            if bass:
                walk(d, "bass", deep, bar, (turned if i % 8 >= 4 else roots)[k], other if i % 2 else groove, cutoff=1500, res=0.3, punch=0.07)
            if keys:
                play(d, "keys", electric_piano, bar, voicing, [(0, 2.6, 0.75), (3, 2.6, 0.62), (6, 4, 0.7), (11, 1, 0.5), (14, 1.8, 0.66)])
            if guitar:
                for step, mark in enumerate("x.mxm.xmx.mxm.xm"):
                    if mark != ".":
                        play(d, "guitar", string, bar, strung[k], [(step, 1.1 if mark == "x" else 0.6, 0.8 if mark == "x" else 0.5)], 0.002, 0.005 if step % 4 else 0.007, last=1.2, bright=0.85, mute=mark == "m")

    hook = [
        "E5/3 D5/3 C5/2 A4/4 r/2 C5/2  D5/3 C5/3 B4/2 G4/4 r/2 B4/2  E5/3 D5/3 B4/2 G4/4 r/2 A4/2  C5/3 B4/3 A4/2 E5/6 r/2",
        "E5/3 D5/3 C5/2 A4/4 C5/2 E5/2  G5/3 E5/3 D5/2 B4/4 r/2 D5/2  E5/3 D5/3 B4/2 G4/2 A4/2 B4/4  A4/9 r/3 C5/2 D5/2",
    ]
    sounds = ["ia", "ea", "o", "ua", "a", "ie", "o", "ea"]

    def voice(b, n, harmony=False):
        for i in range(0, n, 8):
            for j, words in enumerate(hook):
                tune(d, "voice", sing, b + i + j * 4, words, 0.85, 0, sounds, True, a=0.01)
                tune(d, "lead", lead, b + i + j * 4, words, 0.85, 0, None, True, cutoff=2600 if b < 64 else 3400, a=0.006, r=0.1, wide=7)
                if harmony:
                    low_ = words.replace("E5", "x1").replace("D5", "x2").replace("C5", "x3").replace("B4", "x4").replace("G5", "x5").replace("A4", "x6").replace("G4", "x7")
                    for mark, name in dict(x1="C5", x2="B4", x3="A4", x4="G4", x5="E5", x6="E4", x7="D4").items():
                        low_ = low_.replace(mark, name)
                    tune(d, "choir", sing, b + i + j * 4, low_, 0.7, 0, sounds, True, size=0.94, seed=4)

    def soar(b, n):
        for i in range(n):
            bar, k = b + i, i % 4
            play(d, "strings", strings, bar, chords[k], [(0, 15.5, 0.55)], 0.006)
            top = [[(0, 12, "A5"), (12, 4, "G5")], [(0, 16, "B5")], [(0, 10, "G5"), (10, 6, "B5")], [(0, 8, "C6"), (8, 4, "B5"), (12, 4, "A5")]][k]
            for step, length, name in top:
                d.note("strings", strings, bar, step, length, midi(name), 0.75, 0.6, loose=0.005)
                d.note("strings", strings, bar, step, length, midi(name) - 12, 0.6, 0.45, loose=0.005)

    def keys_(b, n):
        for i in range(n):
            play(d, "piano", piano, b + i, chords[i % 4] + " " + ["F3", "G3", "E3", "A3"][i % 4], [(0, 2, 0.9), (3, 2, 0.75), (6, 1.6, 0.85), (8, 1.6, 0.7), (11, 2, 0.85), (14, 1.6, 0.8)])

    def lift(b, n):
        for i in range(n * 16):
            share = i / (n * 16)
            if share < 0.5 and i % 4 or share < 0.75 and i % 2:
                continue
            d.put("fx", snare(190 + 130 * share, 0.05, 0.08), b, i, 0.1 + 0.45 * share**1.5, 0, 0.002)
        d.put("fx", riser(n * 16 * d.step, 350, 9500), b, 0, 0.5)

    drums(0, 8)
    band_(0, 8, bass=False)
    drums(8, 16)
    band_(8, 16)
    drums(24, 6, hats=False)
    band_(24, 7, guitar=False)
    soar(24, 8)
    lift(28, 4)
    drums(32, 16)
    band_(32, 16)
    voice(32, 16)
    keys_(32, 16)
    soar(40, 8)
    for i in range(8):
        play(d, "pad", pad, 48 + i, chords[i % 4], [(0, 16, 0.8)], cutoff=1700)
        play(d, "keys", electric_piano, 48 + i, chords[i % 4], [(0, 7, 0.6), (8, 7, 0.5)])
    voice(48, 8)
    for i in range(8):
        play(d, "pad", pad, 56 + i, chords[i % 4], [(0, 16, 0.8)], cutoff=2200)
    keys_(56, 7)
    soar(56, 8)
    four(d, 56, 6, big)
    lift(60, 4)
    drums(64, 24)
    band_(64, 24)
    voice(64, 16, harmony=True)
    keys_(64, 24)
    soar(64, 24)
    drums(88, 8)
    band_(88, 8)
    for b in (32, 64):
        d.put("fx", boom(44), b, 0, 0.9)
    for b in (8, 32, 48, 64, 80, 88):
        d.put("fx", crash(), b, 0, 0.45)

    for track, depth in dict(bass=0.72, keys=0.5, piano=0.5, pad=0.7, strings=0.55, guitar=0.25).items():
        d.pump(track, depth, 0.13)
    d.shape("guitar", lambda x: phaser(compress(bell(high(x, 260), 2600, 3), -20, 4), 0.21, 500, 2600, 0.5))
    d.shape("keys", lambda x: chorus(high(x, 120), 0.7, 0.002, mix=0.45))
    d.shape("piano", lambda x: compress(high(shelf(x, 5000, 3), 200), -16, 3))
    d.shape("strings", lambda x: chorus(x, 0.5, 0.003, mix=0.5))
    d.shape("voice", lambda x: compress(high(shelf(x, 6000, 3), 260), -18, 3.5))
    d.shape("lead", lambda x: compress(high(x, 250), -16, 3))
    d.shape("bass", lambda x: warm(compress(x, -14, 3), 1.3))
    return d.mix(
        [
            (lambda x: rooms(x, hall(2.3, 5200, 0.025)), -24.5, dict(voice=0.7, choir=0.6, lead=0.4, strings=0.4, piano=0.3, clap=0.25, guitar=0.18, keys=0.2, pad=0.3, fx=0.3)),
            (lambda x: echo(x, d.step * 3, 0.42), -26.5, dict(voice=0.5, lead=0.5, guitar=0.15, choir=0.3)),
        ],
        kick=-15, bass=-16, clap=-20.5, hats=-27, open=-24.5, shaker=-31, guitar=-22.5, keys=-22, piano=-20.5, strings=-22, pad=-22, lead=-18, voice=-21, choir=-26, fx=-24,
    )


def open_water():
    """Melodic house in D minor: a plucked figure that never stops, and chords like a horizon."""
    d = Desk(126, 96, swing=0.04, seed=5)
    chords = ["D4 F4 A4 E5", "D4 F4 Bb4 C5", "C4 F4 A4 E5", "C4 E4 G4 D5"]
    roots = [38, 34, 29, 36]
    ladder_ = [["D4", "A4", "E5", "F5", "A5"], ["Bb3", "F4", "C5", "D5", "A5"], ["F4", "A4", "C5", "E5", "G5"], ["C4", "G4", "D5", "E5", "G5"]]
    order = [0, 2, 3, 1, 4, 2, 0, 3, 2, 4, 1, 3, 2, 0, 4, 3]
    loud = [1, 0.5, 0.6, 0.9, 0.5, 0.6, 0.95, 0.5, 0.6, 0.55, 0.9, 0.5, 0.6, 0.85, 0.5, 0.6]
    big, tiny, wide = kick(47, 160, 0.024, 0.22, 0.25), hat(0.022, 9000), hat(0.13, 8200)
    hands = clap(0.11, 1400)

    def drums(b, n, full=True):
        four(d, b, n, big)
        for i in range(b, b + n):
            d.beat("clap", hands, i, "....X.......X...")
            d.beat("open", wide, i, "..X...X...X...X.", 0.8, 0.1)
            if full:
                d.beat("hats", tiny, i, "xoxoxoxoxoxoxoxo", 0.8, -0.25, 0.001)
                d.beat("shaker", shaker(0.8), i, "..xo..xo..xo.oxo", 1, 0.3, 0.002)
                d.beat("rim", rim(), i, "...o..o....o..o." if i % 2 else "...o..o...o.....", 1, 0.45)

    def figure(b, n, bright=4000, v=0.85):
        for i in range(n):
            k = (i // 2) % 4
            for step, which in enumerate(order):
                shine = bright * (1 + 0.35 * np.sin((b + i + step / 16) * np.pi / 8))
                d.note("figure", pluck, b + i, step, 1, midi(ladder_[k][which]), round(loud[step] * v, 2), 1, -0.35 if step % 2 else 0.35, 0.001, bright=round(shine, -2), fall=0.075, res=0.45)

    def roll(b, n):
        for i in range(n):
            root = roots[(i // 2) % 4]
            walk(d, "bass", deep, b + i, root, [(s, 0 if s != 15 else 12, 0.9, 0.95 if s % 4 == 2 else 0.75) for s in range(16) if s % 4], cutoff=1100, res=0.35, punch=0.05)

    def wall(b, n, rhythm=((0, 3, 0.9), (3, 3, 0.8), (6, 4, 0.9), (10, 3, 0.8), (13, 3, 0.85))):
        for i in range(n):
            play(d, "wall", stab, b + i, chords[(i // 2) % 4] + " " + ["D3", "Bb2", "F3", "C3"][(i // 2) % 4], rhythm, 0.001, bright=7000, dark=1100, fall=0.25, voices=7, cents=18)

    def sea(b, n, cutoff=1300):
        for i in range(0, n, 2):
            play(d, "pad", pad, b + i, chords[(i // 2) % 4], [(0, 32, 0.8)], cutoff=cutoff, a=0.8, r=1.2)

    song = "A5/6 G5/2 F5/4 E5/4 r/4 D5/4 E5/4 F5/4  F5/6 E5/2 D5/4 C5/4 r/4 A4/4 C5/4 D5/4  C5/6 D5/2 F5/4 A5/4 r/4 G5/4 F5/4 E5/4  G5/12 E5/4 D5/8 C5/4 E5/4"

    def rise(b, n):
        d.put("fx", riser(n * 16 * d.step, 250, 8500), b, 0, 0.5)
        for i in range(8 * n, 16 * n):
            if i >= 12 * n or i % 2 == 0:
                d.put("fx", snare(220 + i, 0.04, 0.07), b, i, 0.08 + 0.35 * (i / n / 16) ** 2)

    figure(0, 16, 2200, 0.8)
    sea(0, 16, 900)
    drums(4, 20)
    figure(16, 16, 3200)
    roll(8, 20)
    sea(16, 16)
    rise(28, 4)
    drums(32, 16)
    figure(32, 16, 5200, 1)
    roll(32, 16)
    wall(32, 16)
    for b in (32, 40):
        tune(d, "lead", lead, b, song, 0.85, slides=True)
    sea(48, 16, 1800)
    for b in (48, 56):
        tune(d, "piano", piano, b, song, 0.75)
        for i in range(8):
            play(d, "piano", piano, b + i, [roots[(i // 2) % 4] + 12, roots[(i // 2) % 4] + 19], [(0, 8, 0.5), (8, 8, 0.4)])
    for i in range(16):
        d.note("choir", sing, 48 + i, 0, 15, midi(["A4", "F4", "A4", "G4"][(i // 2) % 4]), 0.5, words="uo", a=0.35, r=0.4, sway=0.01, pan=-0.4, loose=0.01)
        d.note("choir", sing, 48 + i, 0, 15, midi(["F4", "D4", "E4", "E4"][(i // 2) % 4]), 0.5, words="ua", a=0.35, r=0.4, sway=0.01, pan=0.4, loose=0.01, seed=3)
    figure(56, 8, 2600, 0.7)
    rise(60, 4)
    drums(64, 24)
    figure(64, 24, 5600, 1)
    roll(64, 24)
    wall(64, 24)
    for b in (64, 72, 80):
        tune(d, "lead", lead, b, song, 0.9, slides=True)
        if b > 64:
            tune(d, "lead", lead, b, song, 0.5, 12, slides=True, cutoff=5000)
    sea(64, 24, 2000)
    drums(88, 8)
    figure(88, 8, 2600, 0.8)
    roll(88, 4)
    for b in (4, 32, 48, 64, 80, 88):
        d.put("fx", crash(1.5), b, 0, 0.4)
    for b in (32, 64):
        d.put("fx", boom(37), b, 0, 0.9)
    for track, depth in dict(bass=0.85, wall=0.8, pad=0.75, figure=0.4, lead=0.25).items():
        d.pump(track, depth, 0.15)
    d.shape("wall", lambda x: high(shelf(x, 6000, 2), 170))
    d.shape("lead", lambda x: compress(high(x, 250), -16, 3))
    d.shape("bass", lambda x: warm(compress(x, -14, 3), 1.25))
    return d.mix(
        [
            (lambda x: rooms(x, hall(3.4, 5000, 0.03, 31)), -23.5, dict(figure=0.35, lead=0.5, piano=0.5, choir=0.8, pad=0.3, clap=0.3, wall=0.25, rim=0.4, fx=0.4)),
            (lambda x: echo(x, d.step * 3, 0.5, 5000), -25, dict(figure=0.6, lead=0.5, piano=0.3)),
        ],
        kick=-14.5, bass=-17, clap=-22, hats=-29, open=-25.5, shaker=-31, rim=-31, figure=-20.5, wall=-19, pad=-24, lead=-18, piano=-19, choir=-24, fx=-24,
    )


# ---------------------------------------------------------------- Undertow: drum and bass


def breaks(d, b, n, low_, crack, ghost, tiny, wide, more=None, energy=1.0):
    """A broken beat at full speed, with a turn at the end of every fourth bar."""
    for i in range(b, b + n):
        last = i % 4 == 3
        pattern = "X.........X....." if not last else "X.....X...X....."
        d.beat("kick", low_, i, pattern)
        d.hits += [d.time(i, k) for k, mark in enumerate(pattern) if mark != "."]
        d.beat("snare", crack, i, "....X.......X...")
        d.beat("ghost", ghost, i, ".......o.o.....o" if i % 2 else "..o....o.o......", 1, -0.1, 0.002)
        if last and i % 8 == 7:
            d.beat("ghost", ghost, i, ".............xxX", 1.3)
        d.beat("hats", tiny, i, "X.xoX.xoX.xoX.xo", energy, 0.15, 0.0015)
        d.beat("open", wide, i, "......x.......x." if i % 2 else "..............x.", 0.9, 0.2)
        if more is not None:
            d.beat("ride", more, i, "X...x...X...x...", 1, -0.3)


def black_sand():
    """Liquid drum and bass in E minor: an electric piano, a voice far away, and a bass that leans on it."""
    d = Desk(174, 128, swing=0.06, seed=7)
    chords = ["E3 B3 D4 G4", "F#3 B3 E4 A4", "G3 B3 D4 F#4", "A3 B3 D4 F#4"]
    roots = [36, 38, 28, 35]
    low_, crack, ghost = kick(56, 210, 0.013, 0.13, 0.5, 2.4), snare(205, 0.075, 0.14, 9500, 0.85, 2, 2.0), snare(240, 0.03, 0.045, 7000, 0.5)
    crack = layer(crack, clap(0.08, 1600) * 0.35)
    tiny, wide, more = hat(0.02, 8800), hat(0.11, 8000), ride(0.35)

    def keys(b, n, v=0.7):
        for i in range(0, n, 2):
            k = (i // 2) % 4
            play(d, "keys", electric_piano, b + i, chords[k], [(0, 9, v), (10, 5, v * 0.8), (22, 3, v * 0.7), (26, 6, v * 0.85)], 0.004)

    def bottom(b, n):
        for i in range(n):
            root = roots[(i // 2) % 4]
            walk(d, "bass", reese, b + i, root, [(0, 0, 6, 1), (7, 0, 2, 0.8), (10, 12 if root < 30 else 0, 3, 0.9), (14, 7 if i % 2 else 0, 2, 0.75)] if i % 2 else [(0, 0, 9, 1), (10, 0, 5.5, 0.9)], cutoff=620, cents=15)

    def air(b, n, cutoff=1500):
        for i in range(0, n, 2):
            play(d, "pad", pad, b + i, chords[(i // 2) % 4], [(0, 32, 0.8)], cutoff=cutoff, a=0.5, r=1.0)

    words = "r/4 B4/4 D5/4 E5/12 r/8  r/4 E5/4 D5/4 A4/12 r/8  r/4 G4/4 B4/4 D5/8 B4/4 A4/4 r/4  F#4/12 A4/4 B4/12 r/4"
    answer = "G5/3 F#5/3 E5/2 B4/8 r/16  A5/3 F#5/3 E5/2 D5/8 r/16  B5/3 A5/3 F#5/2 D5/8 E5/8 F#5/8  D5/6 E5/6 F#5/4 B5/16"

    def voice(b, n, v=0.8):
        for i in range(0, n, 8):
            tune(d, "voice", sing, b + i, words, v, 0, ["uo", "a", "ua", "oa", "a"], True, breath=0.09, r=0.18)

    def bells(b, n):
        for i in range(0, n, 8):
            tune(d, "bells", electric_piano, b + i, answer, 0.9, 12)

    air(0, 32, 1100)
    keys(0, 32, 0.6)
    voice(8, 8, 0.6)
    for i in range(8, 16):
        d.beat("hats", tiny, i, "X.xoX.xoX.xoX.xo", 0.6, 0.15, 0.0015)
    breaks(d, 16, 14, low_, crack, ghost, tiny, wide, None, 0.8)
    bells(16, 8)
    d.put("fx", riser(64 * d.step, 300, 9000), 28, 0, 0.5)
    for i in range(16):
        d.put("fx", crack, 31, i, 0.1 + 0.02 * i)
    breaks(d, 32, 32, low_, crack, ghost, tiny, wide)
    bottom(32, 32)
    keys(32, 32, 0.75)
    air(32, 32, 1700)
    voice(32, 32)
    bells(48, 16)
    air(64, 16, 1300)
    keys(64, 16, 0.55)
    voice(64, 16, 0.7)
    breaks(d, 72, 6, low_, crack, ghost, tiny, wide, None, 0.7)
    d.put("fx", riser(64 * d.step, 300, 9500), 76, 0, 0.55)
    for i in range(32):
        d.put("fx", crack, 78, i, 0.06 + 0.012 * i)
    breaks(d, 80, 32, low_, crack, ghost, tiny, wide, more)
    bottom(80, 32)
    keys(80, 32, 0.8)
    air(80, 32, 2000)
    voice(80, 32, 0.9)
    bells(80, 32)
    breaks(d, 112, 14, low_, crack, ghost, tiny, wide)
    bottom(112, 8)
    keys(112, 16, 0.6)
    air(112, 16, 1200)
    for b in (16, 32, 64, 80, 96, 112):
        d.put("fx", crash(1.6), b, 0, 0.45)
    for b in (32, 80):
        d.put("fx", boom(41), b, 0, 0.8)
    for track, depth in dict(bass=0.6, keys=0.25, pad=0.45).items():
        d.pump(track, depth, 0.09)
    d.shape("keys", lambda x: chorus(high(x, 130), 0.5, 0.0025, mix=0.5))
    d.shape("snare", lambda x: compress(bell(x, 210, 2), -10, 3, 0.004, 0.08))
    d.shape("voice", lambda x: high(shelf(x, 6500, 3), 280))
    return d.mix(
        [
            (lambda x: rooms(x, hall(2.8, 5600, 0.02, 33)), -23.5, dict(voice=0.9, bells=0.5, keys=0.3, pad=0.3, snare=0.12, fx=0.3)),
            (lambda x: echo(x, d.step * 6, 0.5, 3800), -25.5, dict(voice=0.9, bells=0.5)),
        ],
        kick=-16.5, snare=-16, ghost=-26, hats=-25, open=-27.5, ride=-28, bass=-15, keys=-20, pad=-23, voice=-21.5, bells=-22, fx=-24,
    )


def cinder():
    """Hard drum and bass in F minor for hard driving: a bass that snarls, and answers itself."""
    d = Desk(174, 128, swing=0.0, seed=9)
    low_, crack, ghost = kick(52, 260, 0.012, 0.14, 0.7, 3.2), snare(188, 0.09, 0.16, 11000, 1.0, 2, 2.8), snare(230, 0.03, 0.04, 8000, 0.5)
    crack = layer(crack, clap(0.07, 1800) * 0.45)
    tiny, wide, more = hat(0.018, 9000, 4, 0.8), hat(0.1, 8200, 4, 0.8), ride(0.28)
    beat = 60 / 174
    F = 29

    def snarl(bar, step, length, interval, rate, vowel=(420, 1900), bite=3.0, v=1.0, track="growl"):
        """`rate` is how often the mouth opens in a beat."""
        d.note(track, growl, bar, step, length, F + interval, v, rate=round(rate / beat, 3), vowel=vowel, bite=bite)

    def riff(b, n, wild=False):
        for i in range(0, n, 4):
            snarl(b + i, 0, 3.6, 0, 1)
            snarl(b + i, 6, 1.8, 0, 2, (600, 2600), 4)
            snarl(b + i, 8, 3.6, 3, 1.5)
            snarl(b + i, 14, 1.8, 12, 2, (700, 2900), 4)
            snarl(b + i + 1, 0, 2.8, 0, 2)
            snarl(b + i + 1, 3, 2.8, 0, 3, (520, 2300))
            snarl(b + i + 1, 6, 5.6, -2, 4, (380, 2500), 4)
            snarl(b + i + 1, 13, 2.8, -4, 1)
            snarl(b + i + 2, 0, 3.6, 0, 1)
            snarl(b + i + 2, 6, 1.8, 0, 2, (600, 2600), 4)
            snarl(b + i + 2, 8, 1.8, 3, 2)
            snarl(b + i + 2, 10, 1.8, 5, 2)
            snarl(b + i + 2, 12, 3.6, 6, 3, (700, 3100), 5)
            if wild:
                for k, interval in enumerate((12, 10, 6, 5, 3, 0, 3, -2)):
                    snarl(b + i + 3, k * 2, 1.7, interval, 2, (500 + k * 60, 2800), 4.5)
            else:
                snarl(b + i + 3, 0, 7.6, 0, 6, (450, 2700), 5)
                snarl(b + i + 3, 8, 7.6, -5, 1, (350, 1500), 3)

    def pulse(b, n, cutoff=700):
        for i in range(n):
            root = F + 12 + [0, 0, -4, -2][(i // 4) % 4]
            walk(d, "pulse", deep, b + i, root, [(s, 0 if s % 8 != 6 else 12, 0.9, 0.9 if s % 4 == 0 else 0.6) for s in range(0, 16)], cutoff=round(cutoff * (1 + i / n)), res=0.45, punch=0.05, sub=0.2)

    dark = ["F3 C4 Ab4", "F3 C4 Ab4", "Db3 Ab3 F4", "Eb3 Bb3 G4"]

    def sky(b, n, v=0.7):
        for i in range(0, n, 4):
            play(d, "strings", strings, b + i, dark[(i // 4) % 4], [(0, 63, v)], 0.004, a=0.8, r=0.6, bright=3000)

    def shout(b, n):
        for i in range(0, n, 4):
            for step, names in ((0, "F4 Ab4 C5"), (22, "F4 Ab4 C5"), (28, "Eb4 G4 Bb4")):
                play(d, "stabs", stab, b + i + step // 16, names, [(step % 16, 2.4, 1)], 0.001, bright=8000, dark=700, fall=0.1, voices=7, cents=22)

    motif = "F5/4 Ab5/4 G5/4 C5/12 r/8  F5/4 Ab5/4 Bb5/4 B5/8 C6/12  Db6/6 C6/6 Ab5/4 F5/16  Eb5/8 G5/8 C6/8 B5/8"

    def alarm(b, n, v=0.8):
        for i in range(0, n, 8):
            tune(d, "lead", lead, b + i, motif, v, 0, None, True, cutoff=4200, wide=14)

    sky(0, 32)
    pulse(0, 30, 420)
    alarm(8, 8, 0.5)
    for i in range(8, 16):
        d.beat("hats", tiny, i, "X.xoX.xoX.xoX.xo", 0.6, 0.15)
    breaks(d, 16, 14, low_, crack, ghost, tiny, wide, None, 0.8)
    alarm(16, 16, 0.7)
    d.put("fx", riser(96 * d.step, 250, 10000), 26, 0, 0.6)
    for i in range(32):
        d.put("fx", crack, 30, i, 0.05 + 0.014 * i)
    breaks(d, 32, 32, low_, crack, ghost, tiny, wide)
    riff(32, 16)
    riff(48, 16, True)
    shout(40, 24)
    sky(64, 16, 0.8)
    alarm(64, 16, 0.6)
    pulse(64, 14, 380)
    breaks(d, 72, 6, low_, crack, ghost, tiny, wide, None, 0.7)
    d.put("fx", riser(96 * d.step, 250, 10500), 74, 0, 0.6)
    for i in range(32):
        d.put("fx", crack, 78, i, 0.05 + 0.014 * i)
    breaks(d, 80, 40, low_, crack, ghost, tiny, wide, more)
    riff(80, 16, True)
    riff(96, 24, True)
    shout(80, 40)
    alarm(96, 24, 0.75)
    breaks(d, 120, 7, low_, crack, ghost, tiny, wide)
    pulse(120, 8, 500)
    for b in (16, 32, 48, 64, 80, 96, 120):
        d.put("fx", crash(1.4), b, 0, 0.5)
    for b in (32, 80):
        d.put("fx", boom(43.6), b, 0, 1)
    for track, depth in dict(growl=0.55, pulse=0.5, strings=0.35, stabs=0.3).items():
        d.pump(track, depth, 0.08)
    d.shape("growl", lambda x: widen(chorus(warm(compress(x, -14, 4), 1.5), 0.9, 0.0008, 0.004, 0.25), 1.2))
    d.shape("snare", lambda x: compress(bell(x, 190, 2.5), -10, 4, 0.004, 0.07))
    return d.mix(
        [
            (lambda x: rooms(x, hall(1.9, 6000, 0.012, 35)), -24.5, dict(lead=0.6, stabs=0.45, strings=0.35, snare=0.16, fx=0.4)),
            (lambda x: echo(x, d.step * 3, 0.45, 4500), -27, dict(lead=0.7, stabs=0.4)),
        ],
        kick=-15.5, snare=-15, ghost=-26, hats=-25, open=-27.5, ride=-28, growl=-14, pulse=-20, strings=-22, stabs=-22, lead=-21, fx=-23,
    )


# ---------------------------------------------------------------- Night Shift: synthwave


def gated(x, last=0.26):
    """A snare in a huge hall, with the door slammed on its echo."""
    wet = rooms(np.pad(spread(x), ((0, count(0.5)), (0, 0))), hall(2.6, 7000, 0.004, 40), (250, 9000))
    t = seconds(len(wet))
    dry = np.pad(spread(x), ((0, count(0.5)), (0, 0)))
    return dry + wet * (np.abs(x).max() / np.abs(wet).max()) * 0.8 * np.where(t < last, 1, np.exp(-(t - last) / 0.012))[:, None]


def mile_marker():
    """An empty highway at night in A minor, 1985 as it never was."""
    d = Desk(104, 80, seed=11)
    verse, chorus_ = [["A3 C4 E4", "F3 A3 C4", "G3 C4 E4", "G3 B3 D4"], [33, 29, 36, 31]], [["A3 C4 F4", "B3 D4 G4", "C4 E4 A4", "C4 E4 G4", "A3 C4 F4", "B3 D4 G4", "B3 E4 G4", "C4 E4 A4"], [29, 31, 33, 36, 29, 31, 28, 33]]
    low_, crack, tiny, wide = kick(50, 150, 0.025, 0.2, 0.5), gated(snare(180, 0.1, 0.16, 8000, 0.9)), hat(0.03, 8000), hat(0.2, 7500)

    def drums(b, n, fills=True):
        for i in range(b, b + n):
            pattern = "X.......X.X....." if i % 2 else "X.......X......."
            four(d, i, 1, low_, pattern)
            d.beat("snare", crack, i, "....X.......X...")
            d.beat("hats", tiny, i, "X.x.X.x.X.x.X.x.", 0.9, 0.2, 0.001)
            d.beat("open", wide, i, "..............X.", 0.8, 0.2)
            if fills and (i - b) % 8 == 7:
                for k, f in enumerate((200, 200, 160, 160, 120, 120, 90, 90)):
                    d.put("toms", tom(f, 0.2), i, 8 + k, 0.75 if k % 2 else 1, 0.5 - k * 0.13)

    def run(b, n, part, v=1.0):
        names, roots = part
        for i in range(n):
            root = roots[i % len(roots)]
            walk(d, "bass", deep, b + i, root, [(s, 12 if s in (3, 6, 11, 14) else 0, 0.85, (1 if s % 4 == 0 else 0.72) * v) for s in range(16)], cutoff=1300, res=0.3, punch=0.06, sub=0.45)

    def glow(b, n, part, cutoff=1600):
        for i in range(n):
            play(d, "pad", pad, b + i, part[0][i % len(part[0])], [(0, 15.6, 0.85)], cutoff=cutoff, a=0.12, r=0.5, cents=11)

    def sparks(b, n, part, v=0.7):
        for i in range(n):
            notes = chord(part[0][i % len(part[0])])
            steps = [notes[0], notes[1], notes[2], notes[0] + 12, notes[2], notes[1] + 12, notes[2], notes[0] + 12] * 2
            for s, note in enumerate(steps):
                d.note("arp", pluck, b + i, s, 0.9, note + 12, round(v * (1 if s % 4 == 0 else 0.7), 2), 1, 0.45 if s % 2 else -0.45, bright=4200, fall=0.06, res=0.3)

    def brass(b, n, part):
        for i in range(n):
            play(d, "brass", stab, b + i, part[0][i % len(part[0])], [(0, 3, 0.9), (6, 2, 0.75), (10, 4, 0.85)], 0.002, bright=3600, dark=700, fall=0.3, voices=5, cents=10)

    first = "E5/6 D5/2 C5/4 A4/4  C5/6 A4/2 C5/4 F5/4  E5/10 D5/2 C5/4  D5/12 r/4  E5/6 D5/2 C5/4 E5/4  F5/6 E5/2 C5/4 A4/4  G4/8 C5/4 E5/4  D5/12 r/4"
    second = "A5/8 C6/4 A5/4  B5/8 G5/4 D5/4  E5/4 A5/8 C6/4  B5/4 G5/8 E5/4  A5/6 G5/2 F5/4 C5/4  D5/6 G5/6 B5/4  B5/8 G5/4 E5/4  A5/14 r/2"
    glow(0, 8, verse, 900)
    run(0, 24, verse, 0.9)
    sparks(4, 20, verse, 0.6)
    drums(8, 16)
    glow(8, 16, verse)
    tune(d, "lead", lead, 8, first, 0.8, 0, None, True, cutoff=2600)
    tune(d, "lead", lead, 16, first, 0.85, 0, None, True, cutoff=3000)
    drums(24, 16)
    run(24, 16, chorus_)
    glow(24, 16, chorus_, 2200)
    sparks(24, 16, chorus_, 0.8)
    brass(24, 16, chorus_)
    for b in (24, 32):
        tune(d, "lead", lead, b, second, 0.9, 0, None, True, cutoff=3800)
    glow(40, 12, verse, 1300)
    sparks(40, 12, verse, 0.6)
    tune(d, "bells", electric_piano, 40, first, 0.9, 12)
    run(44, 8, verse, 0.7)
    d.put("fx", riser(64 * d.step, 300, 7000), 48, 0, 0.4)
    for k in range(16):
        d.put("toms", tom(210 - k * 8, 0.18), 51, k, 0.5 + 0.03 * k, 0.6 - k * 0.08)
    drums(52, 24)
    run(52, 24, chorus_)
    glow(52, 24, chorus_, 2400)
    sparks(52, 24, chorus_, 0.85)
    brass(52, 24, chorus_)
    for b in (52, 60, 68):
        tune(d, "lead", lead, b, second, 0.95, 0, None, True, cutoff=4200)
        if b > 52:
            tune(d, "lead", lead, b, second, 0.5, -12, None, True, cutoff=2500)
    glow(76, 4, verse, 1000)
    sparks(76, 4, verse, 0.5)
    for b in (8, 24, 40, 52, 68, 76):
        d.put("fx", crash(1.7), b, 0, 0.45)
    for track, depth in dict(bass=0.55, pad=0.35, brass=0.3).items():
        d.pump(track, depth, 0.13)
    d.shape("pad", lambda x: chorus(x, 0.8, 0.003, mix=0.6))
    d.shape("lead", lambda x: compress(high(x, 220), -16, 3))
    d.shape("bass", lambda x: warm(compress(x, -14, 3), 1.2))
    return d.mix(
        [
            (lambda x: rooms(x, hall(2.6, 5500, 0.03, 41)), -23, dict(lead=0.55, pad=0.35, brass=0.3, arp=0.35, bells=0.6, toms=0.3, fx=0.3)),
            (lambda x: echo(x, d.step * 3, 0.45, 4000), -25, dict(lead=0.55, arp=0.35, bells=0.5)),
        ],
        kick=-16, snare=-16.5, hats=-27, open=-28, toms=-23, bass=-16.5, pad=-21.5, arp=-23, brass=-21, lead=-17, bells=-20, fx=-25,
    )


def last_ferry():
    """Slow and wide, in D minor and F: harbor lights that get smaller."""
    d = Desk(88, 64, seed=13)
    chords = ["D4 F4 A4 C5", "E4 G4 A4 D5", "C4 E4 G4 B4", "C4 E4 F4 A4"]
    other = ["D4 F4 G4 Bb4", "C4 F4 A4 C5", "D4 F4 A4 C5", "C4 E4 G4 Bb4"]
    roots, others = [34, 36, 33, 38], [31, 29, 34, 36]
    low_, crack, tiny = kick(46, 120, 0.03, 0.26, 0.3), gated(snare(170, 0.11, 0.2, 6500, 0.8), 0.34), hat(0.028, 7600)

    def part(b, n, names, lows, beat=True, v=0.8, cutoff=1500):
        for i in range(n):
            k = i % 4
            play(d, "pad", pad, b + i, names[k], [(0, 15.8, v)], cutoff=cutoff, a=0.35, r=0.9, cents=12)
            notes = chord(names[k])
            for s in range(16):
                d.note("arp", electric_piano, b + i, s, 2, notes[(s * 3) % 4] + (12 if s % 8 > 3 else 0), round(0.62 if s % 4 else 0.8, 2), 1, 0.5 * np.sin(s), 0.003)
            if beat:
                four(d, b + i, 1, low_, "X......x..X....." if k % 2 else "X......x........")
                d.beat("snare", crack, b + i, "........X.......")
                d.beat("hats", tiny, b + i, "x.x.x.x.x.x.x.xo", 1, 0.25, 0.002)
                walk(d, "bass", deep, b + i, lows[k], [(0, 0, 6, 1), (7, 0, 1.5, 0.7), (10, 12, 1.5, 0.7), (12, 7, 1.5, 0.65), (14, 0, 1.8, 0.8)], cutoff=700, res=0.2, punch=0.15)

    one = "F5/6 E5/2 D5/8  E5/6 G5/2 D5/8  E5/6 D5/2 C5/4 B4/4  A4/14 r/2  F5/6 G5/2 A5/8  G5/6 E5/2 D5/8  E5/4 D5/4 C5/4 B4/4  C5/14 r/2"
    two = "G5/6 F5/2 D5/4 Bb4/4  A5/6 G5/2 F5/4 C5/4  D5/6 F5/2 A5/8  G5/6 E5/2 C5/8  Bb5/6 A5/2 G5/4 D5/4  C6/6 A5/2 F5/4 A5/4  D5/4 F5/4 A5/4 C6/4  G5/12 E5/4"
    part(0, 8, chords, roots, False, 0.7, 1000)
    part(8, 16, chords, roots)
    tune(d, "lead", lead, 8, one, 0.75, 0, None, True, cutoff=2200, a=0.03, r=0.25)
    tune(d, "lead", lead, 16, one, 0.8, 0, None, True, cutoff=2600, a=0.03, r=0.25)
    part(24, 16, other, others, True, 0.85, 2000)
    for b in (24, 32):
        tune(d, "voice", sing, b, two, 0.8, 0, ["ua", "a", "oa", "o"], True, breath=0.1, r=0.25)
        tune(d, "lead", lead, b, two, 0.8, 0, None, True, cutoff=2400, a=0.03, r=0.25)
    part(40, 8, chords, roots, False, 0.7, 1200)
    tune(d, "lead", lead, 40, one, 0.6, 0, None, True, cutoff=1800, a=0.05, r=0.3)
    part(48, 12, other, others, True, 0.9, 2300)
    tune(d, "voice", sing, 48, two, 0.85, 0, ["ua", "a", "oa", "o"], True, breath=0.1, r=0.25)
    tune(d, "lead", lead, 48, two, 0.85, 0, None, True, cutoff=2900, a=0.03, r=0.25)
    tune(d, "lead", lead, 48, two, 0.45, -12, None, True, cutoff=2400, a=0.03, r=0.25)
    part(60, 4, chords, roots, False, 0.6, 900)
    for b in (8, 24, 40, 48, 60):
        d.put("fx", crash(2.2), b, 0, 0.35)
    for track, depth in dict(bass=0.35, pad=0.25).items():
        d.pump(track, depth, 0.18)
    d.shape("pad", lambda x: chorus(x, 0.5, 0.0035, mix=0.65))
    d.shape("arp", lambda x: chorus(high(x, 250), 0.9, 0.0015, mix=0.4))
    return d.mix(
        [
            (lambda x: rooms(x, hall(4.2, 4800, 0.035, 43)), -21.5, dict(lead=0.7, voice=0.9, pad=0.4, arp=0.45, fx=0.4)),
            (lambda x: echo(x, d.step * 3, 0.5, 3600), -24, dict(lead=0.6, voice=0.6, arp=0.35)),
        ],
        kick=-17, snare=-17, hats=-28, bass=-17, pad=-20, arp=-22.5, lead=-18, voice=-21, fx=-26,
    )


# ---------------------------------------------------------------- Low Tide: slow


def low_tide():
    """A lazy beat in C, an electric piano with a cold, and waves between the bars."""
    d = Desk(80, 56, swing=0.3, seed=15)
    a = ["F3 A3 C4 E4", "F3 A3 B3 E4", "E3 G3 B3 D4", "G3 Bb3 C#4 F4"]
    b_ = ["A3 C4 E4 G4", "G3 B3 D4 E4", "F3 A3 C4 E4", "E3 G3 B3 D4"]
    ra, rb = [38, 31, 36, 33], [29, 28, 38, 36]
    low_, crack, tiny = low(kick(54, 90, 0.02, 0.16, 0.12, 1.6), 2800), low(snare(185, 0.06, 0.09, 4200, 0.9, 2, 1.8), 5200), low(hat(0.03, 6500, 4, 0.2), 8500)

    def beat(b, n):
        for i in range(b, b + n):
            d.beat("kick", low_, i, "X......o.xX....." if i % 2 else "X.....x...X..o..", 1, 0, 0.004)
            d.hits += [d.time(i, 0), d.time(i, 10)]
            d.beat("snare", crack, i, "....X.......X..." if i % 4 != 3 else "....X..o....X.o.", 1, 0, 0.006)
            d.beat("hats", tiny, i, "x.xox.x.x.xox.xo", 1, 0.2, 0.006)
            d.beat("rim", rim(), i, "..........o....." if i % 2 else ".......o........", 0.9, -0.4, 0.005)

    def keys(b, n, names, lows, bass=True, v=0.6):
        for i in range(n):
            k = i % 4
            play(d, "keys", electric_piano, b + i, names[k], [(0, 6, v), (7, 3, v * 0.75), (10, 5, v * 0.9)] if i % 2 else [(0, 9, v), (10, 2, v * 0.7), (13, 3, v * 0.8)], 0.008, 0.012)
            if bass:
                follow = lows[(k + 1) % 4] - lows[k]
                walk(d, "bass", deep, b + i, lows[k], [(0, 0, 5, 0.95), (6, 0, 1, 0.6), (7, 7, 2, 0.75), (10, 12, 2, 0.8), (13, 7, 1, 0.6), (14, follow + (1 if follow < 0 else -1), 1.6, 0.7)], cutoff=420, res=0.1, punch=0.1, sub=0.8)

    def sea(b, n):
        rng = np.random.default_rng(8)
        for i in range(0, n, 3):
            long = count(3 * 16 * d.step)
            t = np.linspace(0, 1, long)
            x = np.stack([noise(long, 60 + i), noise(long, 90 + i)], 1)
            d.put("sea", low(x, 500 + 3800 * np.sin(np.pi * t) ** 3) * (np.sin(np.pi * t) ** 2)[:, None], b + i, rng.uniform(0, 3), 0.5)

    one = "r/2 E5/2 G5/2 E5/2 D5/2 C5/6  r/2 B4/2 D5/2 A4/10  r/2 G4/2 B4/2 D5/2 E5/8  r/4 F5/3 E5/3 C#5/6"
    two = "G5/3 E5/3 C5/2 A4/8  r/2 B4/2 D5/2 G5/4 E5/6  F5/3 E5/3 C5/2 A4/8  r/2 G4/2 B4/2 D5/2 E5/8"
    sea(0, 54)
    keys(0, 4, a, ra, False, 0.5)
    beat(4, 48)
    keys(4, 20, a, ra)
    for b in (8, 16):
        tune(d, "strings", string, b, one, 0.8, loose=0.01, last=3, bright=0.7)
    tune(d, "strings", string, 20, one, 0.7, loose=0.01, last=3, bright=0.7)
    keys(24, 8, b_, rb)
    for b in (24, 28):
        tune(d, "voice", sing, b, two, 0.6, 0, ["u", "uo", "o", "u"], True, breath=0.16, r=0.2, loose=0.01)
    keys(32, 12, a, ra)
    for b in (36, 40):
        tune(d, "bells", electric_piano, b, one, 0.8, 12, loose=0.01)
    keys(44, 8, b_, rb)
    for b in (44, 48):
        tune(d, "voice", sing, b, two, 0.65, 0, ["u", "uo", "o", "u"], True, breath=0.16, r=0.2, loose=0.01)
        tune(d, "strings", string, b, two, 0.5, loose=0.012, last=3, bright=0.7)
    keys(52, 4, a, ra, False, 0.5)
    rng = np.random.default_rng(3)
    dust = np.zeros(d.n)
    dust[rng.integers(0, d.n, 1500)] = rng.normal(0, 1, 1500) ** 3
    d.put("dust", band(dust, 3200, 0.8) + low(noise(d.n, 5), 900) * 0.012, 0, 0, 1)
    for track, depth in dict(keys=0.3, bass=0.3, sea=0.25).items():
        d.pump(track, depth, 0.16)
    d.shape("keys", lambda x: low(tape(chorus(x, 0.6, 0.002, mix=0.4)), 3600))
    d.shape("strings", lambda x: low(high(x, 200), 4200))
    return d.mix(
        [
            (lambda x: rooms(x, hall(1.8, 3800, 0.02, 47)), -24, dict(keys=0.3, strings=0.5, voice=0.8, bells=0.5, snare=0.25, rim=0.5)),
            (lambda x: echo(x, d.step * 6, 0.4, 2600), -27, dict(strings=0.5, voice=0.5, bells=0.5)),
        ],
        kick=-16.5, snare=-18.5, hats=-27.5, rim=-31, bass=-16.5, keys=-17, strings=-21, voice=-21, bells=-23, sea=-29, dust=-36,
    )


def windmills():
    """Plucked strings in G that turn like the mills on the ridge, and a soft beat under them."""
    d = Desk(96, 68, swing=0.08, seed=17)
    chords = [["G3", "D4", "A4", "B4", "F#5"], ["E3", "B3", "G4", "B4", "F#5"], ["C4", "G4", "B4", "D5", "E5"], ["D4", "A4", "E5", "F#5", "A5"]]
    roots = [31, 28, 36, 38]
    order = [0, 1, 3, 2, 4, 2, 3, 1, 0, 2, 3, 4, 2, 3, 1, 2]
    low_, tiny = kick(50, 90, 0.025, 0.2, 0.1, 1.5), hat(0.022, 7800, 4, 0.2)
    snap = snare(230, 0.035, 0.06, 6000, 0.5)

    def turn(b, n, v=0.75):
        for i in range(n):
            notes = [midi(name) for name in chords[(i // 2) % 4]]
            for s, which in enumerate(order):
                d.note("harp", string, b + i, s, 3.5, notes[which], round(v * (1 if s % 4 == 0 else 0.75), 2), 1, [-0.5, 0.5, -0.2, 0.2, 0][which], 0.004, last=2.8, bright=0.8)

    def ground(b, n):
        for i in range(n):
            walk(d, "bass", deep, b + i, roots[(i // 2) % 4], [(0, 0, 7, 0.9), (8, 0, 3, 0.7), (11, 7, 2, 0.6), (14, 12, 2, 0.65)], cutoff=450, res=0.1, sub=0.8)

    def beat(b, n):
        for i in range(b, b + n):
            four(d, i, 1, low_, "X.....x...x....." if i % 2 else "X.....x.........")
            d.beat("snap", snap, i, "....X.......X...", 1, 0.05, 0.003)
            d.beat("hats", tiny, i, "xoxoxoxoxoxoxoxo", 1, 0.25, 0.003)
            d.beat("shaker", shaker(0.7), i, "..x...x...x...x.", 1, -0.3, 0.003)

    def wind(b, n, v=0.7):
        for i in range(0, n, 2):
            names = " ".join(chords[(i // 2) % 4][1:4])
            play(d, "bows", strings, b + i, names, [(0, 31, v)], 0.01, a=0.7, r=0.8, bright=2600)

    one = "D5/6 E5/2 F#5/8 A5/12 F#5/4  B5/8 A5/4 F#5/4 E5/12 D5/4  E5/6 F#5/2 G5/8 B5/8 A5/8  F#5/16 E5/8 A4/8"
    turn(0, 68, 0.75)
    wind(8, 56, 0.6)
    ground(8, 52)
    beat(12, 20)
    tune(d, "flute", lead, 16, one, 0.7, 0, None, True, shape="triangle", cutoff=3000, a=0.05, r=0.2, wide=4)
    tune(d, "flute", lead, 24, one, 0.75, 0, None, True, shape="triangle", cutoff=3000, a=0.05, r=0.2, wide=4)
    tune(d, "voice", sing, 32, one, 0.7, 0, ["o", "uo", "a", "oa"], True, breath=0.12, r=0.3, a=0.06)
    beat(40, 20)
    tune(d, "flute", lead, 40, one, 0.7, 0, None, True, shape="triangle", cutoff=3200, a=0.05, r=0.2, wide=4)
    tune(d, "voice", sing, 40, one, 0.75, 0, ["o", "uo", "a", "oa"], True, breath=0.12, r=0.3, a=0.06)
    tune(d, "flute", lead, 48, one, 0.8, 0, None, True, shape="triangle", cutoff=3400, a=0.05, r=0.2, wide=4)
    tune(d, "voice", sing, 48, one, 0.6, -12, ["o", "uo", "a", "oa"], True, size=0.85, breath=0.1, r=0.3, a=0.06)
    for b in (12, 40, 48):
        d.put("fx", crash(2.4), b, 0, 0.3)
    for track, depth in dict(bass=0.35, bows=0.25).items():
        d.pump(track, depth, 0.16)
    return d.mix(
        [
            (lambda x: rooms(x, hall(3.2, 5000, 0.03, 51)), -22, dict(harp=0.45, flute=0.6, voice=0.9, bows=0.4, snap=0.3, fx=0.4)),
            (lambda x: echo(x, d.step * 6, 0.4, 3400), -25.5, dict(harp=0.35, flute=0.5, voice=0.5)),
        ],
        kick=-18, snap=-22, hats=-29, shaker=-31, bass=-17.5, harp=-17, bows=-21.5, flute=-19, voice=-22, fx=-28,
    )


SONGS = {
    "salt-and-gold": salt_and_gold,
    "open-water": open_water,
    "black-sand": black_sand,
    "cinder": cinder,
    "mile-marker": mile_marker,
    "last-ferry": last_ferry,
    "low-tide": low_tide,
    "windmills": windmills,
}


def write(name, x, bits="-q:a 5"):
    """Encodes a finished song."""
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}.mp3"
    raw = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-", "-map_metadata", "-1", "-c:a", "libmp3lame", *bits.split(), str(path)], input=raw, check=True)
    return path


def main():
    for name in sys.argv[1:] or SONGS:
        mix = SONGS[name]()
        before = spectrum(mix)
        x, off = master(mix)
        # A breath of silence at the end, and no click at the start.
        x[-count(0.5) :] *= np.linspace(1, 0, count(0.5))[:, None]
        path = write(name, x)
        s = spectrum(x)
        side = ((x[:, 0] - x[:, 1]) ** 2).mean() / ((x[:, 0] + x[:, 1]) ** 2).mean()
        crest = 20 * np.log10(np.abs(x).max() / np.sqrt((x**2).mean()))
        print(f"{name:14s} {len(x) / RATE:6.1f} s {path.stat().st_size / 1e6:4.1f} MB  {loudness(x):6.1f} LUFS  peak {20 * np.log10(np.abs(x).max()):5.1f} dB  crest {crest:4.1f}  sides {10 * np.log10(side):5.1f} dB")
        part = count(8)
        print("   every 8 s", " ".join(f"{loudness(x[i : i + part]):.0f}" for i in range(0, len(x) - part, part)))
        print("   octaves", " ".join(f"{b}:{v:+.1f}" for b, v in zip(BANDS, s - s.max())))
        print("   changed", " ".join(f"{v:+.1f}" for v in off), "| before", " ".join(f"{v:+.1f}" for v in before - before.max()), flush=True)


if __name__ == "__main__":
    main()
