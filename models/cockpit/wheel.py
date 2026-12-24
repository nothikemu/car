"""The steering wheel, drawn flat in its own frame: X right, Y up, Z toward the driver, center at the origin."""

import numpy as np

from kit import circle, disc, frame, grid, icon, lathe, merge, rounded_rect, slab, smooth_path, stitches, sweep, unit

ORIGIN = np.array([-0.37, 0.048, 0.778])
NORMAL = unit([0, -np.cos(np.radians(22)), np.sin(np.radians(22))])
BASIS = frame(NORMAL)

RADIUS = 0.1745
FLAT = 0.1580
THICK, DEEP = 0.0163, 0.0178
HUB_Z = -0.034


def rim_center(angle):
    """Middle of the rim at an angle from the right, counterclockwise: round, but flattened at the bottom."""
    a = np.asarray(angle, float)
    s = np.sin(a)
    r = np.where(s < -0.5, 1 / (1 / RADIUS**14 + (np.abs(s) / FLAT) ** 14) ** (1 / 14), RADIUS)
    return np.stack([np.cos(a) * r, s * r, np.zeros_like(a)], -1)


def rim_section(angle, grow=0.0):
    """Outline of the grip: fuller at ten and two, with a rest for the thumb."""
    phi = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    side = np.abs(np.cos(angle)) ** 6 * 0.4 + np.exp(-((np.abs(np.abs(angle - np.pi / 2) - np.radians(58)) / 0.25) ** 2))
    a, b = THICK + 0.0016 * side + grow, DEEP + 0.0010 * side + grow
    c, s = np.cos(phi), np.sin(phi)
    n = 2.35
    k = (np.abs(c) ** n + np.abs(s) ** n) ** (-1 / n)
    return np.column_stack([a * c * k, b * s * k])


def rim_part(material, start, stop, grow=0.0, step=0.028, dip=True):
    """A stretch of the rim between two angles in degrees. Its ends tuck in where one cover meets the next."""
    n = max(6, int(abs(np.radians(stop - start)) / step))
    t = np.linspace(0, 1, n)
    if dip:
        t = np.unique(np.concatenate([t, [0.002, 0.006, 0.014, 0.986, 0.994, 0.998]]))
    angles = np.radians(start + (stop - start) * t)
    span = np.radians(abs(stop - start)) * RADIUS
    rows, uv = [], []
    for a, f in zip(angles, t):
        d = min(f, 1 - f) * span
        shrink = -0.0012 * np.exp(-((d / 0.0011) ** 2)) if dip else 0
        outward = np.array([np.cos(a), np.sin(a), 0])
        section = rim_section(a, grow + shrink)
        center = rim_center(a)
        ring = center + outward * section[:, :1] + np.array([0, 0, 1]) * section[:, 1:]
        rows.append(np.concatenate([ring, ring[:1]]))
        around = np.linspace(0, 2 * np.pi * 0.0172, len(ring) + 1)
        uv.append(np.column_stack([around, np.full(len(ring) + 1, a * RADIUS)]))
    return grid(material, np.array(rows), np.array(uv), flip=True, sharp=50)


def rim():
    parts = [
        rim_part("carbon", 61, 86.6), rim_part("leather_mark", 86.6, 93.4), rim_part("carbon", 93.4, 119),
        rim_part("suede", 33, 61), rim_part("suede", 119, 147),
        rim_part("leather_grip", -33, 33), rim_part("leather_grip", 147, 213),
        rim_part("suede", 213, 327),
    ]
    # The covers are laced along the inside of the rim, in pairs that lean toward each other.
    for start, stop in ((-32, 60), (120, 212), (214, 326)):
        angles = np.radians(np.linspace(start, stop, 260))
        phi = np.radians(153)
        points, normals = [], []
        for a in angles:
            section = rim_section(a, 0.0001)
            k = int(phi / (2 * np.pi) * 40)
            outward = np.array([np.cos(a), np.sin(a), 0])
            q = section[k]
            points.append(rim_center(a) + outward * q[0] + np.array([0, 0, q[1]]))
            normals.append(unit(outward * q[0] / THICK**2 + np.array([0, 0, q[1] / DEEP**2])))
        points, normals = np.array(points), np.array(normals)
        ahead = unit(np.gradient(points, axis=0))
        side = np.cross(normals, ahead)
        for lean, shift in ((0.62, 0.0012), (-0.62, -0.0012)):
            parts.append(stitches("thread", points + side * shift, normals, pitch=0.0058, length=0.0062, thick=0.00045, lean=lean))
    return parts


