"""Makes public/textures/clouds.webp: where clouds stand, and how they are frayed.

    python models/cloud_texture.py

Red holds heaps of different sizes, spread evenly from 0 to 1, so that a threshold of 0.6 covers exactly 40 percent of the
sky. Green holds lumps for their edges and blue fine wisps. All three repeat without a seam.
"""

from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 512
ROOT = Path(__file__).resolve().parents[1]
rng = np.random.default_rng(11)


def smooth_noise(cells, seed):
    """Gradient noise that repeats after `cells` cells."""
    r = np.random.default_rng(seed)
    angle = r.random((cells, cells)) * 2 * np.pi
    gx, gy = np.cos(angle), np.sin(angle)
    t = np.arange(SIZE) * cells / SIZE
    x, y = np.meshgrid(t, t)
    i, j = x.astype(int), y.astype(int)
    fx, fy = x - i, y - j
    ease = lambda v: v**3 * (v * (v * 6 - 15) + 10)
    dot = lambda a, b: gx[(j + b) % cells, (i + a) % cells] * (fx - a) + gy[(j + b) % cells, (i + a) % cells] * (fy - b)
    u, v = ease(fx), ease(fy)
    top = dot(0, 0) * (1 - u) + dot(1, 0) * u
    low = dot(0, 1) * (1 - u) + dot(1, 1) * u
    return top * (1 - v) + low * v


def lumps(cells, seed):
    """How close each spot is to the nearest of many scattered points: round heaps with creases between them."""
    r = np.random.default_rng(seed)
    px, py = r.random((cells, cells)), r.random((cells, cells))
    t = np.arange(SIZE) * cells / SIZE
    x, y = np.meshgrid(t, t)
    i, j = x.astype(int), y.astype(int)
    best = np.full((SIZE, SIZE), 9.0)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            a, b = (i + di) % cells, (j + dj) % cells
            best = np.minimum(best, np.hypot(i + di + px[b, a] - x, j + dj + py[b, a] - y))
    return 1 - np.clip(best, 0, 1)


def even(field):
    """Spreads the values so that each is as common as any other."""
    order = field.ravel().argsort().argsort()
    return (order / (order.size - 1)).reshape(field.shape)


def stretch(field):
    low, high = np.percentile(field, [1, 99])
    return np.clip((field - low) / (high - low), 0, 1)


broad = sum(smooth_noise(c, 20 + c) * w for c, w in ((3, 1.0), (6, 0.62), (12, 0.34), (24, 0.17)))
heaps = sum(lumps(c, 40 + c) * w for c, w in ((9, 0.55), (19, 0.34), (38, 0.17)))
where = even(broad * 1.15 + heaps * 0.95)
edges = stretch(sum(lumps(c, 60 + c) * w for c, w in ((10, 0.5), (22, 0.3), (46, 0.2), (90, 0.1))))
wisps = stretch(sum(smooth_noise(c, 80 + c) * w for c, w in ((16, 1.0), (32, 0.6), (64, 0.4), (128, 0.28))))
picture = np.stack([where, edges, wisps], -1)
Image.fromarray(np.round(picture * 255).astype(np.uint8)).save(ROOT / "public/textures/clouds.webp", quality=92, method=6)
print("public/textures/clouds.webp", (ROOT / "public/textures/clouds.webp").stat().st_size // 1000, "KB")
