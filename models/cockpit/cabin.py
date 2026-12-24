"""The rest of the cabin: doors, pillars, roof lining, mirrors, seats, floor and pedals."""

import numpy as np

from dash import small_box
from kit import Surface, circle, disc, ellipse, face_on, flat, frame, grid, icon, lathe, merge, panel, rounded_rect, seam, slab, smooth_path, stitches, sweep, unit


def door(side):
    """One door card, seen from inside. Written for the right side and mirrored for the left."""
    parts = []
    ys = np.array([0.560, 0.400, 0.200, 0.000, -0.250, -0.500, -0.760, -0.960])
    line = lambda x, z, dx=None, dz=None: [(x + (dx[i] if dx is not None else 0), y, z + (dz[i] if dz is not None else 0)) for i, y in enumerate(ys)]
    lift = np.array([0.0, 0.002, 0.004, 0.006, 0.010, 0.018, 0.030, 0.040])

    # Upper roll along the window, black leather.
    top = Surface([line(0.795, 0.862, dz=lift), line(0.770, 0.8725, dz=lift), line(0.748, 0.866, dz=lift), line(0.736, 0.845, dz=lift), line(0.738, 0.818, dz=lift), line(0.745, 0.802, dz=lift)])
    parts.append(panel("leather_black", top, roll=0.004, step=0.014, open_edges="top left right", seams_u=[0.60]))
    parts.extend(seam(top, (0.60, 0), (0.60, 1), count=280, roll=0.0001, plain=True))

    # Dark backing behind the joint, so no daylight shows through it.
    parts.append(panel("plastic_black", [line(0.7580, 0.838, dz=lift), line(0.7600, 0.810, dz=lift), line(0.7600, 0.770, dz=lift), line(0.7680, 0.700)], roll=0.001, step=0.05, flange=0))

    # The blade continues from the dash.
    blade = smooth_path(line(0.7415, 0.7925, dz=lift), step=0.014)
    parts.append(sweep("aluminum", blade, rounded_rect(0.0100, 0.0065, 0.0022, 4)))

    glow = smooth_path(line(0.7425, 0.7868, dz=lift), step=0.03)
    parts.append(sweep("light_line", glow, rounded_rect(0.0040, 0.0024, 0.0011, 2)))

    # Tan insert, dished behind the armrest.
    insert = Surface([line(0.7440, 0.785, dz=lift), line(0.7480, 0.760, dz=lift), line(0.7620, 0.715, dz=lift * 0.6), line(0.7640, 0.670), line(0.7520, 0.640)])
    parts.append(panel("leather_tan", insert, roll=0.005, step=0.014, open_edges="left right", seams_v=[0.36, 0.66]))
    for v in (0.36, 0.66):
        parts.extend(seam(insert, (0, v), (1, v), material="thread_dark", count=60, plain=True))

    # Armrest: a long black shelf.
    out = np.array([0.050, 0.020, 0.0, -0.004, -0.004, 0.0, 0.020, 0.050])
    rest = Surface([line(0.7560, 0.642), line(0.7300, 0.6450, dx=out * 0.4), line(0.6900, 0.6430, dx=out * 0.8), line(0.6700, 0.6330, dx=out), line(0.6680, 0.6100, dx=out), line(0.6900, 0.5900, dx=out * 0.6), line(0.7300, 0.5780, dx=out * 0.3)])
    parts.append(panel("leather_black", rest, roll=0.005, step=0.014, open_edges="left right", seams_u=[0.36]))
    parts.extend(seam(rest, (0.36, 0), (0.36, 1), count=260, roll=0.0001, plain=True))
    parts.append(panel("plastic", [line(0.7340, 0.580), line(0.7440, 0.540), line(0.7520, 0.440), line(0.7520, 0.340), line(0.7600, 0.300)], roll=0.003, step=0.03, open_edges="left right"))

    # Speaker: a metal grille of real holes would cost a fortune in triangles, so it is a dark disc under fine bars.
    o, n = np.array([0.7490, 0.330, 0.470]), unit([-1, -0.05, 0.05])
    r, u, n = frame(n)
    parts.append(lathe("aluminum_dark", [(0.0820, 0.0), (0.0820, 0.0040), (0.0800, 0.0055), (0.0770, 0.0050), (0.0760, 0.0030)], 96).moved(o, r, u, n))
    parts.append(slab("speaker", circle(0.0768, 72), 0.002, bevel=0.0004, steps=1).moved(o + n * 0.0036, r, u, n))

    # Release handle and window switches.
    path = smooth_path([(0.7440, 0.215, 0.722), (0.7230, 0.200, 0.726), (0.7200, 0.140, 0.730), (0.7240, 0.090, 0.731), (0.7440, 0.078, 0.731)], count=30)
    parts.append(sweep("aluminum", path, rounded_rect(0.0135, 0.0085, 0.0036, 6)))
    for k in range(2):
        parts.append(small_box("rubber", (0.6960, 0.060 - 0.034 * k, 0.6455), (0.0165, 0.0250, 0.0070), 0.0012))
        parts.append(face_on(icon(44 + k, 0.0085), (0.6960, 0.060 - 0.034 * k, 0.6492), (0, 0, 1), up=(0, 1, 0)))
    return [m.mirrored() if side < 0 else m for m in flatten(parts)]


