"""The center: three small gauges, the screen, switches and climate knobs, the raised console, gear gate and handbrake."""

import numpy as np

from dash import small_box
from kit import Surface, circle, disc, face_on, flat, frame, grid, icon, lathe, merge, panel, rounded_rect, seam, slab, smooth_path, stitches, sweep, unit

# The stack faces a little toward the driver.
YAW = np.radians(9)
STACK_N = unit([-np.sin(YAW), -np.cos(YAW) * 0.968, 0.25])
STACK_O = np.array([0.046, 0.2885, 0.7350])
SR, SU, SN = frame(STACK_N)

GATE_O = np.array([0.0300, 0.0850, 0.6650])
GATE_N = unit([0, -0.16, 1])
GR, GU, GN = frame(GATE_N, up=[0, 1, 0])
# Gate slots: spacing between planes, and how far a gear is from neutral.
PLANE, THROW = 0.0270, 0.0300
LEVER_PIVOT = GATE_O - GN * 0.052


def on_stack(mesh, a, b, c=0.0):
    return mesh.moved(STACK_O + SR * a + SU * b + SN * c, SR, SU, SN)


def gauges():
    """Oil temperature, oil pressure and coolant on top of the dash, each turned to the driver's eyes."""
    parts, needles = [], []
    eye = np.array([-0.37, -0.42, 1.10])
    for name, x in (("oil", -0.0480), ("pressure", 0.0270), ("water", 0.1020)):
        o = np.array([x, 0.3270 + 0.010 * x, 0.9265])
        n = unit((eye - o) * [1, 1, 0.55])
        r, u, n = frame(n)
        put = lambda m, a=0.0, b=0.0, c=0.0: m.moved(o + r * a + u * b + n * c, r, u, n)
        radius = 0.0245
        barrel = [(radius + 0.0003, -0.0125), (radius + 0.0012, -0.0060), (radius + 0.0020, 0.0002), (radius + 0.0046, 0.0006), (radius + 0.0050, -0.0008), (radius + 0.0050, -0.0300), (radius + 0.0030, -0.0420), (0.0, -0.0440)]
        parts.append(put(lathe("aluminum_dark", barrel[::-1], 72, sharp=40)))
        parts.append(put(lathe("chrome", [(radius + 0.0018, 0.0), (radius + 0.0024, 0.0012), (radius + 0.0036, 0.0016), (radius + 0.0046, 0.0008), (radius + 0.0046, 0.0)][::-1], 72, sharp=60)))
        parts.append(put(disc(f"dial_{name}", radius + 0.0004, 64), c=-0.0122))
        parts.append(put(lathe("glass_gauge", [(0.0, 0.0011), (radius * 0.5, 0.0009), (radius + 0.0018, -0.0002)][::-1], 48)))
        length, tail = radius * 0.80, 0.0050
        p = np.array([[(-w, y, 0.0020), (0, y, 0.0028), (w, y, 0.0020)] for y, w in ((-tail, 0.0006), (0, 0.0009), (length * 0.6, 0.0006), (length, 0.00025))])
        hub = lathe("plastic_black", [(0.0040, 0.0012), (0.0042, 0.0032), (0.0034, 0.0038), (0.0, 0.0040)], 32)
        needles.append((f"needle_{name}", [grid("needle", p, np.stack([p[..., 0], p[..., 1]], -1), flip=True, sharp=20), hub], o - n * 0.0122, (r, u, n)))
    # A low leather saddle ties the three together.
    xs = np.linspace(-0.093, 0.147, 7)
    hump = lambda y, z, k: [(x, y + 0.010 * x, z - k * ((x - 0.027) / 0.12) ** 4) for x in xs]
    s = Surface([hump(0.445, 0.9060, 0.001), hump(0.400, 0.9180, 0.010), hump(0.360, 0.9240, 0.017), hump(0.338, 0.9180, 0.014), hump(0.327, 0.9040, 0.006), hump(0.324, 0.8960, 0.001)])
    parts.append(panel("leather_black", s, roll=0.004, step=0.009, flange=0.004, open_edges="top bottom", seams_u=[0.30]))
    parts.extend(seam(s, (0.30, 0), (0.30, 1), count=100, roll=0.004, plain=True))
    return parts, needles


