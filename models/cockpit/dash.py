"""The dashboard: top pad, vent band with its aluminum blade, carbon panels, lower dash and glovebox."""

import numpy as np

from kit import Surface, circle, ellipse, face_on, flat, grid, lathe, merge, panel, rounded_rect, seam, slab, smooth_path, stitches, sweep, unit

# How far each point across the dash bows away from the driver, and the widths the dash is built on.
HALF = 0.745
XS = np.array([-HALF, -0.60, -0.40, -0.18, 0.04, 0.26, 0.46, 0.62, HALF])


def bow(x):
    """The dash curves gently around the driver: its ends reach a little further back."""
    return -0.026 * (np.asarray(x) / HALF) ** 2


def row(y, z, dz=0.0):
    """One line across the dash at depth `y` and height `z`, dropping `dz` toward the doors."""
    return [(x, y + bow(x), z - dz * (x / HALF) ** 2) for x in XS]


def top_pad():
    rows = [row(0.612, 0.900, 0.018), row(0.560, 0.9075, 0.016), row(0.480, 0.9095, 0.014), row(0.400, 0.9060, 0.012),
            row(0.345, 0.8990, 0.010), row(0.312, 0.8900, 0.009), row(0.299, 0.8785, 0.008), row(0.300, 0.8700, 0.007)]
    s = Surface(rows)
    main = panel("leather_black", s, roll=0.005, step=0.013, seams_u=[0.735], open_edges="top bottom", dip=0.0017, flip=False)
    parts = [main, *seam(s, (0.735, 0), (0.735, 1), count=420, dip=0.0017, roll=0.005, plain=True, flip=False)]

    # Defroster outlet along the glass: a black channel with thin slats.
    parts.append(slab_along(row(0.588, 0.9075, 0.016), 0.030, "plastic_black", lift=0.0012))
    for x in np.arange(-0.62, 0.625, 0.0125):
        parts.append(small_box("plastic_black", (x, 0.588 + bow(x), 0.9085 - 0.016 * (x / HALF) ** 2), (0.0022, 0.021, 0.004)))
    return parts


def slab_along(points, width, material, lift=0.0):
    path = smooth_path(np.array(points) + [0, 0, lift], step=0.02)
    return sweep(material, path, rounded_rect(width, 0.0024, 0.001, 2))


def small_box(material, center, size, bevel=0.0004):
    w, d, h = size
    plate = slab(material, rounded_rect(w, d, min(w, d) * 0.3, 2), h, bevel=min(bevel, h * 0.3), steps=1)
    return plate.moved((center[0], center[1], center[2] + h / 2))


def vent_band():
    """A dark slot from door to door, with slats inside and one thin blade of metal across it."""
    parts = []
    depth = 0.045
    channel = [row(0.300, 0.8705, 0.007), row(0.304, 0.8690, 0.007), row(0.300 + depth, 0.8660, 0.007),
               row(0.300 + depth, 0.8360, 0.007), row(0.310, 0.8335, 0.007), row(0.306, 0.8320, 0.007)]
    points = np.array(channel)
    s = Surface(channel, smooth=(1, 3))
    u, v = np.linspace(0, 1, 26), np.linspace(0, 1, 90)
    p = s.at(u, v)
    parts.append(grid("plastic_black", p, p[..., [0, 2]]))

    for z in (0.8615, 0.8425):
        path = smooth_path([(x, y + 0.016, zz) for x, y, zz in row(0.300, z, 0.007)], step=0.02)
        parts.append(sweep("plastic_black", path, np.array([(-0.011, -0.0011), (0.011, -0.0017), (0.0125, 0.0), (0.011, 0.0012), (-0.011, 0.0011)])))
    for x in np.arange(-0.70, 0.701, 0.0205):
        parts.append(small_box("plastic_black", (x, 0.331 + bow(x), 0.837 - 0.007 * (x / HALF) ** 2), (0.0016, 0.020, 0.030)))

    # The blade: brushed aluminum, thicker at the root, with a crisp front edge that catches the light.
    outline = np.array([(-0.0070, 0.0004), (-0.0062, -0.0016), (-0.0035, -0.0027), (0.0080, -0.0030), (0.0088, -0.0022), (0.0088, 0.0022),
                        (0.0080, 0.0030), (-0.0035, 0.0027), (-0.0062, 0.0024)])
    path = smooth_path([(x, y - 0.0045, z) for x, y, z in row(0.300, 0.8520, 0.007)], step=0.012)
    # The sweep runs left to right, so the outline's first axis points toward the driver.
    parts.append(sweep("aluminum", path, outline * [-1, 1], sharp=25))
    # Small thumbwheels that would steer the air.
    for x in (-0.655, 0.655, 0.36):
        wheel = lathe("rubber", [(0.0, 0.0), (0.0085, 0.0), (0.0092, 0.0008), (0.0092, 0.0062), (0.0085, 0.007), (0.0, 0.007)], ridges=26, depth=0.0006, ridge_from=0.009)
        parts.append(wheel.moved((x - 0.0035, 0.3065 + bow(x), 0.8425), (0, 0, 1), (0, 1, 0), (1, 0, 0)))
    # A thin light guide under the band. Dark by day, a line of light by night.
    line = smooth_path([(x, y + 0.0020, z) for x, y, z in row(0.300, 0.8322, 0.007)], step=0.03)
    parts.append(sweep("light_line", line, rounded_rect(0.0040, 0.0024, 0.0011, 2)))
    return parts