def flatten(parts):
    out = []
    for p in parts:
        out.extend(flatten(p) if isinstance(p, (list, tuple)) else [p])
    return out


# Inner faces of the exterior's windows, from models/coupe.py.
A_FOOT, A_HEAD = np.array([0.690, 0.606, 0.8900]), np.array([0.592, -0.046, 1.1420])


def pillar_a(side):
    """Suede-wrapped windshield pillar."""
    base = [A_FOOT + [0.012, 0.075, -0.030], A_FOOT + [0.004, 0, 0], (A_FOOT + A_HEAD) / 2 + [0.012, 0, 0.012], A_HEAD, A_HEAD + [-0.004, -0.120, 0.026]]
    path = smooth_path(base, count=44)
    outline = np.array([(-0.016, -0.014), (-0.019, 0.000), (-0.015, 0.012), (-0.003, 0.017), (0.013, 0.015), (0.022, 0.005), (0.021, -0.009), (0.010, -0.017), (-0.005, -0.018)])
    ring = smooth_path(np.column_stack([outline, np.zeros(9)]), count=33, closed=True)[:-1, :2]
    parts = [sweep("suede", path, ring, side=(-0.5, 0.35, 0.8), sharp=70)]
    return [m.mirrored() if side < 0 else m for m in parts]


def roof():
    """Suede lining, windshield header with visors, roof rails and rear pillars."""
    parts = []
    xs = np.array([-0.575, -0.420, -0.200, 0.0, 0.200, 0.420, 0.575])
    line = lambda y, z, drop: [(x, y, z - drop * (abs(x) / 0.575) ** 2.6) for x in xs]
    lining = Surface([line(0.010, 1.2090, 0.060), line(-0.060, 1.2250, 0.062), line(-0.200, 1.2420, 0.066), line(-0.400, 1.2480, 0.070), line(-0.650, 1.2360, 0.072), line(-0.850, 1.2080, 0.066), line(-0.990, 1.1680, 0.055)])
    parts.append(panel("suede_light", lining, roll=0.006, step=0.03, open_edges="bottom left right"))
    for s in (-1, 1):
        rail = smooth_path([(s * 0.588, 0.005, 1.146), (s * 0.592, -0.150, 1.163), (s * 0.588, -0.400, 1.170), (s * 0.582, -0.700, 1.158), (s * 0.590, -1.000, 1.110), (s * 0.640, -1.220, 1.030), (s * 0.700, -1.340, 0.950)], count=60)
        parts.append(sweep("suede_light", rail, rounded_rect(0.058, 0.040, 0.016, 6), scale=np.interp(np.linspace(0, 1, 60), [0, 0.5, 0.8, 1], [0.9, 1.0, 1.9, 2.6]), sharp=70))
        parts.extend(visor(s))
    # Header behind the top of the glass.
    header = smooth_path([(x, 0.006, 1.2085 - 0.060 * (abs(x) / 0.575) ** 2.6) for x in np.linspace(-0.585, 0.585, 9)], count=50)
    parts.append(sweep("suede_light", header, rounded_rect(0.030, 0.012, 0.0055, 5)))
    # Reading lamp and switches between the visors.
    parts.append(face_on(slab("plastic_black", rounded_rect(0.120, 0.070, 0.012, 6), 0.010, bevel=0.002), (0, -0.115, 1.2190), (0, -0.10, -1), up=(0, 1, 0)))
    for x in (-0.034, 0.034):
        parts.append(face_on(slab("plastic_white", rounded_rect(0.034, 0.024, 0.006, 5), 0.003, bevel=0.0008), (x, -0.118, 1.2170), (0, -0.10, -1), up=(0, 1, 0)))
    return parts