def stack():
    parts = []
    w, h = 0.262, 0.196
    # Surround: satin black with a hairline of metal around it.
    parts.append(on_stack(slab("plastic", rounded_rect(w, h, 0.012, 8), 0.030, bevel=0.0022), 0, 0, 0))
    ring = np.column_stack([rounded_rect(w + 0.0016, h + 0.0016, 0.0128, 8), np.zeros(36)])[::-1]
    parts.append(on_stack(sweep("aluminum", ring, circle(0.0011, 10), side=(0, 0, 1), closed_path=True), 0, 0, -0.0012))

    # Screen: glossy glass with a dark border, the picture just behind it.
    y = 0.0480
    parts.append(on_stack(slab("piano", rounded_rect(0.2380, 0.0900, 0.0070, 8), 0.004, bevel=0.0010), 0, y, 0.0026))
    parts.append(on_stack(flat("screen_main", 0.2220, 0.0740), 0, y + 0.0015, 0.00272))

    # A row of metal toggles between two guard rails.
    y = -0.0150
    parts.append(on_stack(slab("piano", rounded_rect(0.2380, 0.0250, 0.0060, 6), 0.004, bevel=0.0008), 0, y, 0.0014))
    for k in range(8):
        a = -0.1022 + k * 0.0292
        if k in (3, 4):
            continue
        lever = slab("aluminum", rounded_rect(0.0086, 0.0170, 0.0036, 6), 0.0042, bevel=0.0012)
        tilt = np.radians(17 if k % 3 else -13)
        turn = np.array([[1, 0, 0], [0, np.cos(tilt), np.sin(tilt)], [0, -np.sin(tilt), np.cos(tilt)]])
        lever.points = lever.points @ turn
        parts.append(on_stack(lever, a, y, 0.0066))
        parts.append(on_stack(icon(16 + k, 0.0068), a, y - 0.0170, 0.0004))
        for side in (-1, 1):
            guard = sweep("aluminum_dark", smooth_path([(side * 0.0092, -0.0085, 0.0014), (side * 0.0092, -0.0050, 0.0078), (side * 0.0092, 0.0050, 0.0078), (side * 0.0092, 0.0085, 0.0014)], count=16), circle(0.0009, 8), side=(1, 0, 0))
            parts.append(on_stack(guard, a, y))
    # Hazard lights in the middle.
    parts.append(on_stack(slab("rubber", rounded_rect(0.0480, 0.0165, 0.0050, 6), 0.0040, bevel=0.0010), 0, y, 0.0036))
    parts.append(on_stack(icon(24, 0.0110), 0, y, 0.0037))

    # Climate: three knurled knobs with a dark window in each.
    y = -0.0640
    for k, a in enumerate((-0.0800, 0.0, 0.0800)):
        r = 0.0212
        knob = [(r + 0.0030, 0.0004), (r + 0.0030, 0.0022), (r + 0.0002, 0.0030), (r, 0.0040), (r - 0.0004, 0.0150), (r - 0.0014, 0.0162), (r - 0.0040, 0.0164), (r - 0.0048, 0.0154), (r - 0.0052, 0.0136)]
        parts.append(on_stack(lathe("aluminum", knob, ridges=60, depth=0.00055, ridge_from=r - 0.0008, sharp=35), a, y))
        parts.append(on_stack(disc("piano", r - 0.0050, 48), a, y, 0.0138))
        parts.append(on_stack(icon(48 + k, 0.0205), a, y, 0.0139))
    for a in (-0.0400, 0.0400):
        parts.append(on_stack(slab("rubber", rounded_rect(0.0190, 0.0130, 0.0040, 5), 0.0032, bevel=0.0008), a, y + 0.0095, 0.0030))
        parts.append(on_stack(slab("rubber", rounded_rect(0.0190, 0.0130, 0.0040, 5), 0.0032, bevel=0.0008), a, y - 0.0095, 0.0030))
        parts.append(on_stack(icon(25 if a < 0 else 27, 0.0080), a, y + 0.0095, 0.0031))
        parts.append(on_stack(icon(26 if a < 0 else 28, 0.0080), a, y - 0.0095, 0.0031))
    return parts