def lights():
    """Ten small lamps in the carbon at the top, five on each side of the marker, counting up toward the middle and out."""
    parts = []
    for k in range(10):
        a = np.radians(np.interp(k, [0, 4, 5, 9], [116, 98, 82, 64]))
        outward = np.array([np.cos(a), np.sin(a), 0])
        along = np.array([-np.sin(a), np.cos(a), 0]) * -1
        lens = slab("led", rounded_rect(0.0078, 0.0042, 0.0016, 4), 0.003, bevel=0.0007, steps=2)
        lens.uv = np.full_like(lens.uv, (k + 0.5) / 10)
        base = slab("plastic_black", rounded_rect(0.0098, 0.0062, 0.0022, 4), 0.003, bevel=0.0005, steps=1)
        place = rim_center(a) + outward * -0.0035 + np.array([0, 0, DEEP + 0.0002])
        n = unit(outward * -0.18 + np.array([0, 0, 1]))
        up = unit(outward - n * (outward @ n))
        parts.append(base.moved(place - n * 0.0004, np.cross(up, n), up, n))
        parts.append(lens.moved(place + n * 0.0006, np.cross(up, n), up, n))
    return parts


def spokes():
    parts = []
    def blade(points, widths, material="aluminum", thick=0.0052):
        """A flat bar that follows a path from hub to rim."""
        path = smooth_path(points, count=26)
        w = np.interp(np.linspace(0, 1, 26), np.linspace(0, 1, len(widths)), widths)
        ahead = unit(np.gradient(path, axis=0))
        up = np.array([0, 0, 1.0])
        side = unit(np.cross(up, ahead))
        top = np.cross(ahead, side)
        outline = rounded_rect(1.0, 1.0, 0.5, 1)
        rows, uv = [], []
        profile = [(-1, -0.6), (-1, 0.55), (-0.94, 0.9), (-0.86, 1.0), (0.86, 1.0), (0.94, 0.9), (1, 0.55), (1, -0.6), (0.9, -1.0), (-0.9, -1.0), (-1, -0.6)]
        for i in range(len(path)):
            rows.append([path[i] + side[i] * a * w[i] / 2 + top[i] * b * thick / 2 for a, b in profile])
            uv.append([(i * 0.004, a * w[i] / 2) for a, _ in profile])
        return grid(material, np.array(rows), np.array(uv), flip=True, sharp=25)

    for s in (-1, 1):
        parts.append(blade([(s * 0.036, 0.013, HUB_Z + 0.004), (s * 0.075, 0.021, HUB_Z + 0.011), (s * 0.118, 0.023, -0.012), (s * 0.1655, 0.020, -0.003)], [0.030, 0.024, 0.019, 0.024]))
        parts.append(blade([(s * 0.036, -0.022, HUB_Z + 0.004), (s * 0.075, -0.026, HUB_Z + 0.011), (s * 0.118, -0.022, -0.012), (s * 0.1655, -0.016, -0.003)], [0.026, 0.020, 0.017, 0.022]))
        parts.append(blade([(s * 0.017, -0.050, HUB_Z + 0.004), (s * 0.026, -0.085, HUB_Z + 0.012), (s * 0.032, -0.121, -0.012), (s * 0.034, -0.150, -0.004)], [0.022, 0.017, 0.015, 0.020]))
    return parts