EYE = np.array([-0.37, -0.42, 1.115])


def aimed(o, view):
    """Which way a mirror at `o` must face for the driver to look along `view` in it."""
    return unit(unit(EYE - o) + unit(view))


def visor(side):
    """Sun visor, folded up: a stiff padded board with a sewn border, on a pin at its outer front corner."""
    drop = lambda x: 0.060 * (abs(x) / 0.575) ** 2.6
    x0, x1 = 0.118, 0.492
    a, b = np.array([x0, -0.0760, 1.2150 - drop(x0)]), np.array([x1, -0.0760, 1.2150 - drop(x1)])
    r = unit(b - a)
    slope = unit([0, -0.150, 0.0285])
    n = unit(np.cross(slope, r))
    n = n if n[2] < 0 else -n
    u = unit(np.cross(n, r))
    o = (a + b) / 2 + n * 0.0070
    w, h = 0.374, 0.146
    put = lambda m, c=0.0: m.moved(o + n * c, r, u, n)
    parts = [put(slab("suede_light", rounded_rect(w, h, 0.026, 8), 0.0125, bevel=0.0056, steps=5))]
    ring = np.column_stack([rounded_rect(w - 0.020, h - 0.020, 0.018, 8), np.zeros(36)])
    ring = smooth_path(ring, count=260, closed=True)
    parts.append(put(stitches("thread_dark", ring, np.tile([0, 0, 1.0], (len(ring), 1)), pitch=0.0066, plain=True), 0.0002))
    label = flat("label_visor", 0.084, 0.039)
    # Print must read from the driver's side: right is right, and up is toward the glass.
    parts.append(label.moved(o + n * 0.0007 + r * 0.105 + u * -0.028, r if r[0] > 0 else -r, unit(np.cross(n, r if r[0] > 0 else -r)), n))
    pin = b + slope * -0.050 + n * 0.004
    parts.append(sweep("plastic", smooth_path([pin - r * 0.030, pin + r * 0.030, pin + r * 0.052 - n * 0.014], count=14), circle(0.0052, 14)))
    if side < 0:
        parts = [m.mirrored() for m in parts]
        # A mirrored label would read backwards.
        for m in parts:
            if m.material == "label_visor":
                m.uv = np.column_stack([1 - m.uv[:, 0], m.uv[:, 1]])
    return parts


MIRROR_O = np.array([0.0, 0.158, 1.1480])
MIRROR_N = aimed(MIRROR_O, [0.0, -1.0, -0.055])


def mirrors():
    """Center, axes and size of each pane, for the game to work out what it shows."""
    out = {"mirror_center": (MIRROR_O + MIRROR_N * 0.0012, frame(MIRROR_N), 0.232, 0.062)}
    for side, name in ((-1, "mirror_left"), (1, "mirror_right")):
        o = np.array([side * 0.975, 0.2900, 0.9450])
        out[name] = (o, frame(aimed(o, [side * 0.075, -1.0, -0.030])), 0.152, 0.080)
    return out


