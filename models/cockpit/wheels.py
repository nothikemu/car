"""Builds the steering wheels of the other cars and writes models/wheels.bin.

    python models/cockpit/wheels.py                      # build, work out the shade and pack
    python models/cockpit/wheels.py --preview DIR [name]  # quick look instead

All of them share the rim of models/cockpit/wheel.py where hands hold it, because the hands were bent around that one. The
only light baked into a thing that turns is its own shade, so these need none of the cabin around them.
"""

import gzip
import json
import math
import struct
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wheel
from kit import Mesh, circle, disc, emit, grid, icon, lathe, reverse, rounded_rect, slab, smooth_path, stitches, sweep, unit
from wheel import DEEP, HUB_Z, RADIUS, THICK, rim_part, rim_section

ROOT = Path(__file__).resolve().parents[2]
flat_center = wheel.rim_center


def round_center(angle):
    """A rim without a flat bottom."""
    a = np.asarray(angle, float)
    return np.stack([np.cos(a) * RADIUS, np.sin(a) * RADIUS, np.zeros_like(a)], -1)


def blade(points, widths, material="aluminum", thick=0.0052, count=26):
    """A flat bar that follows a path from hub to rim."""
    path = smooth_path(points, count=count)
    w = np.interp(np.linspace(0, 1, count), np.linspace(0, 1, len(widths)), widths)
    ahead = unit(np.gradient(path, axis=0))
    side = unit(np.cross([0, 0, 1.0], ahead))
    top = np.cross(ahead, side)
    profile = [(-1, -0.6), (-1, 0.55), (-0.94, 0.9), (-0.86, 1.0), (0.86, 1.0), (0.94, 0.9), (1, 0.55), (1, -0.6), (0.9, -1.0), (-0.9, -1.0), (-1, -0.6)]
    rows = [[path[i] + side[i] * a * w[i] / 2 + top[i] * b * thick / 2 for a, b in profile] for i in range(count)]
    uv = [[(i * 0.004, a * w[i] / 2) for a, _ in profile] for i in range(count)]
    return grid(material, np.array(rows), np.array(uv), flip=True, sharp=25)


def drilled(angle, widths, holes, material, thick=0.0042, inner=0.040, outer=0.1665, sink=HUB_Z + 0.005, rise=-0.003):
    """A spoke cut from sheet metal, dished from the hub up to the rim, with holes in it."""
    n = 14
    r = np.linspace(inner, outer, n)
    half = np.interp(r, np.linspace(inner, outer, len(widths)), widths) / 2
    outline = np.concatenate([np.column_stack([r, -half]), np.column_stack([r, half])[::-1]])
    plate = slab(material, outline, thick, bevel=0.0009, holes=[circle(size, 32)[::-1] + [at, 0] for at, size in holes], steps=2)
    s = np.clip((plate.points[:, 0] - inner) / (outer - inner), 0, 1)
    plate.points[:, 2] += sink + (rise - sink) * (s * s * (3 - 2 * s))
    c, d = np.cos(angle), np.sin(angle)
    return plate.moved((0, 0, 0), (c, d, 0), (-d, c, 0), (0, 0, 1))


def bolts(count, radius, z, turn=0.0, material="aluminum_dark", size=1.0):
    head = [(0.0050, -0.001), (0.0050, 0.0010), (0.0044, 0.0024), (0.0028, 0.0030), (0.0024, 0.0030), (0.0024, 0.0012), (0.0, 0.0012)]
    return [lathe(material, [(a * size, b * size) for a, b in head], 30, sharp=35).moved((math.cos(a) * radius, math.sin(a) * radius, z)) for a in (turn + 2 * math.pi * k / count for k in range(count))]


