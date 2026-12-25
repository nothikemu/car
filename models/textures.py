"""Generates the road and ground textures into public/textures.

    pip install numpy scipy pillow
    python models/textures.py           # all of them
    python models/textures.py ground    # just one

Everything is computed from scratch, so there is nothing to license. Every image tiles: all noise and scattered points
wrap around the edges.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

OUT = Path(__file__).resolve().parent.parent / "public/textures"


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def fractal_noise(size, rng, slope=1.8, low=1, high=None, stretch=(1, 1)):
    """Tiling noise built from random waves. Bigger `slope` means softer; result spans about -1 to 1."""
    fy = np.fft.fftfreq(size)[:, None] * size * stretch[0]
    fx = np.fft.rfftfreq(size)[None, :] * size * stretch[1]
    f = np.hypot(fx, fy)
    amplitude = np.where((f >= low) & (f <= (high or size)), np.maximum(f, 1e-6) ** -slope, 0)
    phase = np.exp(2j * np.pi * rng.random(f.shape))
    n = np.fft.irfft2(amplitude * phase, s=(size, size))
    return n / (np.abs(n).max() * 0.6 + n.std() * 1.2)


def cells(size, meters, spacing, rng):
    """Scattered points over a wrapping square. Per pixel: distance to the nearest two, and which is nearest."""
    count = int(round(meters / spacing))
    gx, gy = np.meshgrid(np.arange(count), np.arange(count))
    points = (np.stack([gx, gy], -1).reshape(-1, 2) + rng.uniform(0.02, 0.98, (count * count, 2))) * (meters / count)
    tree = cKDTree(points, boxsize=meters)
    axis = (np.arange(size) + 0.5) * meters / size
    px, py = np.meshgrid(axis, axis)
    distance, index = tree.query(np.stack([px, py], -1).reshape(-1, 2), k=2, workers=-1)
    pixels = np.stack([px, py], -1)
    offset = pixels - points[index[:, 0]].reshape(size, size, 2)
    offset -= meters * np.round(offset / meters)
    return distance[:, 0].reshape(size, size), distance[:, 1].reshape(size, size), index[:, 0].reshape(size, size), offset, len(points)


def normals(height, meters):
    """Surface slope as a tangent-space normal, from a height in meters. +X right, +Y up the image."""
    step = meters / height.shape[0]
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * step)
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / (2 * step)
    n = np.stack([-dx, dy, np.ones_like(height)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def srgb(linear):
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def save(name, image, quality=88):
    OUT.mkdir(parents=True, exist_ok=True)
    data = (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(data).save(OUT / name, quality=quality, method=6, use_sharp_yuv=True)
    print(f"{name}: {(OUT / name).stat().st_size / 1e3:.0f} KB, mean {image.reshape(-1, image.shape[-1]).mean(0).round(3)}")


def asphalt(size=2048, meters=2.0):
    """Worn dense asphalt: stones of three sizes set flush in dark binder, with the tops polished by traffic."""
    rng = np.random.default_rng(3)
    height = np.zeros((size, size))
    color = np.zeros((size, size, 3))
    rough = np.zeros((size, size))

    fine = fractal_noise(size, rng, 0.35, low=size / 12)
    sand = fractal_noise(size, rng, 0.9, low=60)
    broad = fractal_noise(size, rng, 1.9, low=2, high=60)

    # Binder, aged to a dull gray, with sand in it.
    height += -0.00085 + 0.00016 * sand + 0.00010 * fine + 0.00018 * broad
    binder = 0.046 + 0.010 * sand + 0.010 * broad + 0.008 * fine
    color += binder[..., None] * np.array([1.0, 0.985, 0.955])
    rough += 0.90 + 0.04 * fine

    for spacing, present, sink in ((0.0036, 0.52, 0.00042), (0.0068, 0.50, 0.00024), (0.0118, 0.46, 0.00006)):
        near, second, index, offset, count = cells(size, meters, spacing, rng)
        edge = (second - near) / spacing
        shown = rng.random(count) < present
        rounding = rng.uniform(0.10, 0.30, count)
        body = shown[index] * smoothstep(rounding[index] * 0.35, rounding[index] + 0.12, edge)

        tilt = rng.normal(0, 0.028, (count, 2))[index]
        top = -sink - np.abs(rng.normal(0, 0.00020, count))[index] + (tilt * offset).sum(-1)
        top += 0.00006 * fine + 0.00005 * sand
        crown = top - 0.00055 * (1 - smoothstep(0.0, 0.42, edge))

        # Mostly gray limestone and basalt, some warm, a few pale.
        tone = np.clip(rng.lognormal(-2.12, 0.42, count), 0.035, 0.42)
        warm = np.clip(rng.normal(0.02, 0.05, count), -0.05, 0.16)
        stone = tone[index] * (1 + 0.16 * fine + 0.10 * sand)
        stone = stone[..., None] * np.stack([1 + warm, 1 + warm * 0.25, 1 - warm * 0.9], -1)[index]
        polish = np.clip(rng.normal(0.70, 0.06, count), 0.55, 0.85)[index]

        take = np.clip(body * (crown > height - 0.0002), 0, 1)
        height = height * (1 - take) + crown * take
        color = color * (1 - take[..., None]) + stone * take[..., None]
        rough = rough * (1 - take) + polish * take

    # Dust settles in the low spots; crevices see less sky.
    low = smoothstep(-0.0004, -0.0013, height)
    color = color * (1 - 0.30 * low[..., None]) + 0.05 * low[..., None] * np.array([1.0, 0.94, 0.84])
    pits = height - gaussian_filter(height, 3.0, mode="wrap")
    color *= np.clip(1 + pits * 520, 0.55, 1.18)[..., None]

    n = normals(gaussian_filter(height, 0.6, mode="wrap"), meters)
    save("asphalt_color.webp", srgb(color))
    save("asphalt_detail.webp", np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough]))
    print(f"  mean albedo {color.mean():.3f}, slope {np.abs(n[..., :2]).mean():.3f}")


def ground(size=2048, meters=6.0):
    """Short dry grass: several hundred thousand blades drawn lowest to highest over soil."""
    rng = np.random.default_rng(8)
    # No large patches here: they would show as a repeating pattern. The shader adds color drift at that scale.
    clump = fractal_noise(size, rng, 1.2, low=14, high=260)
    dryness = fractal_noise(size, rng, 1.0, low=16, high=160)
    grit = fractal_noise(size, rng, 0.5, low=200)

    soil = np.array([0.105, 0.078, 0.052]) * (1 + 0.25 * grit + 0.2 * clump)[..., None]
    height = 0.004 * clump + 0.0015 * grit
    color = soil.copy()

    blades, points = 420_000, 22
    root = rng.random((blades, 2)) * size
    at = root.astype(int)
    thick = clump[at[:, 1], at[:, 0]]
    keep = rng.random(blades) < 0.55 + 0.45 * smoothstep(-0.7, 0.3, thick)
    root, thick, at = root[keep], thick[keep], at[keep]
    n = len(root)

    swirl = fractal_noise(size, rng, 1.7, low=2, high=40)[at[:, 1], at[:, 0]]
    angle = rng.uniform(0, 2 * np.pi, n) + 1.2 * swirl
    bend = rng.normal(0, 0.9, n)
    length = np.clip(rng.lognormal(-3.05, 0.35, n), 0.02, 0.10) * (0.8 + 0.4 * smoothstep(-0.5, 0.8, thick)) * size / meters
    lift = rng.uniform(0.012, 0.045, n) * (0.7 + 0.6 * smoothstep(-0.5, 0.8, thick))

    dry = np.clip(0.55 + 0.26 * dryness[at[:, 1], at[:, 0]] + rng.normal(0, 0.24, n), 0, 1)[:, None]
    green, straw = np.array([0.075, 0.115, 0.030]), np.array([0.300, 0.235, 0.115])
    tint = (green * (1 - dry) + straw * dry) * rng.lognormal(0, 0.22, n)[:, None]

    t = np.linspace(0, 1, points)
    heading = angle[:, None] + bend[:, None] * t
    step = length[:, None] / points
    x = root[:, :1] + np.cumsum(np.cos(heading) * step, 1)
    y = root[:, 1:] + np.cumsum(np.sin(heading) * step, 1)
    z = lift[:, None] * np.sin(t * 2.2) / np.sin(1.5) + rng.normal(0, 0.002, (n, 1))

    pixel = ((y.astype(int) % size) * size + x.astype(int) % size).ravel()
    level = z.ravel()
    order = np.argsort(level)
    shade = (0.42 + 0.62 * t)[None, :, None] * tint[:, None, :]
    flat_height, flat_color = height.ravel(), color.reshape(-1, 3)
    flat_height[pixel[order]] = level[order]
    flat_color[pixel[order]] = shade.reshape(-1, 3)[order]

    soft = gaussian_filter(height, 0.7, mode="wrap")
    depth = soft - gaussian_filter(height, 9, mode="wrap")
    color *= np.clip(1 + depth * 22, 0.45, 1.3)[..., None]
    n_map = normals(gaussian_filter(height, 1.0, mode="wrap") * 0.35, meters)
    save("ground_color.webp", srgb(color), 82)
    save("ground_detail.webp", np.dstack([n_map[..., 0] * 0.5 + 0.5, n_map[..., 1] * 0.5 + 0.5, np.full((size, size), 0.92)]), 82)
    print(f"  mean albedo {color.mean():.3f}")


def noise(size=512):
    """Three unrelated soft noises for wear, patches and color drift, one per channel."""
    rng = np.random.default_rng(21)
    layers = [
        fractal_noise(size, rng, 1.35, low=2),  # blotches at every scale
        fractal_noise(size, rng, 0.75, low=6),  # ragged edges, for worn paint
        fractal_noise(size, rng, 1.5, low=1, stretch=(9, 1)),  # long streaks along the road
    ]
    save("noise.webp", np.dstack([n * 0.5 + 0.5 for n in layers]), 95)


def water(size=512, meters=60.0):
    """Wind waves on open water, all heading roughly one way: slope in red and green, height in blue."""
    rng = np.random.default_rng(29)
    fy, fx = np.meshgrid(np.fft.fftfreq(size) * size, np.fft.rfftfreq(size) * size, indexing="ij")
    f = np.hypot(fx, fy)
    way = np.arctan2(fy, fx)
    spread = np.maximum(np.cos(way - 0.35), 0) ** 2 + 0.12
    amplitude = np.where((f >= 3) & (f < size * 0.4), np.maximum(f, 1e-6) ** -1.75, 0) * spread
    height = np.fft.irfft2(amplitude * np.exp(2j * np.pi * rng.random(f.shape)), s=(size, size))
    height /= height.std()
    # Real waves have sharp crests and flat troughs.
    height = np.where(height > 0, np.abs(height) ** 1.25, height)
    n = normals(gaussian_filter(height, 0.6, mode="wrap") * 0.75, meters)
    save("water.webp", np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, np.clip(height * 0.16 + 0.42, 0, 1)]), 92)


if __name__ == "__main__":
    makers = {"asphalt": asphalt, "ground": ground, "noise": noise, "water": water}
    for name in sys.argv[1:] or makers:
        makers[name]()