def tunnel():
    """The raised bridge between the seats, wrapped in tan leather with a carbon deck."""
    parts = []
    # Deck: from the stack down past the shifter to the armrest.
    xs = np.array([-0.0700, -0.0450, 0.0300, 0.1050, 0.1300])
    line = lambda y, z, k=0.004: [(x, y, z - k * ((x - 0.03) / 0.10) ** 2) for x in xs]
    deck = Surface([line(0.2580, 0.6440, 0.001), line(0.2350, 0.6555, 0.001), line(0.1900, 0.6655, 0.001), line(0.1000, 0.6590, 0.001), line(0.0100, 0.6450, 0.001), line(-0.0380, 0.6330, 0.002), line(-0.0700, 0.6100, 0.004), line(-0.0950, 0.5850, 0.004), line(-0.1300, 0.5740, 0.004)])
    parts.append(panel("carbon", deck, roll=0.0030, step=0.010, flange=0.006))
    # Sides.
    for s, x0, x1 in ((-1, -0.0740, -0.1250), (1, 0.1340, 0.1850)):
        rows = []
        for t, drop in ((0.0, 0.0), (0.12, 0.012), (0.45, 0.075), (0.8, 0.19), (1.0, 0.30)):
            rows.append([(x0 + (x1 - x0) * t, y, z - drop) for y, z in ((0.300, 0.655), (0.190, 0.6635), (0.100, 0.6570), (0.010, 0.6430), (-0.050, 0.6240), (-0.095, 0.5840), (-0.200, 0.5760), (-0.420, 0.5760), (-0.620, 0.5700))])
        surface = Surface(rows)
        parts.append(panel("leather_tan", surface, roll=0.0055, step=0.014, flip=s < 0, seams_u=[0.10]))
        parts.extend(seam(surface, (0.10, 0), (0.10, 1), material="thread_dark", flip=s < 0, count=260, plain=True))
    # Hairlines of metal where carbon meets leather.
    for x in (-0.0722, 0.1322):
        edge = smooth_path([(x, y, z) for y, z in ((0.2560, 0.6445), (0.2350, 0.6560), (0.1900, 0.6655), (0.1000, 0.6592), (0.0100, 0.6452), (-0.0380, 0.6325), (-0.0700, 0.6085), (-0.0950, 0.5835), (-0.1300, 0.5722))], step=0.008)
        parts.append(sweep("aluminum", edge, rounded_rect(0.0024, 0.0030, 0.0010, 3)))

    # Armrest: a padded lid with a sewn border.
    xs = np.linspace(-0.0720, 0.1320, 6)
    crown = lambda y, z: [(x, y, z - 0.011 * ((x - 0.03) / 0.10) ** 4) for x in xs]
    lid = Surface([crown(-0.1360, 0.5860), crown(-0.1450, 0.6020), crown(-0.1750, 0.6090), crown(-0.3000, 0.6100), crown(-0.4300, 0.6070), crown(-0.4550, 0.5900)])
    parts.append(panel("leather_black", lid, roll=0.007, step=0.012, seams_v=[0.10, 0.90]))
    for v in (0.10, 0.90):
        parts.extend(seam(lid, (0, v), (1, v), count=150, roll=0.007, plain=True))
    return parts