def lacing(spans, phi=153):
    """Thread that laces a cover along the inside of the rim."""
    parts = []
    for start, stop in spans:
        points, normals = [], []
        for a in np.radians(np.linspace(start, stop, max(int(abs(stop - start) * 2.2), 20))):
            section = rim_section(a, 0.0001)
            q = section[int(np.radians(phi) / (2 * np.pi) * 40)]
            outward = np.array([np.cos(a), np.sin(a), 0])
            points.append(wheel.rim_center(a) + outward * q[0] + np.array([0, 0, q[1]]))
            normals.append(unit(outward * q[0] / THICK**2 + np.array([0, 0, q[1] / DEEP**2])))
        points, normals = np.array(points), np.array(normals)
        side = np.cross(normals, unit(np.gradient(points, axis=0)))
        for lean, shift in ((0.62, 0.0012), (-0.62, -0.0012)):
            parts.append(stitches("thread", points + side * shift, normals, pitch=0.0066, length=0.0068, thick=0.00045, lean=lean))
    return parts


def pad(outline, material="leather_black", height=0.012, sewn=True):
    """A padded center in any shape, with a line of thread around it."""
    ring = smooth_path(np.column_stack([outline, np.zeros(len(outline))]), count=97, closed=True)[:-1]
    rows, uv = [], []
    for scale, z in ((1.0, -0.018), (1.012, -0.009), (1.0, -0.0015), (0.965, 0.0030), (0.93, 0.0052), (0.885, 0.0060), (0.865, 0.0046), (0.845, 0.0062), (0.75, 0.0085), (0.5, 0.0108), (0.25, 0.0118), (0.02, 0.0120)):
        r = ring * scale + [0, 0, HUB_Z + 0.011 + z * (height / 0.012 if z > 0 else 1)]
        rows.append(np.concatenate([r, r[:1]]))
        uv.append(np.concatenate([ring, ring[:1]])[:, :2] * scale)
    parts = [wheel.face_out(grid(material, np.array(rows), np.array(uv), sharp=60))]
    if sewn:
        line = ring * 0.912 + [0, 0, HUB_Z + 0.011 + 0.0058 * height / 0.012]
        line = np.concatenate([line, line[:1]])
        parts.append(stitches("thread", line, np.tile([0, 0, 1.0], (len(line), 1)), pitch=0.0058))
    return parts


def collar():
    return lathe("aluminum_dark", [(0.040, -0.030), (0.046, -0.028), (0.047, -0.014), (0.040, -0.010)], 64).moved((0, 0, HUB_Z + 0.002))


def badge(z, material="aluminum", ground="carbon", r=0.0178):
    """The same plain mark on every wheel: none of these makers exists."""
    return [lathe("chrome", [(r + 0.0027, -0.001), (r + 0.0027, 0.0012), (r + 0.0018, 0.0020), (r + 0.0004, 0.0018), (r - 0.0002, 0.0008)], 72, sharp=50).moved((0, 0.002, z)),
            disc(ground, r, 48).moved((0, 0.002, z + 0.0008)), slab(material, rounded_rect(r * 1.24, 0.0022, 0.0010, 3), 0.0012, bevel=0.0004).moved((0, 0.002, z + 0.0018))]


def button(x, y, z, r, material, ring="aluminum_dark", tall=0.004):
    return [lathe(ring, [(r + 0.0022, -0.004), (r + 0.0022, 0.0008), (r + 0.0014, 0.0016), (r + 0.0004, 0.0012), (r + 0.0002, -0.002)], 32, sharp=45).moved((x, y, z)),
            lathe(material, [(r, -0.002), (r, tall * 0.7), (r * 0.9, tall * 0.95), (r * 0.6, tall), (0.0, tall)], 32, sharp=45).moved((x, y, z))]


def dial(x, y, z, r, material):
    return [lathe(material, [(r, 0.0), (r, 0.0066), (r * 0.94, 0.0076), (r * 0.8, 0.0078), (0.0, 0.0074)], ridges=26, depth=0.0005, ridge_from=r * 0.96).moved((x, y, z)),
            slab("plastic_white", rounded_rect(0.0012, r * 0.55, 0.0005, 2), 0.0006, bevel=0.0002, steps=1).moved((x, y + r * 0.55, z + 0.0080))]


