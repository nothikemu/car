"""Generates the cockpit's material textures into public/textures/cockpit.

    python models/cockpit_textures.py            # all of them
    python models/cockpit_textures.py leather    # just one

Each image packs one material: surface slope in red and green, roughness in blue, brightness in alpha. The game tints
them, so black and tan leather share one file. All tile, and all are computed from scratch.
"""

import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from textures import OUT, cells, fractal_noise, normals, smoothstep

FOLDER = OUT / "cockpit"


def save(name, height, meters, rough, tone, strength=1.0, quality=90):
    """`height` in meters, `rough` and `tone` from 0 to 1, where a tone of 0.5 leaves the tint as it is."""
    FOLDER.mkdir(parents=True, exist_ok=True)
    n = normals(height * strength, meters)
    image = np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough, np.clip(tone, 0.02, 1)])
    data = (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)
    path = FOLDER / f"{name}.webp"
    Image.fromarray(data, "RGBA").save(path, quality=quality, method=6, exact=True, use_sharp_yuv=True)
    print(f"{name}: {path.stat().st_size / 1e3:.0f} KB, slope {np.abs(n[..., :2]).mean():.3f}, rough {rough.mean():.2f}, tone {tone.mean():.2f}")


def warp(image, dx, dy):
    """Moves pixels around by (dx, dy), wrapping at the edges."""
    size = image.shape[0]
    y, x = np.mgrid[0:size, 0:size]
    return map_coordinates(image, [(y + dy) % size, (x + dx) % size], order=1, mode="wrap")


def leather(size=1024, meters=0.2):
    """Fine full-grain hide: small rounded pebbles between creases that run a little with the skin."""
    rng = np.random.default_rng(5)
    height = np.zeros((size, size))
    bend = 7 * fractal_noise(size, rng, 1.6, low=3, high=40)
    for spacing, depth, weight in ((0.0030, 0.00011, 0.55), (0.0016, 0.000075, 1.0)):
        near, second, index, _, count = cells(size, meters, spacing, rng)
        edge = (second - near) / spacing
        pebble = np.sqrt(np.clip(smoothstep(0.0, 0.62, edge), 0, 1))
        lift = rng.uniform(0.75, 1.1, count)[index]
        height += weight * depth * warp(pebble * lift, bend, -bend[::-1])
    creases = np.abs(fractal_noise(size, rng, 1.25, low=6, high=90, stretch=(1, 2.2)))
    height -= 0.00005 * smoothstep(0.10, 0.0, creases)
    pores = fractal_noise(size, rng, 0.2, low=size / 9)
    height += 0.000005 * pores

    low = smoothstep(0.35, 0.95, (height - height.min()) / np.ptp(height))
    broad = fractal_noise(size, rng, 1.7, low=2, high=20)
    rough = 0.62 - 0.16 * low + 0.05 * broad + 0.02 * pores
    tone = 0.30 + 0.22 * low + 0.035 * broad + 0.01 * pores
    save("leather", height, meters, rough, tone)


def suede(size=1024, meters=0.12):
    """Brushed microfiber: a dense nap with patches lying this way and that."""
    rng = np.random.default_rng(12)
    lay = fractal_noise(size, rng, 1.7, low=2, high=24)
    long = fractal_noise(size, rng, 0.55, low=30, stretch=(1, 2.6))
    cross = fractal_noise(size, rng, 0.55, low=30, stretch=(2.6, 1))
    fibers = np.where(lay > 0, long, cross) * 0.5 + 0.5 * fractal_noise(size, rng, 0.35, low=80)
    fibers = gaussian_filter(fibers, 0.6, mode="wrap")
    height = 0.00006 * fibers
    save("suede", height, meters, 0.92 + 0.05 * fibers, 0.48 + 0.045 * lay + 0.12 * fibers)


def carbon(size=512, tows=8, tow=0.0021):
    """2x2 twill. Blue holds the direction of the fibers on top: 1 for lengthwise, 0 for crosswise."""
    meters = tows * tow
    axis = (np.arange(size) + 0.5) / size * tows
    x, y = np.meshgrid(axis, axis)
    column, row = np.floor(x).astype(int), np.floor(y).astype(int)
    warp_on_top = ((column - row) % 4) < 2
    fx, fy = x - column - 0.5, y - row - 0.5

    # Each bundle is a flattened tube that dives under its neighbors at both ends of its float.
    def float_position(a, b, along):
        start = ((a - b) % 4) % 2
        return (along + 0.5 + start) / 2 - 0.5

    along_warp = float_position(column, row, -fy)
    along_weft = float_position(column, row, fx)
    across = np.where(warp_on_top, fx, fy)
    along = np.where(warp_on_top, along_warp, along_weft)
    crown = np.sqrt(np.clip(1 - (across / 0.52) ** 2, 0, 1))
    arch = np.cos(along * np.pi) ** 0.5
    height = 0.00016 * crown * (0.55 + 0.45 * arch)

    rng = np.random.default_rng(2)
    threads_x = fractal_noise(size, rng, 0.3, low=30, stretch=(14, 1))
    threads_y = fractal_noise(size, rng, 0.3, low=30, stretch=(1, 14))
    threads = np.where(warp_on_top, threads_x, threads_y)
    tone = 0.42 + 0.10 * threads + 0.12 * crown - 0.24 * (1 - crown * arch)
    save("carbon", height + 0.0000022 * threads, meters, warp_on_top.astype(float), tone, quality=96)