def gate():
    """The open gate: a polished plate with a slot for every gear, and rubber lips under it."""
    put = lambda m, a=0.0, b=0.0, c=0.0: m.moved(GATE_O + GR * a + GU * b + GN * c, GR, GU, GN)
    r = 0.0056
    xs = (-PLANE, 0.0, PLANE)
    top, low = THROW + r, -THROW - r

    # One outline that runs around the H, every corner rounded.
    def slot():
        path = []
        reverse_x = PLANE * 2
        cols = [*xs, reverse_x]
        # Along the top from left to right, dipping into each slot, then back along the bottom.
        for k, x in enumerate(cols):
            up = top if k < 3 else None
            if up:
                path += [(x - r, r), (x - r, up - r)] + [(x + np.cos(a) * r, up - r + np.sin(a) * r) for a in np.linspace(np.pi, 0, 9)[1:-1]] + [(x + r, up - r), (x + r, r)]
        path += [(reverse_x, r)] + [(reverse_x + np.cos(a) * r, np.sin(a) * r) for a in np.linspace(np.pi / 2, 0, 6)[1:]]
        for k, x in reversed(list(enumerate(cols))):
            path += [(x + r, -r), (x + r, low + r)] + [(x + np.cos(a) * r, low + r + np.sin(a) * r) for a in np.linspace(0, -np.pi, 9)[1:-1]] + [(x - r, low + r), (x - r, -r)]
        return np.array(path)
    hole = slot()
    keep = np.concatenate([[True], np.linalg.norm(np.diff(hole, axis=0), axis=1) > 1e-6])
    hole = hole[keep]

    plate_w, plate_h, shift = 0.1280, 0.0980, PLANE / 2
    outline = rounded_rect(plate_w, plate_h, 0.0110, 8) + [shift, 0]
    parts = [put(slab("aluminum", outline, 0.0046, bevel=0.0010, holes=[hole]), 0, 0, 0.0040)]
    parts.append(put(slab("rubber", rounded_rect(plate_w - 0.010, plate_h - 0.010, 0.008, 6) + [shift, 0], 0.002, bevel=0.0003, steps=1), 0, 0, -0.0110))
    parts.append(put(slab("aluminum_dark", rounded_rect(plate_w + 0.0050, plate_h + 0.0050, 0.0130, 8) + [shift, 0], 0.0050, bevel=0.0014), 0, 0, 0.0012))
    for a in (-1, 1):
        for b in (-1, 1):
            bolt = lathe("chrome", [(0.0036, 0.0), (0.0036, 0.0016), (0.0030, 0.0022), (0.0018, 0.0022), (0.0017, 0.0008), (0.0, 0.0008)], 6 * 6, sharp=30)
            parts.append(put(bolt, shift + a * 0.0560, b * 0.0415, 0.0040))
    # Numbers beside each slot, engraved and filled.
    for cell, x, y in ((52, -PLANE, 1), (53, -PLANE, -1), (54, 0, 1), (55, 0, -1), (56, PLANE, 1), (57, PLANE, -1), (58, PLANE * 2, -1)):
        parts.append(put(icon(cell, 0.0075), x + (0.0112 if y > 0 else 0.0), y * (THROW + 0.0005) if y > 0 else -THROW - 0.0108, 0.0042))
    return parts