# ------------------------------------------------------------------ the wheels


def condor():
    """Wood and polished metal, with a horn button: the way wheels were when engines were this big."""
    wheel.rim_center = round_center
    parts = [rim_part("walnut", k * 60, k * 60 + 60, dip=False) for k in range(6)]
    for k in range(24):
        a = math.radians(k * 15 + 7.5)
        if min(abs((math.degrees(a) % 360) - s) for s in (0, 180, 270, 360)) < 8:
            continue
        spot = round_center(a) + np.array([-math.cos(a) * 0.004, -math.sin(a) * 0.004, DEEP - 0.0004])
        parts.append(lathe("aluminum", [(0.0027, -0.001), (0.0026, 0.0006), (0.0018, 0.0012), (0.0, 0.0014)], 16).moved(spot))
    for angle in (0, math.pi, -math.pi / 2):
        parts.append(drilled(angle, [0.056, 0.040, 0.032, 0.034], [(0.0690, 0.0098), (0.0950, 0.0082), (0.1185, 0.0068), (0.1390, 0.0054)], "aluminum"))
    parts.append(lathe("aluminum", [(0.052, -0.004), (0.052, 0.0), (0.050, 0.0012), (0.030, 0.0016)], 96, sharp=40).moved((0, 0, HUB_Z + 0.0055)))
    parts += bolts(9, 0.0435, HUB_Z + 0.0068, 0.17, "chrome", 0.8)
    top = HUB_Z + 0.0068
    parts.append(lathe("chrome", [(0.0345, -0.002), (0.0345, 0.006), (0.0330, 0.0085), (0.0305, 0.0092), (0.0290, 0.0084), (0.0285, 0.0060)], 96, sharp=45).moved((0, 0, top)))
    parts.append(lathe("walnut", [(0.0286, 0.0055), (0.0270, 0.0078), (0.0200, 0.0098), (0.0100, 0.0106), (0.0, 0.0108)], 72).moved((0, 0, top)))
    parts += badge(top + 0.0104, "chrome", "piano", 0.0105)
    parts.append(collar())
    return parts


def kite():
    """Suede, three flat spokes and a horn: nothing that a stage could break."""
    wheel.rim_center = round_center
    parts = [rim_part("suede", 94, 214), rim_part("suede", 214, 326), rim_part("suede", -34, 86), rim_part("leather_mark", 86, 94)]
    parts += lacing([(-33, 85), (95, 213), (215, 325)])
    for angle in (0, math.pi, -math.pi / 2):
        parts.append(drilled(angle, [0.060, 0.046, 0.040, 0.046], [(0.0720, 0.0110), (0.1010, 0.0110), (0.1285, 0.0100)], "aluminum_dark", 0.0050, sink=HUB_Z - 0.002))
    parts.append(lathe("aluminum_dark", [(0.050, -0.006), (0.050, 0.0), (0.048, 0.0012), (0.026, 0.0014)], 96, sharp=40).moved((0, 0, HUB_Z + 0.001)))
    parts += bolts(6, 0.0405, HUB_Z + 0.0022, math.pi / 6, "aluminum", 1.05)
    top = HUB_Z + 0.0024
    parts.append(lathe("aluminum_dark", [(0.0305, -0.001), (0.0305, 0.0105), (0.0290, 0.0125), (0.0262, 0.0130), (0.0255, 0.0110)], 72, sharp=45).moved((0, 0, top)))
    parts.append(lathe("anodized_red", [(0.0256, 0.008), (0.0246, 0.0118), (0.0180, 0.0134), (0.0, 0.0140)], 64).moved((0, 0, top)))
    # A pod on each side for what the crew needs without letting go: wipers, lights, hazard, start.
    for s in (-1, 1):
        parts.append(slab("plastic_black", rounded_rect(0.034, 0.050, 0.007, 5), 0.012, bevel=0.0012).moved((s * 0.0920, 0.0455, HUB_Z + 0.030)))
        parts.append(blade([(s * 0.074, 0.018, HUB_Z + 0.012), (s * 0.084, 0.034, HUB_Z + 0.017), (s * 0.092, 0.050, HUB_Z + 0.018)], [0.016, 0.014, 0.014], "aluminum_dark", 0.004, 10))
        for k, material in enumerate(("anodized_red", "rubber") if s < 0 else ("plastic_white", "rubber")):
            parts += button(s * 0.0920, 0.0585 - k * 0.0250, HUB_Z + 0.030, 0.0078, material)
    parts.append(collar())
    return parts