def carbon_strip(x0, x1):
    """A carbon panel under the vent band, framed by a hairline of metal."""
    xs = np.linspace(x0, x1, 7)
    line = lambda y, z: [(x, y + bow(x), z - 0.007 * (x / HALF) ** 2) for x in xs]
    rows = [line(0.3035, 0.8300), line(0.2985, 0.8150), line(0.2980, 0.7950), line(0.3010, 0.7760), line(0.3040, 0.7700)]
    parts = [panel("carbon", rows, roll=0.0022, step=0.02, flange=0.01)]
    path = smooth_path(line(0.3030, 0.7672), step=0.02)
    parts.append(sweep("aluminum", path, rounded_rect(0.0050, 0.0022, 0.0009, 3)))
    return parts


def lower_dash():
    """Tan leather below the band, split by the center stack: a knee panel for the driver and a glovebox."""
    parts = []
    def piece(x0, x1, seams_v=(), sew=True, z0=0.7640, z1=0.5850):
        xs = np.linspace(x0, x1, 6)
        line = lambda y, z: [(x, y + bow(x), z - 0.007 * (x / HALF) ** 2) for x in xs]
        mid = (z0 + z1) / 2
        rows = [line(0.3060, z0), line(0.2985, z0 - 0.018), line(0.2975, mid + 0.025), line(0.3080, mid - 0.030), line(0.3330, z1 + 0.018), line(0.3480, z1)]
        s = Surface(rows)
        parts.append(panel("leather_tan", s, roll=0.0055, step=0.013, seams_u=[0.115] if sew else [], seams_v=seams_v))
        if sew:
            parts.extend(seam(s, (0.115, 0), (0.115, 1), material="thread_dark", count=220, plain=True))
        for v in seams_v:
            parts.extend(seam(s, (0.13, v), (0.97, v), material="thread_dark", count=60))
        return s
    piece(-0.735, -0.590)
    piece(-0.152, -0.092)
    glove = piece(0.182, 0.735)
    # Glovebox latch.
    p, n = glove.line((0.30, 0.5), (0.30, 0.5), 1)
    parts.append(face_on(slab("aluminum_dark", rounded_rect(0.078, 0.016, 0.0075), 0.004, bevel=0.0012), p[0] + n[0] * 0.0030, n[0]))
    # Knee roll under the column.
    xs = np.linspace(-0.586, -0.156, 6)
    line = lambda y, z: [(x, y + bow(x), z) for x in xs]
    knee = Surface([line(0.322, 0.708), line(0.306, 0.690), line(0.302, 0.650), line(0.326, 0.604), line(0.352, 0.578)])
    parts.append(panel("leather_tan", knee, roll=0.0055, step=0.013))
    # A dark closing panel behind and below everything.
    line = lambda y, z: [(x, y, z) for x in np.linspace(-0.745, 0.745, 6)]
    parts.append(panel("plastic_black", [line(0.335, 0.86), line(0.345, 0.74), line(0.365, 0.60), line(0.400, 0.52), line(0.52, 0.47), line(0.66, 0.42)], roll=0.001, step=0.05, flange=0))
    return parts


def top_furniture():
    """What sits on the dash of a real car: small speakers in the corners, a light sensor, the number plate by the glass."""
    parts = []
    for side in (-1, 1):
        x = side * 0.615
        o, n = np.array([x, 0.495 + bow(x), 0.9010]), unit([side * -0.05, -0.035, 1])
        parts.append(face_on(slab("speaker", ellipse(0.052, 0.033), 0.004, bevel=0.001), o + n * 0.0026, n, up=(0, 1, 0)))
        ring = np.column_stack([ellipse(0.0535, 0.0345), np.zeros(56)])[::-1]
        parts.append(face_on(sweep("aluminum_dark", ring, circle(0.0016, 10), side=(0, 0, 1), closed_path=True), o + n * 0.0018, n, up=(0, 1, 0)))
    dome = lathe("plastic_black", [(0.0, 0.0085), (0.006, 0.0080), (0.011, 0.0060), (0.0140, 0.0025), (0.0150, 0.0), (0.0175, -0.0004), (0.0175, -0.004)], 40)
    parts.append(dome.moved((0.030, 0.535, 0.9095)))
    parts.append(small_box("plastic_black", (-0.545, 0.575 + bow(0.545), 0.8985), (0.098, 0.017, 0.0032)))
    parts.append(face_on(flat("label_vin", 0.090, 0.0120), (-0.545, 0.575 + bow(0.545), 0.90022), (0, 0, 1), up=(0, 1, 0)))
    return parts


def build():
    parts = [top_pad(), vent_band(), lower_dash(), top_furniture()]
    parts.append(carbon_strip(0.186, 0.735))
    parts.append(carbon_strip(-0.735, -0.590))
    return parts