def door_mirror(side):
    """Glass for the mirror housings on the outside of the body, turned toward the driver in a wedge-shaped bezel."""
    o = np.array([side * 0.975, 0.2900, 0.9450])
    r, u, n = frame(aimed(o, [side * 0.075, -1.0, -0.030]))
    w, h = 0.152, 0.080
    ring = rounded_rect(w, h, 0.022, 8)
    pane = o + ring[:, :1] * r + ring[:, 1:] * u
    wide = rounded_rect(w + 0.012, h + 0.012, 0.027, 8)
    lip = o + wide[:, :1] * r + wide[:, 1:] * u - n * 0.0010
    crest = o + (wide * 0.985)[:, :1] * r + (wide * 0.985)[:, 1:] * u + n * 0.0022
    # The bezel runs back to the flat rear face of the housing.
    base = np.column_stack([o[0] + (wide * 1.03)[:, 0], np.full(len(wide), 0.3120), o[2] + (wide * 1.03)[:, 1]])
    rows = np.array([np.concatenate([x, x[:1]]) for x in (pane - n * 0.002, pane + n * 0.0004, crest, lip, base)])
    bezel = grid("plastic", rows, rows[..., [0, 2]], flip=True, sharp=40)
    glass = slab("mirror_left" if side < 0 else "mirror_right", ring * 0.995, 0.002, bevel=0.0006, back=False)
    glass.uv = glass.points[:, :2] / [w, h] + 0.5
    return [bezel, glass.moved(o, r, u, n)]


def mirror():
    """Rear view mirror: a frameless oval of glass in a black shell, on a stalk from the windshield."""
    r, u, n = frame(MIRROR_N)
    put = lambda m, c=0.0: m.moved(MIRROR_O + n * c, r, u, n)
    w, h = 0.232, 0.062
    outline = rounded_rect(w, h, 0.026, 12)
    rows = []
    for scale, z in ((1.0, 0.0), (1.012, -0.004), (1.0, -0.014), (0.90, -0.026), (0.60, -0.034), (0.02, -0.036)):
        ring = np.column_stack([outline * [1 - (1 - scale) * 0.55, scale], np.full(len(outline), z)])
        rows.append(np.concatenate([ring, ring[:1]]))
    p = np.array(rows)
    shell = grid("plastic", p, p[..., :2], flip=False, sharp=50)
    glass = slab("mirror_center", outline * [0.985, 0.95], 0.003, bevel=0.0010, back=False)
    glass.uv = glass.points[:, :2] / [w, h] + 0.5
    stalk = smooth_path([MIRROR_O - n * 0.030, MIRROR_O - n * 0.045 + [0, 0.012, 0.016], (0.0, 0.232, 1.1405)], count=16)
    parts = [put(shell), put(glass, 0.0012), sweep("plastic", stalk, circle(0.0085, 16))]
    parts.append(face_on(lathe("plastic", [(0.0230, 0.0), (0.0230, 0.004), (0.018, 0.009), (0.0, 0.010)], 40), (0.0, 0.236, 1.1400), unit([0, -0.42, -0.90])))
    # Rain and light sensors live in a box between the mirror and the glass.
    box = slab("plastic", rounded_rect(0.062, 0.078, 0.014, 6), 0.026, bevel=0.005, steps=4)
    parts.append(face_on(box, (0.0, 0.205, 1.1310), unit([0, -0.55, -0.83])))
    return parts