def gheppio():
    """A race wheel: a plate of carbon with everything on it, and suede to hold on to."""
    wheel.rim_center = flat_center
    parts = [rim_part("carbon", 58, 122), rim_part("carbon", 232, 308), rim_part("suede", 122, 232), rim_part("suede", -52, 58)]
    parts += lacing([(123, 231), (-51, 57)]) + wheel.lights()
    plate = smooth_path(np.column_stack([[(-0.088, 0.046), (-0.060, 0.060), (0, 0.063), (0.060, 0.060), (0.088, 0.046), (0.092, 0.006), (0.080, -0.040), (0.045, -0.062), (0, -0.066), (-0.045, -0.062), (-0.080, -0.040), (-0.092, 0.006)], np.zeros(12)]), count=120, closed=True)[:-1, :2]
    parts.append(wheel.face_out(slab("carbon", plate[::-1], 0.012, bevel=0.0018).moved((0, 0, HUB_Z + 0.022))))
    for s in (-1, 1):
        parts.append(blade([(s * 0.078, 0.018, HUB_Z + 0.014), (s * 0.115, 0.022, -0.012), (s * 0.1665, 0.020, -0.003)], [0.050, 0.036, 0.046], "carbon", 0.010))
        parts.append(blade([(s * 0.030, -0.058, HUB_Z + 0.014), (s * 0.036, -0.100, -0.014), (s * 0.038, -0.152, -0.004)], [0.030, 0.022, 0.028], "carbon", 0.009))
    z = HUB_Z + 0.0222
    for x, y, r, material in ((-0.070, 0.034, 0.0080, "anodized_red"), (-0.070, 0.008, 0.0070, "plastic_white"), (-0.062, -0.018, 0.0070, "rubber"), (0.070, 0.034, 0.0080, "accent"), (0.070, 0.008, 0.0070, "plastic_white"), (0.062, -0.018, 0.0070, "rubber"), (-0.036, 0.042, 0.0060, "rubber"), (0.036, 0.042, 0.0060, "rubber")):
        parts += button(x, y, z, r, material, tall=0.005)
    parts += dial(-0.030, -0.032, z, 0.0125, "aluminum") + dial(0.030, -0.032, z, 0.0125, "anodized_red")
    for x in (-0.030, 0.030):
        parts.append(lathe("plastic_black", [(0.0168, -0.002), (0.0168, 0.0006), (0.0160, 0.0012), (0.0125, 0.0012)], 48).moved((x, -0.032, z)))
    for k, (x, y) in enumerate(((-0.049, 0.024), (-0.049, -0.002), (0.049, 0.024), (0.049, -0.002))):
        parts.append(icon(k, 0.0085).moved((x, y, z + 0.0004)))
    parts += badge(z + 0.0004, "aluminum", "piano", 0.0150)
    parts.append(collar())
    return parts


