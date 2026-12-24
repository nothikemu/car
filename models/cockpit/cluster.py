"""The instrument cluster: three deep dials under a stitched cowl, and the needles that move in them."""

import numpy as np

from kit import Surface, circle, disc, face_on, flat, frame, grid, lathe, merge, panel, rounded_rect, seam, slab, smooth_path, sweep, unit

X = -0.37
CENTER = np.array([X, 0.292, 0.787])
NORMAL = unit([0, -0.940, 0.342])
RIGHT, UPWARD, OUT = frame(NORMAL)

# Dials: name, place on the face (right, up), radius of the printed face.
DIALS = {"speed": (-0.1300, -0.0065, 0.0510), "tach": (0.0, 0.0030, 0.0610), "boost": (0.1300, -0.0065, 0.0510)}
DEPTH = 0.021
SCREEN_RADIUS = 0.0290


def at(right, up, out=0.0):
    return CENTER + RIGHT * right + UPWARD * up + OUT * out


def put(mesh, right, up, out=0.0):
    return mesh.moved(at(right, up, out), RIGHT, UPWARD, OUT)


def dial(name):
    a, b, r = DIALS[name]
    big = name == "tach"
    parts = []
    # Barrel with fine steps, like the inside of a camera lens, so stray light dies in it.
    steps = [(r + 0.0005, -DEPTH)]
    for k in range(9):
        z = -DEPTH + (k + 1) * DEPTH / 10
        grow = r + 0.0005 + (k + 1) * 0.0006
        steps += [(grow - 0.0003, z), (grow, z + 0.0003)]
    steps.append((r + 0.0068, 0.0004))
    parts.append(put(lathe("plastic_black", steps[::-1], segments=96), a, b))
    # Polished bezel.
    w = 0.0042 if big else 0.0034
    ring = [(r + 0.0066, 0.0002), (r + 0.0066 + w, 0.0002), (r + 0.0068 + w, 0.0012), (r + 0.0062 + w, 0.0026), (r + 0.0066 + w * 0.45, 0.0034),
            (r + 0.0066, 0.0026), (r + 0.0060, 0.0012), (r + 0.0066, 0.0002)]
    parts.append(put(lathe("chrome", ring, segments=128, sharp=50), a, b))
    parts.append(put(disc(f"dial_{name}", r + 0.0006, 96), a, b, -DEPTH))
    if big:
        # The round display sits in the middle, proud of the face, inside a dark metal rim.
        parts.append(put(lathe("aluminum_dark", [(SCREEN_RADIUS + 0.0021, -DEPTH), (SCREEN_RADIUS + 0.0021, -DEPTH + 0.0052), (SCREEN_RADIUS + 0.0013, -DEPTH + 0.0060),
                                                  (SCREEN_RADIUS + 0.0002, -DEPTH + 0.0056), (SCREEN_RADIUS, -DEPTH + 0.0046)], segments=96), a, b))
        parts.append(put(disc("screen_tach", SCREEN_RADIUS + 0.0003, 64), a, b, -DEPTH + 0.0046))
    return parts


def needles():
    """Name, meshes in the dial's own frame, pivot. The needle points up at rest and the game turns it about its own Z."""
    out = []

    def pointer(length, tail, root, tip, z):
        """A tapering blade with a raised spine."""
        half = lambda y: np.interp(y, [-tail, 0, length], [root * 0.8, root, tip])
        ys = np.array([-tail, 0, length * 0.5, length - 0.0012, length])
        width = np.array([half(-tail), root, half(length * 0.5), half(length - 0.0012), tip * 0.35])
        rows = [[(-w, y, z), (-w * 0.92, y, z + 0.0006), (0, y, z + 0.00105), (w * 0.92, y, z + 0.0006), (w, y, z)] for y, w in zip(ys, width)]
        p = np.array(rows)
        return grid("needle", p, np.stack([p[..., 0], p[..., 1]], -1), flip=True, sharp=20)

    for name in ("speed", "boost"):
        a, b, r = DIALS[name]
        if name == "speed":
            hub = lathe("plastic_black", [(0.0088, 0.0014), (0.0092, 0.0030), (0.0088, 0.0066), (0.0070, 0.0074), (0.0, 0.0076)], 48)
            cap = lathe("chrome", [(0.0062, 0.0073), (0.0064, 0.0080), (0.0056, 0.0084), (0.0, 0.0085)], 48)
            out.append((f"needle_{name}", [pointer(r * 0.86, 0.012, 0.00125, 0.0005, 0.0042), hub, cap], at(a, b, -DEPTH)))
        else:
            # Two short hands share this dial: boost above, fuel below.
            hub = lathe("plastic_black", [(0.0066, 0.0014), (0.0070, 0.0030), (0.0066, 0.0056), (0.0050, 0.0062), (0.0, 0.0064)], 40)
            for part, up in (("boost", 0.0045), ("fuel", -0.0275)):
                size = 0.62 if part == "boost" else 0.34
                scale = 1.0 if part == "boost" else 0.72
                out.append((f"needle_{part}", [pointer(r * size, 0.007 * scale, 0.0011, 0.00045, 0.0036), hub.moved(right=(scale, 0, 0), ahead=(0, scale, 0))], at(a, b + up, -DEPTH)))

    a, b, r = DIALS["tach"]
    ring = lathe("aluminum_dark", [(SCREEN_RADIUS + 0.0030, 0.0022), (SCREEN_RADIUS + 0.0058, 0.0022), (SCREEN_RADIUS + 0.0058, 0.0040), (SCREEN_RADIUS + 0.0050, 0.0046), (SCREEN_RADIUS + 0.0030, 0.0046)], 96)
    base = SCREEN_RADIUS + 0.0046
    ys = np.array([base, base + 0.002, r * 0.80, r * 0.872, r * 0.885])
    ws = np.array([0.0030, 0.0021, 0.0010, 0.0007, 0.0002])
    p = np.array([[(-w, y, 0.0034), (-w * 0.9, y, 0.0043), (0, y, 0.0050), (w * 0.9, y, 0.0043), (w, y, 0.0034)] for y, w in zip(ys, ws)])
    out.append(("needle_tach", [ring, grid("needle", p, np.stack([p[..., 0], p[..., 1]], -1), flip=True, sharp=20)], at(a, b, -DEPTH)))
    return out