def seat(x):
    """A sports seat: carbon shell, tan leather, a pierced and channeled middle, and side wings that hold you in."""
    parts = []
    vs = np.array([-1.0, -0.94, -0.84, -0.72, -0.60, -0.48, -0.24, 0.0, 0.24, 0.48, 0.60, 0.72, 0.84, 0.94, 1.0])
    ease = lambda a, b, t: (lambda q: q * q * (3 - 2 * q))(np.clip((t - a) / (b - a), 0, 1))
    wings = ease(0.46, 0.80, np.abs(vs)) * (1 - 0.45 * ease(0.86, 1.0, np.abs(vs)))

    back = []
    lean = np.array([0, 0.955, 0.295])
    for wide, side, y, z in ((0.150, 0.012, -0.905, 1.075), (0.205, 0.022, -0.895, 1.035), (0.262, 0.060, -0.868, 0.955), (0.278, 0.092, -0.830, 0.850), (0.272, 0.104, -0.785, 0.715),
                             (0.258, 0.108, -0.742, 0.575), (0.250, 0.100, -0.712, 0.475), (0.245, 0.080, -0.700, 0.415)):
        back.append([(x + v * wide, y, z) + lean * rise * side for v, rise in zip(vs, wings)])
    s = Surface(back)
    parts.append(panel("leather_tan", s, roll=0.012, step=0.018, seams_v=[0.265, 0.735], ribs=(9, 0.0060, 0.265, 0.735), center=("leather_tan_pierced", 0.265, 0.735)))
    for v in (0.265, 0.735):
        parts.extend(seam(s, (0, v), (1, v), material="thread_dark", count=160, roll=0.012, plain=True))

    base = []
    for wide, side, y, z in ((0.235, 0.060, -0.700, 0.398), (0.252, 0.082, -0.580, 0.386), (0.262, 0.088, -0.420, 0.396), (0.258, 0.070, -0.290, 0.416), (0.246, 0.040, -0.205, 0.420), (0.238, 0.020, -0.178, 0.402), (0.236, 0.012, -0.170, 0.370)):
        base.append([(x + v * wide, y, z + rise * side) for v, rise in zip(vs, wings)])
    s = Surface(base)
    parts.append(panel("leather_tan", s, roll=0.012, step=0.018, seams_v=[0.265, 0.735], ribs=(7, 0.0055, 0.265, 0.735), center=("leather_tan_pierced", 0.265, 0.735)))
    for v in (0.265, 0.735):
        parts.extend(seam(s, (0, v), (1, v), material="thread_dark", count=130, roll=0.012, plain=True))

    # Headrest, with openings for a harness on either side of its neck.
    xs = np.linspace(-1, 1, 7)
    row = lambda half, y, z, bulge: [(x + a * half, y + bulge * (1 - a * a), z - 0.018 * abs(a) ** 3) for a in xs]
    head = Surface([row(0.095, -0.975, 1.196, 0.0), row(0.112, -0.945, 1.192, 0.014), row(0.122, -0.925, 1.165, 0.026), row(0.126, -0.918, 1.120, 0.030), row(0.122, -0.920, 1.085, 0.022), row(0.112, -0.930, 1.064, 0.006)])
    parts.append(panel("leather_black", head, roll=0.010, step=0.014, seams_u=[0.80]))
    parts.extend(seam(head, (0.80, 0), (0.80, 1), count=60, roll=0.010, plain=True))
    shell = Surface([[(px, py - 0.060, pz + 0.012) for px, py, pz in line] for line in back])
    parts.append(panel("carbon", shell, roll=0.004, step=0.035))
    return parts


def belts():
    """Webbing down each door pillar, and the passenger's buckle by the tunnel. The driver wears the other, see driver.py."""
    parts = []
    for side in (-1, 1):
        path = smooth_path([(side * 0.612, -0.735, 1.085), (side * 0.630, -0.725, 0.960), (side * 0.668, -0.705, 0.780), (side * 0.690, -0.690, 0.560), (side * 0.700, -0.680, 0.400)], count=40)
        parts.append(sweep("belt", path, rounded_rect(0.0480, 0.0016, 0.0007, 2), side=(side * -0.95, 0.25, 0.15)))
        guide = frame([side * -0.93, 0.30, 0.10])
        parts.append(slab("plastic", rounded_rect(0.070, 0.044, 0.012, 6), 0.012, bevel=0.003).moved(np.array([side * 0.617, -0.733, 1.080]), *guide))
        if side < 0:
            continue
        n = unit([side * -0.15, 0.55, 0.85])
        r, u, n = frame(n)
        o = np.array([side * 0.118 + 0.030, -0.470, 0.585])
        parts.append(slab("plastic", rounded_rect(0.046, 0.024, 0.006, 5), 0.075, bevel=0.0025).moved(o, r, u, n))
        parts.append(slab("anodized_red", rounded_rect(0.026, 0.011, 0.003, 4), 0.003, bevel=0.0008).moved(o + n * 0.0008, r, u, n))
    return parts