def finch():
    """Thick, perforated, flat at the bottom and a little too eager, like the car."""
    wheel.rim_center = flat_center
    parts = [rim_part("leather_grip", -36, 84), rim_part("leather_grip", 96, 216), rim_part("leather_mark", 84, 96), rim_part("leather_black", 216, 324)]
    parts += lacing([(-35, 83), (97, 215), (217, 323)])
    for s in (-1, 1):
        parts.append(blade([(s * 0.036, 0.002, HUB_Z + 0.004), (s * 0.080, 0.008, HUB_Z + 0.013), (s * 0.120, 0.010, -0.012), (s * 0.1660, 0.008, -0.003)], [0.060, 0.048, 0.040, 0.050], "plastic_black", 0.012))
        parts.append(blade([(s * 0.112, 0.0030, -0.0075), (s * 0.135, 0.0015, -0.0012), (s * 0.156, 0.0005, 0.0036)], [0.0075, 0.0065, 0.0060], "aluminum", 0.005, 14))
    parts.append(blade([(0, -0.045, HUB_Z + 0.004), (0, -0.085, HUB_Z + 0.013), (0, -0.120, -0.012), (0, -0.152, -0.004)], [0.064, 0.052, 0.046, 0.058], "plastic_black", 0.012))
    parts.append(slab("leather_mark", rounded_rect(0.034, 0.010, 0.003, 4), 0.002, bevel=0.0005).moved((0, -0.108, HUB_Z + 0.0265), up=(0, -0.30, 0.954), ahead=(0, 0.954, 0.30)))
    parts += pad([(math.cos(a) * 0.056, math.sin(a) * 0.053) for a in np.linspace(0, 2 * np.pi, 13)[:-1]], height=0.016)
    parts += badge(HUB_Z + 0.011 + 0.0152, "aluminum", "piano", 0.0165)
    for s in (-1, 1):
        for k in range(3):
            parts.append(slab("piano", rounded_rect(0.020, 0.0125, 0.0035, 4), 0.004, bevel=0.0008).moved((s * 0.0830, 0.0250 - k * 0.0160, HUB_Z + 0.0235)))
            parts.append(icon((0 if s < 0 else 4) + k, 0.0085).moved((s * 0.0830, 0.0250 - k * 0.0160, HUB_Z + 0.0238)))
    parts.append(collar())
    return parts


def osprey():
    """Four spokes and a pad like a brick. Made for gloves."""
    wheel.rim_center = round_center
    parts = [rim_part("leather_grip", -30, 50), rim_part("leather_grip", 130, 210), rim_part("leather_black", 50, 130), rim_part("leather_black", 210, 330)]
    parts += lacing([(-29, 49), (131, 209), (51, 129), (211, 329)])
    for a, w in ((12, 0.046), (168, 0.046), (238, 0.040), (302, 0.040)):
        c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
        parts.append(blade([(c * 0.050, s * 0.046 - 0.004, HUB_Z + 0.006), (c * 0.090, s * 0.086, HUB_Z + 0.015), (c * 0.130, s * 0.130, -0.010), (c * 0.1665, s * 0.1665, -0.003)], [w * 1.25, w, w * 0.86, w * 1.05], "plastic", 0.014))
        parts.append(blade([(c * 0.100, s * 0.097, HUB_Z + 0.0265), (c * 0.126, s * 0.126, -0.0018), (c * 0.150, s * 0.150, 0.0042)], [w * 0.34, w * 0.30, w * 0.34], "aluminum_dark", 0.004, 14))
    parts += pad([(-0.070, 0.036), (-0.046, 0.050), (0.046, 0.050), (0.070, 0.036), (0.074, 0.000), (0.060, -0.046), (0.030, -0.060), (-0.030, -0.060), (-0.060, -0.046), (-0.074, 0.000)], height=0.018)
    parts += badge(HUB_Z + 0.011 + 0.0172, "aluminum", "plastic_black", 0.0190)
    for s in (-1, 1):
        for k, y in enumerate((0.030, 0.008)):
            parts.append(slab("rubber", rounded_rect(0.024, 0.0170, 0.005, 5), 0.006, bevel=0.0012).moved((s * 0.1000, y, HUB_Z + 0.0270)))
            parts.append(icon((0 if s < 0 else 4) + k, 0.0105).moved((s * 0.1000, y, HUB_Z + 0.0273)))
    parts.append(collar())
    return parts


