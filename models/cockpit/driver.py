"""The rest of the driver, for anyone who looks down: legs in jeans and shoes on the pedals. The arms are in hands.py."""

import numpy as np

from kit import Mesh, grid, rounded_rect, slab, smooth_path, stitches, sweep, unit

SEAT_X = -0.37


def limb(material, path, sizes, columns, seed, folds, deep):
    """A trouser leg along a bent path: `sizes` are half width and half height along the way. Cloth bunches at bends."""
    rng = np.random.default_rng(seed)
    p = smooth_path(path, step=0.009)
    rows = len(p)
    t = np.linspace(0, 1, rows)
    ahead = unit(np.gradient(p, axis=0))
    side = unit(np.cross(ahead, [0, 0, 1.0]))
    up = np.cross(side, ahead)
    a = np.linspace(0, 2 * np.pi, columns + 1)
    where = np.linspace(0, 1, len(sizes))
    wide = np.interp(t, where, [s[0] for s in sizes])[:, None]
    tall = np.interp(t, where, [s[1] for s in sizes])[:, None]
    bend = np.linalg.norm(np.gradient(ahead, axis=0), axis=1)
    bend = np.interp(t, t, np.convolve(bend, np.ones(9) / 9, "same")) / max(bend.max(), 1e-9)
    tt, aa = np.meshgrid(t, a, indexing="ij")
    bump = np.zeros_like(tt)
    for _ in range(folds):
        center, slant = rng.uniform(0, 1), rng.normal(0, 0.09)
        around, reach, width = rng.uniform(0, 2 * np.pi), rng.uniform(0.5, 1.4), rng.uniform(0.012, 0.035)
        near = np.exp(-(((aa - around + np.pi) % (2 * np.pi) - np.pi) / reach) ** 2)
        d = (tt - center - slant * np.sin(aa - around)) / width
        strength = deep * rng.uniform(0.3, 1) * (0.35 + 1.0 * np.interp(center, t, bend))
        bump += strength * near * (np.exp(-d * d) - 0.6 * np.exp(-((d - 1.6) ** 2)))
    c, s = np.cos(aa), np.sin(aa)
    points = p[:, None] + side[:, None] * (c * (wide + bump))[..., None] + up[:, None] * (s * (tall + bump))[..., None]
    points[:, -1] = points[:, 0]
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    uv = np.stack(np.broadcast_arrays(aa * wide.mean(), along[:, None]), -1)
    return grid(material, points, uv, sharp=70)


def shoe(ankle, toe, lift):
    """A driving shoe from heel to toe: leather upper, rubber sole."""
    ankle, toe = np.asarray(ankle, float), np.asarray(toe, float)
    ahead = unit(toe - ankle)
    side = unit(np.cross(ahead, [0, 0, 1.0]))
    up = np.cross(side, ahead)
    length = np.linalg.norm(toe - ankle)
    # Along the foot: share of the length, half width, height of the top, and how pointed the top is.
    shape = ((-0.22, 0.020, 0.040), (-0.16, 0.030, 0.066), (0.0, 0.034, 0.082), (0.16, 0.035, 0.078), (0.34, 0.039, 0.062), (0.55, 0.046, 0.050), (0.74, 0.048, 0.042), (0.90, 0.040, 0.034), (0.98, 0.024, 0.024), (1.01, 0.006, 0.012))
    a = np.linspace(0, np.pi, 17)
    rows, sole = [], []
    for k, wide, top in shape:
        center = ankle + ahead * length * k
        rows.append([center + side * np.cos(b) * wide + up * np.sin(b) ** 0.85 * top for b in a])
        sole.append((center, wide))
    rows = np.array(rows)
    uv = np.stack(np.meshgrid(np.linspace(0, 0.16, 17), np.linspace(0, length * 1.2, len(shape))), -1)
    parts = [grid("leather_black", rows, uv, sharp=70)]
    left = [c - side * w for c, w in sole]
    right = [c + side * w for c, w in sole][::-1]
    edge = smooth_path(np.array(left + right) - up * 0.004, step=0.008, closed=True)
    parts.append(sweep("rubber", edge, rounded_rect(0.007, 0.016, 0.003, 3), side=up, closed_path=True))
    welt = edge + up * 0.0105
    parts.append(stitches("thread", welt, np.tile(up, (len(welt), 1)), plain=True))
    # Laces across the instep.
    for k in (0.22, 0.29, 0.36, 0.43):
        height, wide = np.interp(k, [s[0] for s in shape], [s[2] for s in shape]), 0.017
        middle = ankle + ahead * length * k + up * (height + 0.0015)
        tie = np.array([middle - side * wide - up * 0.004, middle - side * wide * 0.4 + up * 0.0005, middle + side * wide * 0.4 + up * 0.0005, middle + side * wide - up * 0.004])
        parts.append(sweep("thread_dark", smooth_path(tie, count=8), rounded_rect(0.0055, 0.0018, 0.0008, 2)))
    return [p for p in parts]


def build():
    parts = []
    thigh = ((0.092, 0.080), (0.090, 0.080), (0.080, 0.074), (0.072, 0.070), (0.066, 0.066), (0.060, 0.062), (0.057, 0.058), (0.056, 0.055))
    # Left leg on the rest beside the clutch, right leg on the throttle.
    legs = (
        (-0.095, ((-0.115, -0.66, 0.485), (-0.120, -0.42, 0.535), (-0.128, -0.16, 0.590), (-0.128, -0.045, 0.588), (-0.122, 0.040, 0.545), (-0.112, 0.200, 0.440), (-0.100, 0.400, 0.345)), (-0.098, 0.435, 0.290), (-0.090, 0.640, 0.355)),
        (0.095, ((0.100, -0.66, 0.485), (0.104, -0.42, 0.532), (0.112, -0.16, 0.578), (0.114, -0.045, 0.574), (0.112, 0.040, 0.530), (0.110, 0.200, 0.425), (0.108, 0.400, 0.330)), (0.108, 0.435, 0.272), (0.108, 0.650, 0.365)),
    )
    for k, (_, path, ankle, toe) in enumerate(legs):
        offset = np.array([SEAT_X, 0, 0])
        parts.append(limb("denim", np.array(path) + offset, thigh, 40, 31 + k, 70, 0.0075))
        parts.extend(shoe(np.array(ankle) + offset, np.array(toe) + offset, 0))
    return parts


def mat():
    """A floor mat with a bound edge under the driver's feet."""
    ring = rounded_rect(0.43, 0.60, 0.045, 7)
    middle = np.array([SEAT_X, 0.24, 0.2380])
    up = unit([0, 0.010, 1])
    r, a = np.array([1.0, 0, 0]), unit(np.cross(up, [1.0, 0, 0]))
    parts = [slab("carpet", ring, 0.006, bevel=0.001).moved(middle, r, a, up)]
    edge = middle + ring[:, :1] * r + ring[:, 1:] * a
    parts.append(sweep("leather_black", edge, rounded_rect(0.018, 0.009, 0.004, 4), side=up, closed_path=True))
    line = smooth_path(middle + (ring * [0.968, 0.977])[:, :1] * r + (ring * [0.968, 0.977])[:, 1:] * a + up * 0.0046, step=0.01, closed=True)
    parts.append(stitches("thread", line, np.tile(up, (len(line), 1)), plain=True))
    return parts