def bolts():
    """Button-head bolts that hold the spokes to the boss."""
    head = [(0.0050, -0.001), (0.0050, 0.0010), (0.0044, 0.0024), (0.0028, 0.0030), (0.0024, 0.0030), (0.0024, 0.0012), (0.0, 0.0012)]
    out = []
    for x, y in ((0.0660, 0.0205), (-0.0660, 0.0205), (0.0660, -0.0255), (-0.0660, -0.0255), (0.0215, -0.0700), (-0.0215, -0.0700)):
        out.append(lathe("aluminum_dark", head, 36, sharp=35).moved((x, y, HUB_Z + 0.0130)))
    return out


def hub():
    """A padded center with a stitched rim and a plain metal badge."""
    corners = [(-0.056, 0.030), (-0.044, 0.046), (0, 0.052), (0.044, 0.046), (0.056, 0.030), (0.053, -0.006), (0.036, -0.046), (0, -0.057), (-0.036, -0.046), (-0.053, -0.006)]
    ring = smooth_path(np.column_stack([corners, np.zeros(len(corners))]), count=97, closed=True)[:-1]
    rows, uv = [], []
    for scale, z in ((1.0, -0.016), (1.012, -0.008), (1.0, -0.0015), (0.965, 0.0030), (0.93, 0.0052), (0.885, 0.0060), (0.865, 0.0046), (0.845, 0.0062), (0.75, 0.0085), (0.5, 0.0108), (0.25, 0.0118), (0.02, 0.0120)):
        r = ring * scale + [0, 0, HUB_Z + 0.011 + z]
        rows.append(np.concatenate([r, r[:1]]))
        uv.append(np.concatenate([ring, ring[:1]])[:, :2] * scale)
    parts = [grid("leather_black", np.array(rows), np.array(uv), sharp=60)]
    if parts[0].points[:, 2].size:  # face the driver
        parts[0] = face_out(parts[0])
    line = ring * 0.912 + [0, 0, HUB_Z + 0.011 + 0.0058]
    line = np.concatenate([line, line[:1]])
    parts.append(stitches("thread", line, np.tile([0, 0, 1.0], (len(line), 1)), pitch=0.0058))
    top = HUB_Z + 0.011 + 0.0112
    parts.append(lathe("chrome", [(0.0205, -0.001), (0.0205, 0.0012), (0.0196, 0.0020), (0.0182, 0.0018), (0.0176, 0.0008)], 72, sharp=50).moved((0, 0.004, top)))
    parts.append(disc("carbon", 0.0178, 48).moved((0, 0.004, top + 0.0008)))
    # A small blade of light, the car's own mark: the same thin bar as its tail light.
    mark = slab("aluminum", rounded_rect(0.0220, 0.0022, 0.0010, 3), 0.0012, bevel=0.0004)
    parts.append(mark.moved((0, 0.004, top + 0.0018)))
    # Metal collar around the column behind it.
    parts.append(lathe("aluminum_dark", [(0.040, -0.030), (0.046, -0.028), (0.047, -0.014), (0.040, -0.010)], 64).moved((0, 0, HUB_Z + 0.002)))
    return parts


def face_out(mesh):
    a, b, c = (mesh.points[mesh.faces[:, i]] for i in range(3))
    if np.cross(b - a, c - a)[:, 2].sum() < 0:
        from kit import reverse
        mesh.faces = reverse(mesh.faces)
    return mesh