def brushed(size=1024, meters=0.1):
    """Metal brushed lengthwise: long fine scratches of many depths."""
    rng = np.random.default_rng(9)
    fine = fractal_noise(size, rng, 0.25, low=20, stretch=(1, 60))
    fine = fractal_noise(size, rng, 0.15, low=12, stretch=(1, 60)) * 0.5 + fine * 0.5
    deep = np.clip(fractal_noise(size, rng, 0.6, low=8, stretch=(1, 45)) - 0.55, 0, 1)
    height = 0.0000028 * fine - 0.000005 * deep
    save("brushed", height, meters, 0.30 + 0.07 * fine + 0.15 * deep, 0.50 + 0.05 * fine - 0.06 * deep)


def plastic(size=512, meters=0.04):
    """Soft-touch dashboard plastic: a fine, even molded grain."""
    rng = np.random.default_rng(31)
    near, second, index, _, count = cells(size, meters, 0.00055, rng)
    bump = smoothstep(0.0, 0.7, (second - near) / 0.00055) * rng.uniform(0.6, 1.1, count)[index]
    height = 0.000022 * gaussian_filter(bump, 0.8, mode="wrap")
    fine = fractal_noise(size, rng, 0.4, low=50)
    save("plastic", height, meters, 0.66 + 0.05 * fine - 0.05 * bump, 0.46 + 0.08 * bump + 0.02 * fine)


def weave(size=512, meters=0.012):
    """Tight technical cloth, for sleeves, belts and the backs of the gloves."""
    count = 24
    axis = (np.arange(size) + 0.5) / size * count
    x, y = np.meshgrid(axis, axis)
    over = (np.floor(x) + np.floor(y)) % 2 < 1
    fx, fy = x % 1 - 0.5, y % 1 - 0.5
    a = np.sqrt(np.clip(1 - (fx / 0.5) ** 2, 0, 1)) * (0.6 + 0.4 * np.cos(fy * np.pi))
    b = np.sqrt(np.clip(1 - (fy / 0.5) ** 2, 0, 1)) * (0.6 + 0.4 * np.cos(fx * np.pi))
    height = np.where(over, a, b)
    rng = np.random.default_rng(14)
    fuzz = fractal_noise(size, rng, 0.4, low=40)
    save("weave", 0.00009 * gaussian_filter(height, 1.0, mode="wrap") + 0.000008 * fuzz, meters, 0.86 + 0.06 * fuzz, 0.30 + 0.26 * height + 0.05 * fuzz)


def carpet(size=512, meters=0.08):
    rng = np.random.default_rng(17)
    near, second, index, _, count = cells(size, meters, 0.0016, rng)
    tuft = np.clip(1 - near / 0.0011, 0, 1) ** 0.6 * rng.uniform(0.6, 1.15, count)[index]
    fuzz = fractal_noise(size, rng, 0.35, low=40)
    save("carpet", 0.0009 * gaussian_filter(tuft, 0.8, mode="wrap") + 0.00006 * fuzz, meters, 0.95 + 0.03 * fuzz, 0.18 + 0.42 * tuft + 0.06 * fuzz, 0.6)


def seam(size=512, pitch=0.0062, row=0.0032):
    """Leather around a double-stitched seam, four stitches long: holes, the gathers between them, and the fold."""
    meters = pitch * 4
    rng = np.random.default_rng(3)
    x = (np.arange(size) + 0.5) / size * meters
    x, y = np.meshgrid(x, x - meters / 2)
    height = np.zeros((size, size))
    shade = np.zeros((size, size))
    for k in range(4):
        for side in (-1, 1):
            for end in (-1, 1):
                dx = (x - (k + 0.5) * pitch - end * 0.00215 + meters / 2) % meters - meters / 2
                dy = y - side * row
                r = np.hypot(dx, dy)
                height -= 0.00019 * np.exp(-((r / 0.00075) ** 2))
                shade += np.exp(-((r / 0.00038) ** 2))
                for _ in range(2):
                    a = rng.normal(0, 0.55)
                    along = dx * np.sin(a) + dy * side * np.cos(a)
                    across = dx * np.cos(a) - dy * side * np.sin(a)
                    height -= rng.uniform(0.00003, 0.00008) * np.exp(-((across / 0.00026) ** 2)) * smoothstep(0, 0.0004, along) * np.exp(-along / rng.uniform(0.0014, 0.0034))
    out = np.abs(y) - row
    height += 0.00011 * np.cos(2 * np.pi * (x / pitch - 0.5)) * np.exp(-((out / 0.0021) ** 2)) * (np.abs(y) > 0.0004)
    height -= 0.00006 * np.exp(-((out / 0.00045) ** 2))
    fold = np.exp(-((y / 0.00032) ** 2))
    height -= 0.00026 * fold
    fade = smoothstep(meters / 2, meters / 2 - 0.0035, np.abs(y))
    save("seam", height * fade, meters, np.full_like(height, 0.5), 0.5 - 0.42 * np.clip(shade + 0.9 * fold, 0, 1))


