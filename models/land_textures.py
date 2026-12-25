"""Generates the materials of the island's ground into public/textures.

    pip install numpy scipy pillow
    python models/land_textures.py

Seven square textures that tile, stacked on top of each other in one tall picture for color and one for shape: slope in
red and green, height in blue. Everything is computed from scratch, so there is nothing to license.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

sys.path.insert(0, str(Path(__file__).parent))
from textures import OUT, cells, fractal_noise, normals, smoothstep, srgb  # noqa: E402

SIZE = 1024


def grain(rng, strength, low=200):
    return 1 + strength * fractal_noise(SIZE, rng, 0.35, low=low)


def shade(color, height, tight=5, strength=20.0, lo=0.4, hi=1.3):
    """Hollows see less of the sky than tips do."""
    depth = height - gaussian_filter(height, tight, mode="wrap")
    return color * np.clip(1 + depth * strength, lo, hi)[..., None]


def strokes(height, color, rng, meters, count, length, spread, lift, tint, bend=0.8, wide=1, droop=0.35, where=None):
    """Draws thin curved things, lowest first: blades of grass, needles, twigs."""
    root = rng.random((count, 2)) * SIZE
    if where is not None:
        at = root.astype(int)
        root = root[rng.random(count) < where[at[:, 1], at[:, 0]]]
    n, points = len(root), 26
    t = np.linspace(0, 1, points)
    angle = rng.uniform(0, 2 * np.pi, n)
    long = np.clip(rng.lognormal(np.log(length), spread, n), length * 0.4, length * 2.4) * SIZE / meters
    heading = angle[:, None] + rng.normal(0, bend, n)[:, None] * t
    x = root[:, :1] + np.cumsum(np.cos(heading) * long[:, None] / points, 1)
    y = root[:, 1:] + np.cumsum(np.sin(heading) * long[:, None] / points, 1)
    top = rng.uniform(lift * 0.4, lift, n)[:, None]
    z = top * np.sin(np.pi * np.clip(t * (1 - droop) + 0.08, 0, 1)) + rng.normal(0, lift * 0.06, (n, 1))
    tints = tint(rng, n)
    order = np.argsort(top[:, 0])
    flat_h, flat_c = height.ravel(), color.reshape(-1, 3)
    for o in range(wide):
        px = ((y[order].astype(int) + (o // 2)) % SIZE) * SIZE + (x[order].astype(int) + (o + 1) // 2) % SIZE
        level, pixel = z[order].ravel(), px.ravel()
        value = ((0.5 + 0.6 * t)[None, :, None] * tints[order][:, None, :]).reshape(-1, 3)
        rank = np.argsort(level, kind="stable")
        higher = level[rank] > flat_h[pixel[rank]]
        flat_h[pixel[rank][higher]] = level[rank][higher]
        flat_c[pixel[rank][higher]] = value[higher]


def mix_tints(parts, noise=0.2):
    colors = np.array([p[1] for p in parts])
    odds = np.array([p[0] for p in parts], float)

    def pick(rng, n):
        chosen = colors[rng.choice(len(parts), n, p=odds / odds.sum())]
        return chosen * rng.lognormal(0, noise, n)[:, None]

    return pick


def lush(meters=4.0):
    rng = np.random.default_rng(31)
    clump = fractal_noise(SIZE, rng, 1.2, low=10, high=200)
    height = 0.006 * clump
    color = np.array([0.05, 0.043, 0.026]) * grain(rng, 0.3)[..., None]
    where = 0.6 + 0.4 * smoothstep(-0.6, 0.3, clump)
    green = mix_tints([(5, [0.05, 0.105, 0.02]), (4, [0.075, 0.135, 0.026]), (2, [0.105, 0.15, 0.04]), (1, [0.17, 0.16, 0.07])], 0.22)
    strokes(height, color, rng, meters, 260_000, 0.075, 0.35, 0.05, green, 0.8, 2, where=where)
    # Clover and other small round leaves in patches.
    near, _, index, _, count = cells(SIZE, meters, 0.035, rng)
    leaf = (rng.random(count) < 0.14)[index] * smoothstep(0.013, 0.009, near) * smoothstep(-0.1, 0.3, fractal_noise(SIZE, rng, 1.2, low=3, high=40))
    tone = rng.uniform(0.8, 1.25, count)[index]
    color = color * (1 - leaf[..., None]) + leaf[..., None] * np.array([0.045, 0.115, 0.03]) * tone[..., None]
    height = height * (1 - leaf) + leaf * 0.045
    return shade(color, gaussian_filter(height, 0.7, mode="wrap")), gaussian_filter(height, 1.1, mode="wrap") * 0.4, meters


def dry(meters=4.0):
    rng = np.random.default_rng(32)
    clump = fractal_noise(SIZE, rng, 1.2, low=9, high=200)
    height = 0.006 * clump
    color = np.array([0.125, 0.092, 0.058]) * grain(rng, 0.3)[..., None]
    where = 0.35 + 0.6 * smoothstep(-0.7, 0.25, clump)
    straw = mix_tints([(5, [0.33, 0.25, 0.115]), (4, [0.25, 0.185, 0.085]), (2, [0.4, 0.32, 0.17]), (2, [0.13, 0.14, 0.05])], 0.24)
    strokes(height, color, rng, meters, 215_000, 0.085, 0.4, 0.05, straw, 0.9, 2, where=where)
    return shade(color, gaussian_filter(height, 0.7, mode="wrap")), gaussian_filter(height, 1.1, mode="wrap") * 0.4, meters


def litter(meters=4.0):
    """The floor of a forest: dark soil under needles, fallen leaves and twigs."""
    rng = np.random.default_rng(33)
    lumps = fractal_noise(SIZE, rng, 1.6, low=3, high=120)
    height = 0.012 * lumps
    color = np.array([0.05, 0.034, 0.021]) * (grain(rng, 0.35) * (1 + 0.3 * lumps))[..., None]
    needles = mix_tints([(5, [0.16, 0.085, 0.036]), (3, [0.1, 0.056, 0.027]), (2, [0.22, 0.13, 0.06]), (1, [0.06, 0.075, 0.025])], 0.25)
    strokes(height, color, rng, meters, 90_000, 0.07, 0.25, 0.014, needles, 0.25, 1)
    for spacing, share in ((0.09, 0.42), (0.07, 0.38)):
        near, second, index, offset, count = cells(SIZE, meters, spacing, rng)
        turn, long = rng.uniform(0, 2 * np.pi, count)[index], rng.uniform(0.022, 0.042, count)[index]
        a = offset[..., 0] * np.cos(turn) + offset[..., 1] * np.sin(turn)
        b = -offset[..., 0] * np.sin(turn) + offset[..., 1] * np.cos(turn)
        shape = np.abs(b) / (0.42 * long) + (a / long) ** 2
        leaf = (rng.random(count) < share)[index] * smoothstep(1.0, 0.86, shape) * (second > near)
        tint = np.array([[0.2, 0.1, 0.035], [0.26, 0.155, 0.055], [0.13, 0.066, 0.03], [0.09, 0.095, 0.03]])[rng.integers(0, 4, count)]
        tint = tint * rng.lognormal(0, 0.22, count)[:, None]
        vein = 1 + 0.35 * smoothstep(0.0022, 0.0008, np.abs(b)) - 0.2 * smoothstep(0.0, 1.0, shape)
        color = color * (1 - leaf[..., None]) + leaf[..., None] * tint[index] * vein[..., None]
        curl = 0.012 + 0.35 * np.abs(b) + rng.uniform(0, 0.012, count)[index]
        height = height * (1 - leaf) + leaf * (height * 0.3 + curl)
    twigs = mix_tints([(3, [0.1, 0.074, 0.05]), (2, [0.16, 0.13, 0.1])], 0.2)
    strokes(height, color, rng, meters, 420, 0.24, 0.45, 0.03, twigs, 0.25, 4, droop=0.0)
    return shade(color, gaussian_filter(height, 0.8, mode="wrap"), 6, 26), gaussian_filter(height, 1.2, mode="wrap") * 0.55, meters


def warp(field, dx, dy):
    y, x = np.meshgrid(np.arange(SIZE), np.arange(SIZE), indexing="ij")
    return map_coordinates(field, [y + dy, x + dx], order=1, mode="wrap")


def basalt(meters=8.0):
    """Old lava on a cliff: beds stacked on each other, broken by joints, weathered and spotted with lichen."""
    rng = np.random.default_rng(34)
    wx, wy = (fractal_noise(SIZE, rng, 1.5, low=1, high=30) * 46 for _ in range(2))
    y = np.arange(SIZE)[:, None] / SIZE * np.ones(SIZE)[None, :]
    # Beds of uneven thickness, stepping in and out.
    edges = np.sort(rng.random(11))
    beds = np.searchsorted(edges, y) % 11
    inset = rng.uniform(-0.16, 0.16, 11)[beds]
    wall = warp(gaussian_filter(inset, (2.2, 0), mode="wrap"), wx, wy * 0.55)
    tone = warp(rng.uniform(0.75, 1.3, 11)[beds], wx, wy * 0.55)
    height = wall.copy()
    crack_all = np.zeros((SIZE, SIZE))
    for spacing, deep, seed in ((1.0, 0.13, 1), (0.42, 0.06, 2), (0.16, 0.022, 3)):
        near, second, index, offset, count = cells(SIZE, meters, spacing, np.random.default_rng(340 + seed))
        face = (rng.normal(0, 0.12, (count, 2))[index] * offset).sum(-1) + rng.normal(0, deep * 0.35, count)[index]
        crack = smoothstep(0.17, 0.0, (second - near) / spacing)
        crack, face = warp(crack, wx * 0.8, wy * 0.8), warp(face, wx * 0.8, wy * 0.8)
        height += face - deep * crack
        crack_all = np.maximum(crack_all, crack * (0.4 + deep * 4))
        tone = tone * (1 + 0.09 * warp(rng.normal(0, 1, count)[index], wx * 0.8, wy * 0.8))
    rough = fractal_noise(SIZE, rng, 1.05, low=12)
    height += 0.016 * rough
    base = np.array([0.135, 0.122, 0.108]) * tone[..., None]
    rust = smoothstep(0.1, 0.7, fractal_noise(SIZE, rng, 1.3, low=2, high=60))[..., None]
    color = base * (1 - 0.4 * rust) + np.array([0.19, 0.115, 0.066]) * 0.4 * rust
    color *= (1 + 0.24 * rough + 0.14 * fractal_noise(SIZE, rng, 0.4, low=150))[..., None]
    lichen = smoothstep(0.38, 0.62, fractal_noise(SIZE, rng, 1.0, low=9, high=200) + 0.2 * fractal_noise(SIZE, rng, 0.6, low=90)) * smoothstep(0.35, 0.1, crack_all)
    color = color * (1 - 0.6 * lichen[..., None]) + np.array([0.27, 0.27, 0.19]) * 0.6 * lichen[..., None]
    color = shade(color, height, 7, 7, 0.35, 1.35)
    color *= (1 - 0.6 * np.clip(crack_all, 0, 1))[..., None]
    return color, gaussian_filter(height, 0.8, mode="wrap") * 0.8, meters


def sand(meters=4.0):
    rng = np.random.default_rng(35)
    y = np.arange(SIZE)[:, None] / SIZE * np.ones(SIZE)[None, :]
    bend = fractal_noise(SIZE, rng, 1.7, low=1, high=20)
    ripple = np.sin(2 * np.pi * (y * 34 + bend * 1.6))
    fade = smoothstep(-0.5, 0.5, fractal_noise(SIZE, rng, 1.8, low=1, high=12))
    fine = fractal_noise(SIZE, rng, 0.3, low=180)
    height = 0.006 * (ripple * 0.5 + 0.5) ** 0.7 * (0.25 + 0.75 * fade) + 0.012 * fractal_noise(SIZE, rng, 1.8, low=2, high=60) + 0.0008 * fine
    color = np.array([0.46, 0.365, 0.245]) * (1 + 0.12 * fine + 0.09 * ripple * fade + 0.08 * bend)[..., None]
    near, second, index, _, count = cells(SIZE, meters, 0.05, rng)
    size = rng.uniform(0.004, 0.014, count)[index]
    pebble = (rng.random(count) < 0.05)[index] * smoothstep(size, size * 0.7, near)
    tint = rng.lognormal(-1.6, 0.6, count)[index]
    color = color * (1 - pebble[..., None]) + pebble[..., None] * (tint[..., None] * np.array([1.0, 0.95, 0.88])).clip(0.04, 0.6)
    height += pebble * size * 0.6
    return shade(color, height, 8, 14, 0.7, 1.2), gaussian_filter(height, 1.0, mode="wrap") * 0.8, meters


def stones(rng, height, color, meters, layers, tones, spread):
    for spacing, share, tall in layers:
        near, second, index, offset, count = cells(SIZE, meters, spacing, rng)
        shown = (rng.random(count) < share)[index]
        size = rng.uniform(0.24, 0.44, count)[index] * spacing
        lump = 1 + 0.35 * np.sin(3 * np.arctan2(offset[..., 1], offset[..., 0]) + rng.uniform(0, 6, count)[index]) * 0.5
        body = shown * smoothstep(size * lump, size * lump * 0.55, near) * smoothstep(0.02, 0.1, (second - near) / spacing)
        tone = tones[rng.integers(0, len(tones), count)] * rng.lognormal(0, spread, count)[:, None]
        top = height * 0.4 + tall * body ** 0.6 * rng.uniform(0.5, 1, count)[index]
        take = body > 0.08
        height[take] = np.maximum(height, top)[take]
        color[take] = (tone[index] * (1 + 0.15 * fractal_noise(SIZE, rng, 0.6, low=120))[..., None])[take]


def cinder(meters=4.0):
    """Volcanic gravel: dark, rusty and sharp."""
    rng = np.random.default_rng(36)
    lumps = fractal_noise(SIZE, rng, 1.6, low=2, high=100)
    height = 0.02 * lumps + 0.002 * fractal_noise(SIZE, rng, 0.5, low=150)
    color = np.array([0.075, 0.048, 0.036]) * (grain(rng, 0.4) * (1 + 0.25 * lumps))[..., None]
    tones = np.array([[0.07, 0.05, 0.042], [0.11, 0.06, 0.04], [0.045, 0.04, 0.038], [0.15, 0.085, 0.055]])
    stones(rng, height, color, meters, ((0.02, 0.8, 0.008), (0.05, 0.6, 0.02), (0.13, 0.4, 0.05)), tones, 0.25)
    return shade(color, height, 6, 24), gaussian_filter(height, 0.9, mode="wrap") * 0.7, meters


def dirt(meters=4.0):
    """A dirt road: packed earth with stones worked into it."""
    rng = np.random.default_rng(37)
    lumps = fractal_noise(SIZE, rng, 1.5, low=2, high=140)
    fine = fractal_noise(SIZE, rng, 0.6, low=100)
    height = 0.012 * lumps + 0.0018 * fine
    color = np.array([0.235, 0.16, 0.098]) * ((1 + 0.2 * fine) * (1 + 0.22 * lumps))[..., None]
    tones = np.array([[0.24, 0.185, 0.13], [0.17, 0.135, 0.1], [0.3, 0.25, 0.19], [0.12, 0.095, 0.075]])
    stones(rng, height, color, meters, ((0.022, 0.32, 0.005), (0.055, 0.2, 0.011), (0.12, 0.08, 0.02)), tones, 0.22)
    return shade(color, height, 6, 18), gaussian_filter(height, 1.0, mode="wrap") * 0.8, meters


if __name__ == "__main__":
    colors, shapes = [], []
    for make in (lush, dry, litter, basalt, sand, cinder, dirt):
        color, height, meters = make()
        n = normals(height, meters)
        level = (height - height.min()) / (np.percentile(height, 99.8) - height.min())
        colors.append(srgb(color))
        shapes.append(np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, level]))
        print(f"{make.__name__}: albedo {color.mean((0, 1)).round(3)}, slope {np.abs(n[..., :2]).mean():.3f}", flush=True)
    for name, stack, quality in (("land_color", colors, 80), ("land_shape", shapes, 84)):
        data = (np.clip(np.concatenate(stack), 0, 1) * 255 + 0.5).astype(np.uint8)
        Image.fromarray(data).save(OUT / f"{name}.webp", quality=quality, method=6, use_sharp_yuv=True)
        print(f"{name}: {(OUT / f'{name}.webp').stat().st_size / 1e3:.0f} KB")