def controls():
    """Thumb pads on the side spokes: rubber keys with symbols, a roller, and two metal dials below."""
    parts = []
    for s in (-1, 1):
        z = HUB_Z + 0.0225
        n = unit([-s * 0.10, -0.02, 1])
        r, u = unit(np.cross([0, 1, 0], n)), None
        u = np.cross(n, r)
        base = np.array([s * 0.0830, 0.0000, z])
        put = lambda mesh, a, b, c=0.0: mesh.moved(base + r * a + u * b + n * c, r, u, n)
        parts.append(put(slab("piano", rounded_rect(0.047, 0.052, 0.012, 7), 0.010, bevel=0.0016), 0, 0, 0))
        parts.append(put(sweep("aluminum", np.column_stack([rounded_rect(0.0475, 0.0525, 0.0122, 7), np.zeros(32)])[::-1], circle(0.0007, 8), side=(0, 0, 1), closed_path=True), 0, 0, -0.0014))
        keys = [(-0.0118, 0.0150), (0.0118, 0.0150), (-0.0118, -0.0150), (0.0118, -0.0150)]
        for k, (a, b) in enumerate(keys):
            parts.append(put(slab("rubber", rounded_rect(0.0195, 0.0145, 0.0040, 5), 0.0025, bevel=0.0007), a, b, 0.0015))
            parts.append(put(icon((0 if s < 0 else 4) + k, 0.0088), a, b, 0.0017))
        roller = lathe("aluminum_dark", [(0.0, -0.0065), (0.0058, -0.0065), (0.0064, -0.0058), (0.0064, 0.0058), (0.0058, 0.0065), (0.0, 0.0065)], ridges=24, depth=0.0006, ridge_from=0.006)
        parts.append(roller.moved(base + n * -0.0012, np.cross(r, n) * 0 + n, u, np.cross(n, u)))
    for s, material in ((-1, "anodized_red"), (1, "aluminum")):
        knob = [lathe(material, [(0.0105, 0.0), (0.0105, 0.0062), (0.0098, 0.0072), (0.0084, 0.0074), (0.0, 0.0070)], ridges=30, depth=0.0005, ridge_from=0.0101),
                slab("plastic_white", rounded_rect(0.0012, 0.0052, 0.0005, 2), 0.0006, bevel=0.0002, steps=1).moved((0, 0.0062, 0.0077))]
        for m in knob:
            parts.append(m.moved((s * 0.0410, -0.0700, HUB_Z + 0.0085)))
        parts.append(lathe("plastic_black", [(0.0140, -0.006), (0.0140, 0.0), (0.0132, 0.0010), (0.0100, 0.0010)], 48).moved((s * 0.0410, -0.0700, HUB_Z + 0.0080)))
    return parts


def paddle(side):
    """A carbon shift paddle behind the rim, hinged near the hub."""
    s = side
    outline = np.array([(0.072, -0.044), (0.066, -0.006), (0.073, 0.034), (0.097, 0.054), (0.124, 0.057), (0.138, 0.044), (0.140, 0.006), (0.135, -0.034), (0.118, -0.052), (0.092, -0.054)])
    ring = smooth_path(np.column_stack([outline, np.zeros(len(outline))]), count=80, closed=True)[:-1, :2]
    if s < 0:
        ring = ring * [-1, 1]
    else:
        ring = ring[::-1]
    blade = slab("carbon", ring, 0.0034, bevel=0.0010)
    blade.points[:, 2] += -0.050 + 0.12 * np.clip(np.abs(blade.points[:, 0]) - 0.066, 0, None) ** 1.2
    parts = [blade]
    from kit import flat
    mark = slab("plastic_white", rounded_rect(0.0090, 0.0014, 0.0005, 2), 0.0005, bevel=0.0001, steps=1)
    spot = np.array([s * 0.116, 0.036, -0.0425])
    parts.append(mark.moved(spot))
    if s > 0:
        parts.append(mark.moved(spot, (0, 1, 0), (-1, 0, 0)))
    parts.append(slab("aluminum_dark", rounded_rect(0.014, 0.040, 0.004, 4), 0.010, bevel=0.001).moved((s * 0.066, 0.0, -0.046)))
    return parts


def build():
    return [rim(), lights(), spokes(), bolts(), hub(), controls()]