def wear(size=1024, meters=0.4):
    """What life leaves behind. Red: fingerprints and smears. Green: dust. Blue: hairline scratches. Alpha: grime."""
    rng = np.random.default_rng(44)
    prints = np.zeros((size, size))
    y, x = np.mgrid[0:size, 0:size]
    scale = size / meters
    for _ in range(26):
        cx, cy, turn = rng.uniform(0, size), rng.uniform(0, size), rng.uniform(0, np.pi)
        w, h = 0.0075 * scale * rng.uniform(0.8, 1.1), 0.0105 * scale * rng.uniform(0.8, 1.2)
        dx = (x - cx + size / 2) % size - size / 2
        dy = (y - cy + size / 2) % size - size / 2
        u, v = dx * np.cos(turn) + dy * np.sin(turn), -dx * np.sin(turn) + dy * np.cos(turn)
        inside = np.clip(1.25 - ((u / w) ** 2 + (v / h) ** 2) * 1.25, 0, 1) ** 0.7
        swirl = np.hypot(u * 1.15, v + 0.32 * h) + 2.2 * np.sin(u * 0.16) + 1.5 * np.sin(v * 0.12 + 1)
        ridges = 0.5 + 0.5 * np.sin(swirl * 2 * np.pi / (0.00055 * scale))
        prints = np.maximum(prints, inside * (0.35 + 0.65 * ridges) * rng.uniform(0.35, 1))
    smears = np.clip(fractal_noise(size, rng, 1.35, low=3, high=160, stretch=(1, 3.2)) - 0.12, 0, 1)
    prints = np.clip(0.75 * prints + 0.6 * smears, 0, 1)

    dust = np.zeros((size, size))
    for count, strength, blur in ((9000, 1.0, 0.55), (1500, 1.0, 0.95), (220, 1.0, 1.7)):
        layer = np.zeros((size, size))
        layer[rng.integers(0, size, count), rng.integers(0, size, count)] = rng.uniform(0.4, 1, count)
        layer = gaussian_filter(layer, blur, mode="wrap")
        dust += strength * layer / layer.max()
    for _ in range(90):  # lint
        t = np.linspace(0, 1, 60)
        a, length = rng.uniform(0, 2 * np.pi), rng.uniform(0.0012, 0.004) * scale
        px = rng.uniform(0, size) + np.cos(a + 1.5 * t * rng.normal()) * t * length
        py = rng.uniform(0, size) + np.sin(a + 1.5 * t * rng.normal()) * t * length
        dust[py.astype(int) % size, px.astype(int) % size] = 0.8
    haze = 0.5 + 0.5 * fractal_noise(size, rng, 1.6, low=2, high=60)
    dust = np.clip(gaussian_filter(dust, 0.45, mode="wrap") * 0.9 + 0.16 * haze, 0, 1)

    scratches = np.zeros((size, size))
    for _ in range(420):
        a, length = rng.normal(0.4, 0.7), rng.uniform(0.004, 0.03) * scale
        t = np.linspace(0, 1, int(length * 1.5))
        px = rng.uniform(0, size) + np.cos(a) * t * length
        py = rng.uniform(0, size) + np.sin(a) * t * length + 6 * t * t * rng.normal()
        spot = (py.astype(int) % size, px.astype(int) % size)
        scratches[spot] = np.maximum(scratches[spot], np.sin(t * np.pi) * rng.uniform(0.2, 1))
    scratches = gaussian_filter(scratches, 0.5, mode="wrap") * 1.6

    FOLDER.mkdir(parents=True, exist_ok=True)
    data = np.dstack([prints, dust, np.clip(scratches, 0, 1), np.clip(0.12 + 0.88 * haze, 0.02, 1)])
    Image.fromarray((np.clip(data, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(FOLDER / "wear.webp", quality=88, method=6, exact=True)
    print(f"wear: {(FOLDER / 'wear.webp').stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    makers = {f.__name__: f for f in (leather, suede, carbon, brushed, plastic, weave, carpet, seam, wear)}
    for name in sys.argv[1:] or makers:
        makers[name]()