def wipers():
    """Resting along the bottom of the windshield, outside. The driver sees their backs through the glass."""
    parts = []
    glass = lambda x, t: np.array([x * (1 - 0.07 * t), 0.640 - 0.330 * t, 0.9450 - 0.062 * abs(x / 0.675) ** 2.2 + 0.158 * t])
    up = unit([0, 0.44, 0.90])
    for x0, x1 in ((-0.455, 0.085), (0.115, 0.625)):
        line = np.array([glass(x, 0.020 + 0.055 * (x - x0) / (x1 - x0)) for x in np.linspace(x0, x1, 24)])
        parts.append(sweep("rubber", line + up * 0.004, np.array([(-0.0012, -0.0040), (0.0012, -0.0040), (0.0016, 0.0020), (-0.0016, 0.0020)])))
        parts.append(sweep("plastic_black", line + up * 0.0085, rounded_rect(0.0090, 0.0060, 0.0022, 3), scale=np.interp(np.linspace(0, 1, 24), [0, 0.15, 0.5, 0.85, 1], [0.55, 0.85, 1.25, 0.85, 0.55])))
        middle = line[12] + up * 0.014
        pivot = np.array([x0 + 0.010, 0.690, 0.9130])
        parts.append(sweep("plastic_black", smooth_path([pivot, pivot + (middle - pivot) * [0.25, 0.75, 0.95] + [0, 0, 0.012], pivot + (middle - pivot) * 0.7 + [0, 0, 0.010], middle], count=26), rounded_rect(0.0150, 0.0070, 0.0025, 3), scale=np.linspace(1.15, 0.7, 26)))
    return parts


def floor():
    parts = []
    xs = np.linspace(-0.745, 0.745, 9)
    line = lambda y, z: [(x, y, z) for x in xs]
    parts.append(panel("carpet", [line(1.050, 0.520), line(0.980, 0.360), line(0.850, 0.260), line(0.600, 0.232), line(0.0, 0.225), line(-0.700, 0.230), line(-0.980, 0.260)], roll=0.001, step=0.05, flange=0))
    parts.append(panel("carpet", [line(-1.100, 0.960), line(-1.060, 0.880), line(-1.020, 0.600), line(-0.980, 0.260)], roll=0.001, step=0.05, flange=0))
    parts.append(panel("suede", [line(-1.760, 0.985), line(-1.500, 0.965), line(-1.250, 0.955), line(-1.100, 0.955)], roll=0.001, step=0.05, flange=0))
    # Side walls ahead of and behind the doors.
    for s in (-1, 1):
        wall = lambda x, ys, z: [(s * x, y, z) for y in ys]
        front = np.array([1.05, 0.85, 0.65, 0.55])
        parts.append(panel("carpet", [wall(0.750, front, 0.72), wall(0.750, front, 0.50), wall(0.745, front, 0.23)], roll=0.001, step=0.05, flange=0))
        rear = np.array([-0.94, -1.10, -1.30])
        parts.append(panel("leather_black", [wall(0.755, rear, 0.93), wall(0.745, rear, 0.60), wall(0.745, rear, 0.24)], roll=0.001, step=0.04, flange=0))
    # Sills between the doors and the floor.
    for s in (-1, 1):
        ys = np.array([0.60, 0.30, 0.0, -0.30, -0.60, -0.96])
        run = lambda x, z: [(s * x, y, z) for y in ys]
        parts.append(panel("leather_black", [run(0.775, 0.330), run(0.752, 0.322), run(0.730, 0.300), run(0.722, 0.262), run(0.718, 0.222)], roll=0.001, step=0.04, flange=0))
    # A rest for the left foot, beside the clutch.
    n = unit([0.05, -0.80, 0.60])
    o = np.array([-0.572, 0.690, 0.350])
    parts.append(face_on(slab("aluminum", rounded_rect(0.078, 0.180, 0.010, 6), 0.006, bevel=0.0014), o, n))
    r, u, n = frame(n)
    for k in range(5):
        parts.append(slab("rubber", rounded_rect(0.058, 0.009, 0.0035, 4), 0.003, bevel=0.0009).moved(o + u * (k - 2) * 0.030 + n * 0.0026, r, u, n))
    return parts