WHEELS = {"finch": finch, "kite": kite, "condor": condor, "gheppio": gheppio, "osprey": osprey}


# ------------------------------------------------------------------- packing


def flatten(x):
    return [x] if isinstance(x, Mesh) else [m for y in x for m in flatten(y)]


def outward(mesh):
    """Turns a mesh around if it shows its inside: closed ones by their volume, sheets by whether they face the driver."""
    p = mesh.points[mesh.faces]
    a, b, c, d = p[:, 0], p[:, 1], p[:, 2], p[:, 3]
    normal = np.cross(b - a, c - a) + np.cross(c - a, d - a)
    edges = np.sort(np.concatenate([mesh.faces[:, [0, 1]], mesh.faces[:, [1, 2]], mesh.faces[:, [2, 3]], mesh.faces[:, [3, 0]]]), 1)
    middle = mesh.points.mean(0)
    volume = ((p.mean(1) - middle) * normal).sum()
    size = np.ptp(mesh.points, axis=0)
    sheet = size.min() < 1e-6
    if (normal[:, 2].sum() if sheet else volume) < 0:
        mesh.faces = reverse(mesh.faces)
    return mesh


def pack(wheels, path):
    blobs, size, out = [], 0, {}

    def store(array):
        nonlocal size
        data = array.tobytes()
        data += b"\0" * (-len(data) % 4)
        blobs.append(data)
        size += len(data)
        return size - len(data)

    for name, make in wheels.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        meshes = flatten(make())
        emit(name, meshes)
        obj = bpy.data.objects[name]
        mesh = obj.data
        mesh.calc_loop_triangles()
        loops, count = len(mesh.loops), len(mesh.loop_triangles)
        read = lambda source, what, shape, kind: (lambda a: (source.foreach_get(what, a), a.reshape(shape))[1])(np.zeros(int(np.prod(shape)), kind))
        corners = read(mesh.loop_triangles, "loops", (count, 3), np.int32)
        slots = read(mesh.loop_triangles, "material_index", (count,), np.int32)
        of_loop = read(mesh.loops, "vertex_index", (loops,), np.int32)
        points = read(mesh.vertices, "co", (len(mesh.vertices), 3), np.float32)
        normals = read(mesh.corner_normals, "vector", (loops, 3), np.float32)
        uvs = read(mesh.uv_layers[0].data, "uv", (loops, 2), np.float32)

        # Thread shades nothing, and there is a lot of it.
        names = [m.name for m in mesh.materials]
        solid = [tuple(of_loop[t]) for t, s in zip(corners, slots) if names[s] not in ("thread", "icons")]
        tree = BVHTree.FromPolygons([tuple(p) for p in points], solid)
        rng = np.random.default_rng(7)
        u, v = (np.arange(40) + 0.5) / 40, rng.random(40)
        sky = np.column_stack([np.sqrt(u) * np.cos(2 * np.pi * v), np.sqrt(u) * np.sin(2 * np.pi * v), np.sqrt(1 - u)])
        flat_normal = np.zeros_like(points)
        np.add.at(flat_normal, of_loop, normals)
        flat_normal = unit(flat_normal)
        open_ = np.empty(len(points), np.float32)
        for i, (p, n) in enumerate(zip(points, flat_normal)):
            side = unit(np.cross(n, [0.3, 0.9, 0.1] if abs(n[1]) < 0.9 else [1, 0, 0]))
            rays = sky @ np.array([side, np.cross(n, side), n])
            start = Vector(p + n * 0.0005)
            total = 0.0
            for r in rays:
                hit = tree.ray_cast(start, Vector(r), 0.5)
                total += 1.0 if hit[0] is None else min(hit[3] / 0.25, 1.0)
            open_[i] = total / len(rays)

        parts = []
        for look in sorted(set(names)):
            use = corners[np.isin(slots, [i for i, n in enumerate(names) if n == look])]
            if not len(use):
                continue
            flat = use.ravel()
            p, n, t = points[of_loop[flat]], normals[flat], uvs[flat]
            low, reach = p.min(0), np.maximum(np.ptp(p, 0), 1e-6)
            tlow, treach = t.min(0), np.maximum(np.ptp(t, 0), 1e-6)
            record = np.column_stack([np.round((p - low) / reach * 65535), np.round(n * 32767), np.round((t - tlow) / treach * 65535), np.round(open_[of_loop[flat]] * 255)]).astype(np.int32)
            _, first, index = np.unique(record, axis=0, return_index=True, return_inverse=True)
            rank = np.argsort(np.argsort(first))
            rows, index = record[np.sort(first)], rank[index.ravel()]
            wide = len(rows) > 65535
            parts.append({
                "material": look, "vertices": len(rows), "triangles": len(use), "wide": wide, "low": [float(x) for x in low], "reach": [float(x) for x in reach], "uvLow": [float(x) for x in tlow], "uvReach": [float(x) for x in treach],
                "position": store(rows[:, :3].astype(np.uint16).T), "normal": store(rows[:, 3:6].astype(np.int16).T), "uv": store(rows[:, 6:8].astype(np.uint16).T), "shade": store(rows[:, 8].astype(np.uint8)),
                "index": store(index.astype(np.uint32 if wide else np.uint16)),
            })
        out[name] = parts
        print(name, sum(p["vertices"] for p in parts), "points,", sum(p["triangles"] for p in parts), "triangles", flush=True)
    text = json.dumps({"wheels": out}).encode()
    text += b" " * (-(len(text) + 4) % 4)
    packed = gzip.compress(struct.pack("<I", len(text)) + text + b"".join(blobs), 9, mtime=0)
    path.write_bytes(packed)
    print(f"{path.relative_to(ROOT)}: {len(packed) / 1e6:.2f} MB")