def arch(width, top, bottom, shoulder, y, x=X):
    """A flat-topped arch over the dials, from its left foot over the top to its right foot."""
    w = width
    return [(x + a, y, z) for a, z in ((-w, bottom), (-w * 1.004, bottom + (shoulder - bottom) * 0.55), (-w * 0.965, shoulder), (-w * 0.72, top - 0.0045), (-w * 0.36, top - 0.0008),
                                       (0, top), (w * 0.36, top - 0.0008), (w * 0.72, top - 0.0045), (w * 0.965, shoulder), (w * 1.004, bottom + (shoulder - bottom) * 0.55), (w, bottom))]


def cowl():
    parts = []
    outer = Surface([arch(0.226, 0.9095, 0.840, 0.884, 0.430), arch(0.224, 0.9130, 0.822, 0.886, 0.365), arch(0.221, 0.9125, 0.800, 0.886, 0.300),
                     arch(0.218, 0.9080, 0.782, 0.882, 0.250), arch(0.2165, 0.9045, 0.770, 0.879, 0.2290)])
    parts.append(panel("leather_black", outer, roll=0.0055, step=0.010, flange=0.004, seams_u=[0.86], open_edges="top left right", flip=False))
    parts.extend(seam(outer, (0.86, 0), (0.86, 1), count=320, roll=0.0001, plain=True, flip=False))
    # Underside of the cowl, back to the dial plate.
    ring = lambda scale, y, lower: np.array([(X + (x - X) * scale, y, z - lower) for x, _, z in arch(0.2165, 0.9045, 0.770, 0.879, 0)])
    inner = Surface([ring(0.965, 0.2330, 0.0075), ring(0.955, 0.262, 0.0095), ring(0.950, 0.345, 0.0125)])
    parts.append(panel("suede", inner, roll=0.001, step=0.016, flange=0, flip=True))
    return parts


def plate():
    """The flat face around the dials, with their openings cut out and a thin metal line around it."""
    outline = []
    for a, b in ((-0.2035, -0.074), (-0.2065, 0.020), (-0.196, 0.066), (-0.150, 0.087), (0, 0.0935), (0.150, 0.087), (0.196, 0.066), (0.2065, 0.020), (0.2035, -0.074), (0.110, -0.0795), (0, -0.0815), (-0.110, -0.0795)):
        outline.append((a, b))
    edge = smooth_path(np.column_stack([outline, np.zeros(len(outline))]), count=120, closed=True)[:-1, :2]
    holes = [circle(r + 0.0068, 96) + [a, b] for a, b, r in DIALS.values()]
    parts = [put(slab("plastic_black", edge[::-1], 0.003, bevel=0.0004, holes=holes, steps=1), 0, 0, 0)]
    # Warning lights: two short rows low between the dials.
    for side in (-1, 1):
        for k in range(3):
            for j in range(2):
                cell = 32 + (0 if side < 0 else 6) + j * 3 + k
                from kit import icon
                parts.append(put(icon(cell, 0.0092), side * 0.0755 + (k - 1) * 0.0112, -0.0560 - j * 0.0125, 0.0006))
    return parts


def lens():
    """One sheet of clear glass in front of everything, leaning a little and slightly bowed."""
    a, b = np.linspace(-0.204, 0.204, 25), np.linspace(-0.079, 0.092, 13)
    rows = [[at(x, y, 0.0125 - 0.010 * (y / 0.09) - 0.05 * x * x) for x in a] for y in b[::-1]]
    p = np.array(rows)
    uv = np.stack(np.meshgrid(a, b[::-1]), -1)
    return grid("glass_gauge", p, uv)


def column():
    """Shroud between the cluster and the wheel, with the two stalks."""
    parts = []
    hub, back = np.array([X, 0.085, 0.760]), np.array([X, 0.320, 0.700])
    path = np.linspace(hub, back, 14)
    outline = rounded_rect(0.108, 0.094, 0.040, 10)
    parts.append(sweep("plastic", path, outline, scale=np.linspace(0.90, 1.10, 14)))
    parts.append(sweep("aluminum_dark", np.linspace(hub, hub + (back - hub) * 0.02, 3), rounded_rect(0.100, 0.086, 0.036, 10)))
    for side in (-1, 1):
        root = np.array([X + side * 0.046, 0.128, 0.760])
        end = np.array([X + side * 0.152, 0.098, 0.782])
        arm = smooth_path([root, root + (end - root) * 0.5 + [0, 0, 0.004], end], count=14)
        parts.append(sweep("plastic", arm, rounded_rect(0.0165, 0.0115, 0.0050, 6), scale=np.linspace(1.05, 0.85, 14)))
        tip = lathe("rubber", [(0.0, 0.0), (0.0066, 0.0), (0.0074, 0.0008), (0.0074, 0.020), (0.0066, 0.0212), (0.0, 0.0214)], ridges=22, depth=0.0005, ridge_from=0.007)
        d = unit(end - root)
        r = unit(np.cross([0, 0, 1], d))
        parts.append(tip.moved(end - d * 0.002, r, np.cross(d, r), d))
    return parts


def build():
    return [*(dial(n) for n in DIALS), cowl(), plate(), lens(), column()]