# Where each pedal hangs from, under the dash. The pads are 0.18 m below.
PEDALS = {"pedal_throttle": (-0.262, 0.062), "pedal_brake": (-0.360, 0.074), "pedal_clutch": (-0.462, 0.066)}
PEDAL_HINGE = (0.742, 0.530)


def pedals():
    """Name, parts and hinge of each pedal: a studded pad on a bent arm."""
    out = []
    for name, (x, w) in PEDALS.items():
        n = unit([0, -0.80, 0.60])
        o = np.array([x, 0.700, 0.355])
        parts = [face_on(slab("aluminum", rounded_rect(w, 0.098, 0.010, 6), 0.006, bevel=0.0014), o, n)]
        r, u, n = frame(n)
        for a in (-1, 0, 1):
            for b in (-1.5, -0.5, 0.5, 1.5):
                parts.append(lathe("rubber", [(0.0055, 0.0), (0.0055, 0.0018), (0.0045, 0.0026), (0.0, 0.0026)], 20).moved(o + r * a * w * 0.28 + u * b * 0.022, r, u, n))
        hinge = np.array([x, *PEDAL_HINGE])
        arm = smooth_path([o - n * 0.006, o - n * 0.030 + u * 0.020, hinge + [0, 0.010, -0.070], hinge], step=0.012)
        parts.append(sweep("aluminum_dark", arm, rounded_rect(0.022, 0.009, 0.003, 4), side=(0, -1, 0.3)))
        out.append((name, parts, hinge))
    return out


def windshield():
    """Inner face of the windshield, with texture coordinates that fill it once."""
    from kit import Surface
    rows = [[(x, y, z) for x, y, z in ((-0.675 + 0.0, 0.628, 0.8990), (-0.370, 0.628, 0.9285), (0.0, 0.628, 0.9385), (0.370, 0.628, 0.9285), (0.675, 0.628, 0.8990))],
            [(-0.635, 0.300, 1.0420), (-0.350, 0.300, 1.0920), (0.0, 0.300, 1.1050), (0.350, 0.300, 1.0920), (0.635, 0.300, 1.0420)],
            [(-0.605, -0.025, 1.1540), (-0.340, -0.025, 1.2190), (0.0, -0.025, 1.2350), (0.340, -0.025, 1.2190), (0.605, -0.025, 1.1540)]]
    s = Surface([[np.array(p) - [0, 0.004, 0.006] for p in row] for row in rows[::-1]], smooth=(2, 3))
    u, v = np.linspace(0, 1, 28), np.linspace(0, 1, 48)
    p = s.at(u, v)
    return grid("glass_windshield", p, np.stack(np.meshgrid(v, 1 - u), -1))


def build():
    # The driver sits closer to the wheel than the empty seat stands.
    driving = [m.moved((0, 0.08, 0)) for m in flatten(seat(-0.37))]
    parts = [door(1), door(-1), pillar_a(1), pillar_a(-1), roof(), mirror(), door_mirror(1), door_mirror(-1), driving, seat(0.37), belts(), wipers(), floor()]
    return parts