def preview(folder, names):
    import build as cabin_build

    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        emit(name, flatten(WHEELS[name]()))
        looks = {**cabin_build.LOOKS, "walnut": ((0.20, 0.075, 0.025), 0, 0.3), "accent": ((0.5, 0.3, 0.02), 0, 0.5)}
        for mat in bpy.data.materials:
            color, metallic, roughness = looks.get(mat.name, ((0.5, 0, 0.5), 0, 0.5))
            bsdf = mat.node_tree.nodes["Principled BSDF"]
            bsdf.inputs["Base Color"].default_value = (*color, 1)
            bsdf.inputs["Metallic"].default_value, bsdf.inputs["Roughness"].default_value = metallic, roughness
        scene = bpy.context.scene
        scene.render.engine = "CYCLES"
        scene.cycles.samples, scene.cycles.use_denoising = 12, True
        scene.render.resolution_x = scene.render.resolution_y = 520
        world = bpy.data.worlds.new("sky")
        scene.world = world
        world.node_tree.nodes["Background"].inputs[0].default_value = (0.5, 0.56, 0.66, 1)
        bpy.ops.object.light_add(type="AREA", location=(-0.5, 0.6, 0.7), rotation=(math.radians(-38), math.radians(-32), 0))
        bpy.context.object.data.energy, bpy.context.object.data.size = 14, 0.5
        camera = bpy.data.objects.new("eye", bpy.data.cameras.new("eye"))
        bpy.context.collection.objects.link(camera)
        camera.location = (0.02, 0.16, 0.58)
        camera.rotation_euler = (Vector((0, -0.01, -0.01)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle, camera.data.clip_start = math.radians(39), 0.01
        scene.camera = camera
        scene.render.filepath = str(folder / f"wheel-{name}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    if "--preview" in sys.argv:
        at = sys.argv.index("--preview")
        preview(Path(sys.argv[at + 1]), sys.argv[at + 2:] or list(WHEELS))
    else:
        pack(WHEELS, ROOT / "models/wheels.bin")
