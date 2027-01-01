"""Computes the shapes of smoke and dust for src/render/puffs.ts and writes public/textures/smoke.webp.

    python models/smoke_texture.py

Three puffs, one in each color channel: how thick each one is, fading to nothing before the edge of the picture.
Needs numpy and Pillow.
"""

from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 256
ROOT = Path(__file__).resolve().parents[1]


def noise(rng, cells):
    """Smooth random values on a grid that many cells wide."""
    grid = rng.random((cells + 3, cells + 3))
    at = np.linspace(0, cells, SIZE, endpoint=False)
    i = at.astype(int)
    f = at - i
    f = f * f * f * (f * (f * 6 - 15) + 10)
    row = lambda k: grid[i + k][:, i] * (1 - f) + grid[i + k][:, i + 1] * f
    return row(0) * (1 - f[:, None]) + row(1) * f[:, None]


def cloudy(rng, cells, octaves=5):
    out, loud, total = np.zeros((SIZE, SIZE)), 1.0, 0.0
    for _ in range(octaves):
        out += noise(rng, cells) * loud
        total += loud
        cells, loud = cells * 2, loud * 0.52
    return out / total


def sample(image, x, y):
    """Reads an image at places between its pixels, held at the edges."""
    x, y = np.clip(x, 0, SIZE - 1.001), np.clip(y, 0, SIZE - 1.001)
    i, j = x.astype(int), y.astype(int)
    s, t = x - i, y - j
    return (image[j, i] * (1 - s) + image[j, i + 1] * s) * (1 - t) + (image[j + 1, i] * (1 - s) + image[j + 1, i + 1] * s) * t


def puff(seed):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(float)
    # Smoke curls: noise that is pushed about by other noise, twice.
    a, b = cloudy(rng, 3) - 0.5, cloudy(rng, 3) - 0.5
    billows = cloudy(rng, 4, 6)
    curled = sample(billows, x + a * 120, y + b * 120)
    curled = sample(curled, x + b * 46, y - a * 46)
    fx, fy = (x - SIZE / 2) / (SIZE / 2), (y - SIZE / 2) / (SIZE / 2)
    away = np.hypot(fx + a * 0.55, fy + b * 0.55)
    ball = np.clip(1 - away / 0.86, 0, 1) ** 0.8
    thick = ball * (0.3 + 1.5 * np.clip((curled - 0.3) / 0.42, 0, 1))
    # Nothing may touch the edge.
    thick *= np.clip((1 - np.maximum(np.abs(fx), np.abs(fy))) / 0.14, 0, 1)
    return np.clip(thick / np.percentile(thick, 99.4), 0, 1)


def main():
    image = np.stack([puff(seed) for seed in (3, 8, 21)], -1)
    path = ROOT / "public" / "textures" / "smoke.webp"
    Image.fromarray((image * 255).astype(np.uint8)).save(path, quality=88, method=6)
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size // 1000} KB")


if __name__ == "__main__":
    main()