def lever():
    """The gear lever, drawn upright around its pivot, neutral, in the middle plane."""
    rod = lathe("chrome", [(0.0044, 0.0), (0.0044, 0.0700), (0.0040, 0.0900), (0.0038, 0.1180)], 32)
    collar = lathe("aluminum_dark", [(0.0062, 0.1080), (0.0074, 0.1100), (0.0074, 0.1180), (0.0064, 0.1200)], ridges=26, depth=0.0004, ridge_from=0.007)
    # A turned aluminum knob: a ball flattened on top, with a leather band to hold.
    knob = [(0.0060, 0.1200), (0.0110, 0.1212), (0.0170, 0.1262), (0.0206, 0.1330), (0.0220, 0.1410)]
    band = [(0.0220, 0.1410), (0.0227, 0.1418), (0.0232, 0.1470), (0.0227, 0.1522), (0.0220, 0.1530)]
    top = [(0.0220, 0.1530), (0.0214, 0.1590), (0.0194, 0.1650), (0.0160, 0.1692), (0.0120, 0.1712), (0.0118, 0.1706), (0.0, 0.1706)]
    parts = [rod, collar, lathe("aluminum", knob, 72), lathe("leather_grip", band, 72), lathe("aluminum", top, 72)]
    parts.append(disc("piano", 0.0116, 40).moved((0, 0, 0.1709)))
    parts.append(icon(59, 0.0190).moved((0, 0, 0.17105)))
    a = np.linspace(0, 2 * np.pi, 90)
    ring = np.column_stack([np.cos(a) * 0.0233, np.sin(a) * 0.0233, np.full(90, 0.1470)])
    parts.append(stitches("thread", ring, np.column_stack([np.cos(a), np.sin(a), 0 * a]), pitch=0.0052, length=0.0036, lean=0.7))
    return parts


def small_controls():
    """Start button, drive selector and seat heaters around the gate."""
    parts = []
    o, n = np.array([-0.0350, 0.1960, 0.6660]), unit([0, -0.1, 1])
    r, u, n = frame(n, up=[0, 1, 0])
    put = lambda m, c=0.0: m.moved(o + n * c, r, u, n)
    parts.append(put(lathe("aluminum", [(0.0205, 0.0), (0.0205, 0.0030), (0.0192, 0.0044), (0.0172, 0.0044), (0.0166, 0.0034), (0.0166, 0.0)], 64)))
    parts.append(put(lathe("anodized_red", [(0.0162, 0.0), (0.0162, 0.0046), (0.0150, 0.0058), (0.0120, 0.0052), (0.0, 0.0044)], 64)))
    parts.append(put(icon(60, 0.0215), 0.0060))

    o = np.array([0.0900, 0.1960, 0.6665])
    put = lambda m, c=0.0: m.moved(o + n * c, r, u, n)
    parts.append(put(lathe("aluminum", [(0.0190, 0.0), (0.0190, 0.0150), (0.0180, 0.0164), (0.0155, 0.0166), (0.0148, 0.0158)], ridges=48, depth=0.0006, ridge_from=0.0185)))
    parts.append(put(disc("piano", 0.0150, 40), 0.0159))
    parts.append(put(icon(61, 0.0200), 0.0160))
    parts.append(put(lathe("plastic_black", [(0.0235, 0.0), (0.0235, 0.0014), (0.0222, 0.0022), (0.0190, 0.0022)], 64)))
    return parts


def handbrake():
    """A proper lever, leather and aluminum, lying along the tunnel. Drawn along +Y from its hinge."""
    path = smooth_path([(0, 0, 0), (0, 0.06, 0.004), (0, 0.14, 0.012), (0, 0.205, 0.016)], count=30)
    parts = [sweep("aluminum", path[:14], rounded_rect(0.0150, 0.0230, 0.0055, 6), scale=np.linspace(1.0, 0.92, 14)),
             sweep("leather_grip", path[13:29], rounded_rect(0.0215, 0.0265, 0.0105, 9), scale=np.concatenate([[0.86, 0.97], np.ones(12), [0.98, 0.9]]))]
    normals = np.tile([0, 0, 1.0], (16, 1))
    parts.append(stitches("thread", path[13:29] + [0, 0, 0.0134], normals, lean=0.6))
    ahead = unit(path[-1] - path[-3])
    side = np.array([1.0, 0, 0])
    up = np.cross(side, ahead)
    button = lathe("aluminum", [(0.0, 0.0), (0.0062, 0.0), (0.0062, 0.0085), (0.0052, 0.0100), (0.0, 0.0104)][::-1], 32)
    parts.append(button.moved(path[-2], side, up * -1, ahead))
    return parts


HANDBRAKE_O = np.array([0.1010, -0.1080, 0.6080])


def build():
    trio, needles = gauges()
    return [trio, stack(), tunnel(), gate(), small_controls()], needles
