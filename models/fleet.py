"""Builds the other cars on the island and writes models/fleet.bin: lighter copies of the coupe for rivals, and everyday
vehicles for traffic, each in three levels of detail.

    python models/fleet.py                       # build and pack everything
    python models/fleet.py --preview DIR [name]  # render check images into DIR instead

Everything here is original geometry. Axes and helpers are those of models/coupe.py: X right, Y forward, Z up, the origin
on the ground midway between the axles. The game's axes are X right, Y up, Z back.
"""

import gzip
import json
import math
import struct
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable
import bmesh
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import coupe  # noqa: E402
from coupe import ROOT, Surface, apply_modifiers, box, cut, fix_normals, join, lathe, material, new_object, patch, smooth, through  # noqa: E402

# What a spot of a vehicle is made of. The game looks the rest up by this number, in src/render/materials/fleet.ts.
KINDS = ["paint", "glass", "trim", "tire", "rim", "brake", "caliper", "headlight", "taillight", "exhaust", "plate", "indicator", "cargo", "chrome", "floor"]
for name, look in {
    "indicator": ((0.75, 0.25, 0.02), 0.0, 0.2),
    "cargo": ((0.62, 0.62, 0.60), 0.0, 0.5),
    "chrome": ((0.55, 0.55, 0.56), 1.0, 0.2),
    "floor": ((0.02, 0.02, 0.02), 0.0, 0.9),
}.items():
    coupe.MATERIALS[name] = look

SILL, WIDEST, SHOULDER, BELT, ROOF_EDGE, ROOF, CENTER = 2, 4, 5, 6, 7, 8, 9


def curve(points, y):
    """Smooth curve through (y, value) points, without overshoot."""
    return through([(p[0], p[1], 0) for p in points], y)[0]


class Vehicle:
    """The measurements of one vehicle. Curves are lists of (y, value); y runs from the back to the front."""

    def __init__(self, **over):
        self.crown = 0.035
        self.side = 0.62
        self.flat = 0.0
        self.pillars = []
        self.bumper = 0.42
        self.grille = None
        self.lamps = None
        self.tails = None
        self.doors = []
        self.mirror = None
        self.rim = "five"
        self.extras = None
        self.plate = 0.55
        self.roof_width = 0.76
        self.cladding = False
        self.__dict__.update(over)

    def rails(self, y):
        """One half of the cross section at y, from the underside up to the roof, as (x, z)."""
        w, low, belt, top = curve(self.wide, y), curve(self.low, y), curve(self.belt, y), curve(self.top, y)
        roof = w * curve(self.roof, y)
        over = max(top - belt, 0.0)
        crown = self.crown * min(1.0, 0.35 + over)
        edge = top - crown - 0.055 * min(over / 0.5, 1)
        tall = belt - low
        return [
            (w * 0.46, low),
            (w * 0.86, low + 0.006),
            (w * 0.965, low + 0.055),
            (w * 0.992, low + tall * 0.36),
            (w, low + tall * self.side),
            (w * 0.978, belt - min(0.085, tall * 0.2)),
            (w * 0.925 + (roof - w * 0.925) * 0.04, belt),
            (roof, max(edge, belt + 0.004)),
            (roof * 0.56, max(top - crown * 0.34, belt + 0.008)),
            (0.0, max(top, belt + 0.01)),
        ]


# ------------------------------------------------------------------ vehicles

HATCH = Vehicle(
    name="hatch", wheelbase=2.52, track=1.50, radius=0.312, tire=0.195, mass=1150, size=(1.98, 0.87, 1.47),
    stations=[-1.90, -1.86, -1.74, -1.60, -1.42, -1.18, -0.92, -0.52, -0.30, -0.24, 0.10, 0.42, 0.62, 0.90, 1.02, 1.26, 1.52, 1.74, 1.90, 1.98],
    wide=[(-1.90, 0.78), (-1.74, 0.84), (-1.26, 0.868), (-0.4, 0.862), (0.6, 0.86), (1.26, 0.865), (1.60, 0.835), (1.86, 0.765), (1.98, 0.675)],
    low=[(-1.90, 0.34), (-1.7, 0.23), (-1.2, 0.18), (1.3, 0.18), (1.75, 0.21), (1.98, 0.26)],
    belt=[(-1.90, 0.96), (-1.4, 0.985), (-0.5, 0.955), (0.6, 0.93), (1.02, 0.91), (1.5, 0.845), (1.86, 0.765), (1.98, 0.70)],
    top=[(-1.90, 1.00), (-1.86, 1.06), (-1.60, 1.34), (-1.42, 1.425), (-0.9, 1.462), (-0.2, 1.47), (0.10, 1.445), (0.42, 1.31), (0.90, 1.035), (1.02, 0.995), (1.5, 0.94), (1.86, 0.84), (1.98, 0.75)],
    roof=[(-1.90, 0.80), (-1.60, 0.72), (-0.9, 0.705), (0.10, 0.70), (0.62, 0.78), (1.02, 0.84), (1.6, 0.80), (1.98, 0.74)],
    screen=(0.10, 1.02), back=(-1.86, -1.42), sides=(-1.42, 0.62), pillars=[(-0.30, -0.24), (-1.18, -0.92)],
    doors=[(0.70, -0.27), (-0.27, -1.02)], mirror=(0.66, 0.955),
    lamps=(0.47, 0.42, 0.665, 0.145), tails=(0.27, 0.66, 0.88, 0.34), grille=(0.46, 0.335, 0.15), plate=0.60, bumper=0.40, rim="ten",
)

SEDAN = Vehicle(
    name="sedan", wheelbase=2.82, track=1.58, radius=0.328, tire=0.225, mass=1550, size=(2.36, 0.91, 1.45),
    stations=[-2.32, -2.27, -2.10, -1.86, -1.62, -1.41, -1.14, -0.98, -0.62, -0.34, -0.27, 0.08, 0.40, 0.72, 1.02, 1.14, 1.41, 1.72, 2.00, 2.24, 2.36],
    wide=[(-2.32, 0.76), (-2.10, 0.845), (-1.41, 0.905), (-0.4, 0.895), (0.6, 0.895), (1.41, 0.908), (1.85, 0.88), (2.2, 0.80), (2.36, 0.70)],
    low=[(-2.32, 0.33), (-2.0, 0.22), (-1.3, 0.17), (1.4, 0.17), (2.0, 0.19), (2.36, 0.23)],
    belt=[(-2.32, 0.94), (-1.9, 0.975), (-1.1, 0.965), (-0.3, 0.935), (0.72, 0.905), (1.14, 0.895), (1.7, 0.835), (2.2, 0.745), (2.36, 0.68)],
    top=[(-2.32, 1.015), (-2.10, 1.045), (-1.72, 1.075), (-1.41, 1.175), (-0.98, 1.375), (-0.62, 1.435), (-0.25, 1.45), (0.08, 1.425), (0.40, 1.30), (1.02, 1.00), (1.14, 0.975), (1.7, 0.915), (2.2, 0.815), (2.36, 0.725)],
    roof=[(-2.32, 0.78), (-1.72, 0.76), (-0.98, 0.68), (-0.3, 0.675), (0.08, 0.675), (0.72, 0.77), (1.14, 0.83), (1.9, 0.78), (2.36, 0.72)],
    screen=(0.08, 1.14), back=(-1.62, -0.98), sides=(-1.41, 0.72), pillars=[(-0.34, -0.27)],
    doors=[(0.80, -0.30), (-0.30, -1.18)], mirror=(0.74, 0.94),
    lamps=(0.56, 0.44, 0.645, 0.105), tails=(0.56, 0.40, 0.845, 0.135), grille=(0.42, 0.50, 0.22), plate=0.62, bumper=0.40, rim="five",
)

SUV = Vehicle(
    name="suv", wheelbase=2.72, track=1.62, radius=0.362, tire=0.235, mass=1850, size=(2.28, 0.945, 1.70),
    stations=[-2.20, -2.16, -2.02, -1.86, -1.62, -1.36, -1.10, -0.66, -0.36, -0.29, 0.06, 0.40, 0.72, 1.00, 1.12, 1.36, 1.66, 1.94, 2.16, 2.28],
    wide=[(-2.20, 0.82), (-2.02, 0.90), (-1.36, 0.945), (-0.4, 0.93), (0.6, 0.93), (1.36, 0.945), (1.8, 0.92), (2.12, 0.845), (2.28, 0.75)],
    low=[(-2.20, 0.42), (-1.95, 0.30), (-1.3, 0.25), (1.3, 0.25), (1.95, 0.28), (2.28, 0.34)],
    belt=[(-2.20, 1.10), (-1.6, 1.115), (-0.4, 1.085), (0.72, 1.055), (1.12, 1.035), (1.66, 0.99), (2.12, 0.92), (2.28, 0.855)],
    top=[(-2.20, 1.14), (-2.16, 1.22), (-2.02, 1.50), (-1.86, 1.63), (-1.36, 1.685), (-0.4, 1.70), (0.06, 1.675), (0.40, 1.54), (1.00, 1.165), (1.12, 1.125), (1.66, 1.09), (2.12, 1.01), (2.28, 0.905)],
    roof=[(-2.20, 0.84), (-1.86, 0.75), (-1.0, 0.735), (0.06, 0.73), (0.72, 0.80), (1.12, 0.86), (1.8, 0.83), (2.28, 0.78)],
    screen=(0.06, 1.12), back=(-2.16, -1.86), sides=(-1.86, 0.72), pillars=[(-0.36, -0.29), (-1.36, -1.10)],
    doors=[(0.80, -0.32), (-0.32, -1.20)], mirror=(0.74, 1.10),
    lamps=(0.50, 0.48, 0.835, 0.10), tails=(0.33, 0.68, 1.02, 0.34), grille=(0.46, 0.66, 0.26), plate=0.78, bumper=0.55, rim="five", cladding=True,
)

VAN = Vehicle(
    name="van", wheelbase=3.30, track=1.72, radius=0.345, tire=0.225, mass=2300, size=(2.80, 1.01, 2.42),
    stations=[-2.74, -2.70, -2.56, -2.20, -1.65, -1.05, -0.35, 0.30, 0.62, 0.68, 1.12, 1.46, 1.74, 1.96, 2.06, 2.30, 2.54, 2.70, 2.80],
    wide=[(-2.74, 0.97), (-2.60, 1.0), (-0.5, 1.01), (1.2, 1.01), (1.9, 1.0), (2.4, 0.965), (2.68, 0.885), (2.80, 0.80)],
    low=[(-2.74, 0.44), (-2.5, 0.32), (-1.6, 0.25), (1.7, 0.23), (2.4, 0.26), (2.80, 0.32)],
    belt=[(-2.74, 1.36), (0.5, 1.36), (1.74, 1.33), (2.06, 1.29), (2.5, 1.21), (2.70, 1.12), (2.80, 1.03)],
    top=[(-2.74, 2.33), (-2.60, 2.39), (-1.5, 2.42), (0.62, 2.42), (1.12, 2.35), (1.46, 2.07), (1.96, 1.50), (2.06, 1.42), (2.5, 1.32), (2.70, 1.22), (2.80, 1.09)],
    roof=[(-2.74, 0.90), (-1.0, 0.885), (0.6, 0.875), (1.12, 0.86), (1.96, 0.87), (2.5, 0.86), (2.80, 0.82)],
    screen=(1.12, 2.06), back=None, sides=(0.68, 1.74), pillars=[], crown=0.05,
    doors=[(1.84, 0.65)], mirror=(1.70, 1.46),
    lamps=(0.40, 0.56, 0.93, 0.21), tails=(0.17, 0.90, 1.08, 0.52), grille=(0.52, 0.70, 0.24), plate=0.66, bumper=0.42, rim="steel", extras="van",
)

PICKUP = Vehicle(
    name="pickup", wheelbase=3.36, track=1.68, radius=0.388, tire=0.265, mass=2150, size=(2.72, 0.98, 1.86),
    stations=[-2.64, -2.60, -2.42, -2.10, -1.68, -1.20, -0.86, -0.82, -0.72, -0.44, -0.10, 0.12, 0.19, 0.44, 0.76, 1.10, 1.36, 1.48, 1.68, 2.02, 2.34, 2.60, 2.72],
    wide=[(-2.64, 0.93), (-2.42, 0.955), (-1.68, 0.98), (-0.5, 0.96), (0.8, 0.96), (1.68, 0.98), (2.2, 0.955), (2.56, 0.885), (2.72, 0.80)],
    low=[(-2.64, 0.52), (-2.4, 0.42), (-1.5, 0.35), (1.5, 0.33), (2.3, 0.36), (2.72, 0.42)],
    belt=[(-2.64, 1.21), (-0.9, 1.215), (0.2, 1.205), (1.10, 1.18), (1.48, 1.15), (2.1, 1.08), (2.56, 0.97), (2.72, 0.88)],
    top=[(-2.64, 1.235), (-0.86, 1.235), (-0.82, 1.26), (-0.72, 1.74), (-0.44, 1.835), (0.12, 1.86), (0.44, 1.835), (0.76, 1.70), (1.36, 1.30), (1.48, 1.255), (2.1, 1.19), (2.56, 1.07), (2.72, 0.93)],
    roof=[(-2.64, 0.93), (-0.86, 0.90), (-0.72, 0.76), (0.12, 0.745), (0.76, 0.78), (1.48, 0.86), (2.3, 0.85), (2.72, 0.80)],
    screen=(0.44, 1.48), back=(-0.82, -0.72), sides=(-0.72, 1.10), pillars=[(0.12, 0.19)],
    doors=[(1.18, 0.155), (0.155, -0.80)], mirror=(1.12, 1.24),
    lamps=(0.42, 0.56, 0.90, 0.16), tails=(0.16, 0.86, 0.99, 0.34), grille=(0.50, 0.82, 0.28), plate=0.80, bumper=0.60, rim="five", extras="bed", cladding=True,
)

TRUCK = Vehicle(
    name="truck", wheelbase=4.20, track=1.86, radius=0.42, tire=0.26, mass=6500, size=(3.72, 1.20, 3.35),
    stations=[1.30, 1.34, 1.46, 1.70, 1.76, 2.14, 2.50, 2.84, 3.10, 3.20, 3.36, 3.54, 3.66, 3.72],
    wide=[(1.30, 1.08), (1.46, 1.10), (2.5, 1.10), (3.1, 1.08), (3.54, 1.02), (3.72, 0.92)],
    low=[(1.30, 0.46), (2.5, 0.42), (3.3, 0.42), (3.72, 0.48)],
    belt=[(1.30, 1.55), (2.5, 1.53), (3.20, 1.47), (3.54, 1.38), (3.72, 1.24)],
    top=[(1.30, 2.40), (1.46, 2.46), (2.3, 2.48), (2.50, 2.46), (2.84, 2.30), (3.20, 1.66), (3.36, 1.55), (3.54, 1.45), (3.72, 1.28)],
    roof=[(1.30, 0.90), (2.5, 0.89), (3.20, 0.90), (3.72, 0.90)],
    screen=(2.50, 3.36), back=None, sides=(1.76, 3.10), pillars=[], crown=0.045,
    doors=[(3.14, 1.73)], mirror=(3.08, 1.72),
    lamps=(0.36, 0.72, 0.84, 0.17), tails=None, grille=(0.60, 1.05, 0.26), plate=0.60, bumper=0.62, rim="steel", extras="box",
)

VEHICLES = [HATCH, SEDAN, SUV, VAN, PICKUP, TRUCK]

# ---------------------------------------------------------------------- body


def build_shell(v, levels):
    """The body as one closed smooth surface, with windows marked by material."""
    bm = bmesh.new()
    PAINT, GLASS, TRIM = range(3)
    grid = []
    for y in v.stations:
        right = v.rails(y)
        row = [bm.verts.new((x, y, z)) for x, z in right]
        row += [bm.verts.new((-x, y, z)) for x, z in reversed(right[:-1])]
        grid.append(row)
    n, top = len(grid[0]), CENTER
    windows = {}
    rail_of = lambda k: k if k <= top else 2 * top - k
    within = lambda y0, y1, span: span and y0 >= span[0] - 0.01 and y1 <= span[1] + 0.01

    for i in range(len(grid) - 1):
        y0, y1 = v.stations[i], v.stations[i + 1]
        for k in range(n):
            a, b, c, d = grid[i][k], grid[i][(k + 1) % n], grid[i + 1][(k + 1) % n], grid[i + 1][k]
            face = bm.faces.new((a, d, c, b))
            low = min(rail_of(k), rail_of((k + 1) % n))
            wraps = k == n - 1
            face.material_index = TRIM if wraps or low == 0 else PAINT
            if wraps:
                continue
            if low >= ROOF_EDGE and within(y0, y1, v.screen):
                windows.setdefault("screen", []).append(face)
            elif low >= ROOF_EDGE and within(y0, y1, v.back):
                windows.setdefault("back", []).append(face)
            elif low == BELT and within(y0, y1, v.sides) and not any(within(y0, y1, p) for p in v.pillars):
                # Each window between two pillars is one piece.
                piece = sum(y0 >= p[1] - 0.01 for p in v.pillars)
                windows.setdefault(("right" if k < top else "left", piece), []).append(face)

    # Close both ends with a bulging grid, so the bumpers are rounded in plan view.
    for row, sign, bulge in ((grid[0], -1, v.bulge[0] if hasattr(v, "bulge") else 0.05), (grid[-1], 1, v.bulge[1] if hasattr(v, "bulge") else 0.07)):
        columns, rows = 6, []
        middle = (row[0].co.z + row[top].co.z) / 2
        reach = max((row[top].co.z - row[0].co.z) / 2, 0.1)
        for k in range(top):
            r, l = row[k], row[n - 1 - k]
            strip = [r]
            for c in range(1, columns):
                f = c / columns
                p = r.co.lerp(l.co, f)
                height = max(0.0, 1 - ((p.z - middle) / reach) ** 2)
                p.y += sign * bulge * (1 - (2 * f - 1) ** 2) * (0.35 + 0.65 * height)
                strip.append(bm.verts.new(p))
            strip.append(l)
            rows.append(strip)
        for a, b in zip(rows, rows[1:]):
            for c in range(columns):
                quad = (a[c], b[c], b[c + 1], a[c + 1])
                bm.faces.new(quad if sign > 0 else quad[::-1])
        last, apex = rows[-1], row[top]
        for c in range(columns):
            tri = (last[c], apex, last[c + 1])
            bm.faces.new(tri if sign > 0 else tri[::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    crease = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
    for faces in windows.values():
        ring = bmesh.ops.inset_region(bm, faces=faces, thickness=0.026, depth=-0.005, use_even_offset=True)["faces"]
        for f in ring:
            f.material_index = TRIM
        for f in faces:
            f.material_index = GLASS
        inside = set(faces)
        for f in list(faces) + ring:
            for e in f.edges:
                if len({g.material_index for g in e.link_faces}) > 1 or not all(g in inside for g in e.link_faces):
                    e[crease] = max(e[crease], 0.55)
    for i in range(len(grid) - 1):
        for k, amount in ((SHOULDER, 0.45), (SILL, 0.6), (ROOF_EDGE, 0.12)):
            for index in (k, n - 1 - k):
                edge = bm.edges.get((grid[i][index], grid[i + 1][index]))
                if edge:
                    edge[crease] = max(edge[crease], amount)
    for row, amount in ((grid[0], 0.55 if v.name in ("van", "truck") else 0.3),):
        for k in range(BELT, n - 1 - BELT):
            edge = bm.edges.get((row[k], row[k + 1]))
            if edge:
                edge[crease] = amount

    mesh = bpy.data.meshes.new("shell")
    bm.to_mesh(mesh)
    bm.free()
    for m in ("paint", "glass", "trim"):
        mesh.materials.append(material(m))
    obj = bpy.data.objects.new("shell", mesh)
    bpy.context.collection.objects.link(obj)
    sub = obj.modifiers.new("smooth", "SUBSURF")
    sub.levels = sub.render_levels = levels
    return apply_modifiers(obj)


def cut_arches(v, shell):
    half = curve(v.wide, 0)
    for y in (v.wheelbase / 2, -v.wheelbase / 2):
        if y < v.stations[0]:
            continue
        for side in (-1, 1):
            depth = 0.56
            bpy.ops.mesh.primitive_cylinder_add(vertices=56, radius=v.radius + 0.045, depth=depth, location=(side * (half - 0.36 + depth / 2), y, v.radius + 0.015), rotation=(0, math.pi / 2, 0))
            cutter = bpy.context.object
            cutter.data.materials.append(material("floor"))
            cut(shell, cutter)


def recess(shell, left, right, bottom, top, depth, front, columns=20):
    """Like the coupe's: a panel sunk into the bumper by an even depth, following its curve."""
    coupe.recess(shell, left, right, bottom, top, depth, front=front, columns=columns)


def add_details(v, shell):
    parts = []
    half = curve(v.wide, 0)
    if v.grille:
        wide, z, tall = v.grille
        recess(shell, -wide, wide, z - tall / 2, z + tall / 2, 0.035, True)
    surface = Surface(shell)

    def on(x, y, z, direction, lift):
        """A point on the skin, seen from the front (1), the back (-1), or a side ('l', 'r')."""
        if direction in (1, -1):
            return surface.hit((x, 9 * direction, z), (0, -direction, 0), lift)
        way = 1 if direction == "r" else -1
        return surface.hit((3 * way, y, z), (-way, 0, 0), lift)

    def around(direction, side, z, x0, length, columns):
        """Points on the skin at one height, evenly spaced: outward from x0 on an end of the body, around its corner and along its side."""
        trail = []
        for i in range(90):
            p = on(side * (x0 + (half * 1.02 - x0) * i / 89), 0, z, direction, 0.004)
            # Where the end turns into the side, one goes on along the side.
            if p is None or (trail and abs(p.y - trail[-1].y) > 0.05):
                break
            trail.append(p)
        if trail:
            y = trail[-1].y
            for i in range(1, 60):
                p = on(0, y - direction * i * 0.012, z, "r" if side > 0 else "l", 0.004)
                if p and (p - trail[-1]).length < 0.06:
                    trail.append(p)
        if len(trail) < 2:
            return None
        run = [0.0]
        for p, q in zip(trail, trail[1:]):
            run.append(run[-1] + (q - p).length)
        out = []
        for c in range(columns + 1):
            at = min(length * c / columns, run[-1])
            k = max(next((i for i, r in enumerate(run) if r >= at), len(run) - 1), 1)
            f = (at - run[k - 1]) / max(run[k] - run[k - 1], 1e-6)
            out.append(trail[k - 1].lerp(trail[k], min(max(f, 0), 1)))
        return out

    def cluster(mat, direction, side, spec, columns=14, rows=5, rise=0.0, point=0.0):
        """A lamp of a certain length and height that wraps around a corner."""
        length, x0, z, tall = spec
        lines = [around(direction, side, z + tall * (t / (rows - 1) - 0.5), x0, length, columns) for t in range(rows)]
        if not all(lines):
            return
        shaped = []
        for t, row in enumerate(lines):
            up = t / (rows - 1) - 0.5
            new = []
            for c, p in enumerate(row):
                # Slimmer toward the inner end, and rising a little toward the outer one.
                f = c / columns
                z_ = z + tall * up * (1 - point * (1 - f)) + rise * f
                q = on(p.x, p.y, z_, direction, 0.004) if abs(p.x) < half * 0.9 else on(0, p.y, z_, "r" if side > 0 else "l", 0.004)
                new.append(q if q and (q - p).length < 0.12 else p)
            shaped.append(new)
        parts.append(patch("lamp", mat, shaped, (side * 0.5, direction, 0)))

    # Bars in the grille opening, bent like the nose.
    if v.grille:
        wide, z, tall = v.grille
        count = 3 if tall < 0.2 else 5
        for i in range(count):
            zz = z - tall / 2 + tall * (i + 0.5) / count
            rows = []
            for h in (-0.007, 0.007):
                rows.append([surface.hit((-wide + 2 * wide * c / 16, 9, zz + h), (0, -1, 0), 0.016) for c in range(17)])
            if all(p for row in rows for p in row):
                parts.append(patch("bar", "trim" if v.name in ("hatch", "van", "truck") else "chrome", rows, (0, 1, 0)))

    if v.lamps:
        for side in (-1, 1):
            cluster("headlight", 1, side, v.lamps, rise=0.03, point=0.35)
            length, x0, z, tall = v.lamps
            cluster("indicator", 1, side, (length * 0.9, x0 + 0.04, z - tall / 2 - 0.02, 0.018), rows=2, rise=0.02)
    if v.tails:
        for side in (-1, 1):
            cluster("taillight", -1, side, v.tails, point=0.2 if v.name in ("sedan",) else 0)
            length, x0, z, tall = v.tails
            cluster("indicator", -1, side, (length * 0.92, x0 + 0.01, z - tall * 0.5 - 0.035, 0.05), rows=2)
        z = min(v.tails[2] + 0.62, curve(v.top, v.stations[2]) - 0.05)
        rows = [[on(-0.18 + 0.36 * c / 6, 0, z + 0.012 * s, -1, 0.004) for c in range(7)] for s in (-1, 1)]
        if all(p for row in rows for p in row):
            parts.append(patch("brakelight", "taillight", rows, (0, -1, 0)))

    # Dark plastic low on both ends breaks up the paint.
    for direction, y in ((1, v.stations[-1]), (-1, v.stations[0])):
        if v.extras == "box" and direction == -1:
            continue
        low = curve(v.low, y)
        for z0, z1, wide in ((low + 0.045, low + 0.13, half * 0.80),):
            rows = [[on(-wide + 2 * wide * c / 24, 0, z0 + (z1 - z0) * t, direction, 0.005) for c in range(25)] for t in (0, 0.5, 1)]
            if all(p for row in rows for p in row):
                parts.append(patch("valance", "trim", rows, (0, direction, 0)))

    # Plates, deliberately blank, on both ends.
    for direction, z in ((1, v.bumper - 0.02), (-1, v.plate)):
        rows = [[on(-0.25 + 0.5 * c / 6, 0, z + 0.055 * s, direction, 0.007) for c in range(7)] for s in (-1, 1)]
        if v.extras != "box" or direction == 1:
            if all(p for row in rows for p in row):
                parts.append(patch("plate", "plate", rows, (0, direction, 0)))

    def line(points, direction, width=0.006):
        """A shut line: points as (y, z) on a side."""
        rows = []
        for (a0, b0), (a1, b1) in zip(points, points[1:]):
            length = math.hypot(a1 - a0, b1 - b0)
            na, nb = -(b1 - b0) / length * width / 2, (a1 - a0) / length * width / 2
            steps = int(length / 0.07) + 1
            for t in range(steps + 1):
                f = t / steps
                a, b = a0 + (a1 - a0) * f, b0 + (b1 - b0) * f
                pair = [on(0, a + na * s, b + nb * s, direction, 0.0014) for s in (1, -1)]
                if all(pair):
                    rows.append(pair)
        if len(rows) > 1:
            parts.append(patch("line", "trim", rows, (1 if direction == "r" else -1, 0, 0)))

    low = curve(v.low, 0) + 0.075
    for side in ("l", "r"):
        way = 1 if side == "r" else -1
        for front, back in v.doors:
            belt = curve(v.belt, (front + back) / 2)
            line([(front, belt - 0.02), (front + 0.02, low + 0.30), (front - 0.04, low)], side)
            line([(back, belt - 0.02), (back, low + 0.32), (back + 0.05, low)], side)
            line([(front - 0.04, low), (back + 0.05, low)], side)
            spot = on(0, back + 0.15, belt - 0.135, side, 0.004)
            if spot:
                parts.append(box("handle", "trim" if v.name != "sedan" else "chrome", (0.022, 0.15, 0.026), (spot.x + way * 0.004, back + 0.15, belt - 0.135), 0.006))
        if v.mirror:
            y, z = v.mirror
            big = 1.5 if v.name in ("van", "truck") else 1.0
            spot = on(0, y, z - 0.03, side, 0)
            x = (spot.x if spot else way * half * 0.93) + way * 0.10
            parts.append(box("mirror", "paint" if big == 1.0 else "trim", (0.17, 0.10, 0.115 * big ** 1.6), (x + way * 0.03, y, z + 0.035 * big), 0.034))
            parts.append(box("mirror_glass", "glass", (0.135, 0.006, 0.082 * big ** 1.6), (x + way * 0.03, y - 0.051, z + 0.035 * big), 0.002))
            parts.append(box("mirror_arm", "trim", (0.13, 0.05, 0.03), (x - way * 0.05, y + 0.012, z - 0.022), 0.008))
        if v.cladding:
            # Dark plastic around the arches and along the sill.
            for y in (v.wheelbase / 2, -v.wheelbase / 2):
                rows = []
                for i in range(25):
                    a = math.radians(-8 + 196 * i / 24)
                    pair = [on(0, y + math.cos(a) * (v.radius + r), v.radius + 0.015 + math.sin(a) * (v.radius + r), side, 0.008) for r in (0.052, 0.112)]
                    if all(pair):
                        rows.append(pair)
                if len(rows) > 2:
                    parts.append(patch("arch", "trim", rows, (way, 0, 0)))
            rows = []
            for i in range(25):
                y = -v.wheelbase / 2 + v.radius + 0.10 + (v.wheelbase - 2 * v.radius - 0.20) * i / 24
                pair = [on(0, y, z, side, 0.008) for z in (curve(v.low, y) + 0.075, curve(v.low, y) + 0.20)]
                if all(pair):
                    rows.append(pair)
            parts.append(patch("sillguard", "trim", rows, (way, 0, 0)))

    if v.name in ("hatch", "sedan", "suv"):
        parts.append(box("tailpipe", "exhaust", (0.09, 0.10, 0.045), (0.46, v.stations[0] + 0.02, curve(v.low, v.stations[0]) + 0.005), 0.012))
    if v.name == "suv":
        for side in (-1, 1):
            y0, y1 = -1.55, -0.02
            x = curve(v.wide, -0.8) * curve(v.roof, -0.8) * 0.90
            rows = [[surface.hit((side * (x + dx), y0 + (y1 - y0) * i / 16, 9), (0, 0, -1), lift) for i in range(17)] for dx, lift in ((-0.022, 0.0), (-0.016, 0.034), (0.016, 0.034), (0.022, 0.0))]
            if all(p for row in rows for p in row):
                parts.append(patch("rail", "trim", rows, (0, 0, 1)))
    # Wipers and the seam below the windshield.
    y = v.screen[1] - 0.05
    for x, turn in ((-0.52, 0.05), (0.10, 0.05)):
        spot = surface.hit((x + 0.2, y, 9), (0, 0, -1), 0.012)
        if spot:
            parts.append(box("wiper", "trim", (0.55, 0.018, 0.012), tuple(spot), 0.0, (math.atan2(curve(v.top, y) - curve(v.top, y - 0.2), 0.2), 0, turn)))

    if v.extras == "van":
        for side in (-1, 1):
            # Rails of the sliding door, and the joint of the back doors.
            parts.append(box("track", "trim", (0.02, 1.35, 0.03), (side * (half * 1.0), -1.15, 1.42), 0.006))
        parts.append(box("joint", "trim", (0.008, 0.012, 1.55), (0, v.stations[0] - 0.052, 1.38), 0.0))
        for z in (0.95, 1.95):
            for side in (-1, 1):
                parts.append(box("hinge", "trim", (0.05, 0.03, 0.09), (side * 0.93, v.stations[0] - 0.015, z), 0.01))
        parts.append(box("bumper", "trim", (1.86, 0.14, 0.17), (0, v.stations[0] - 0.03, 0.47), 0.03))
        line([(0.52, 1.24), (0.52, 0.42)], "l")
        line([(-0.92, 2.05), (-0.92, 0.42)], "l")
        line([(0.52, 2.05), (0.52, 0.42)], "r")
        line([(-0.92, 2.05), (-0.92, 0.42)], "r")
    if v.extras == "bed":
        # The open bed: a dark tray let into the back.
        y0, y1 = -2.52, -0.94
        for side in (-1, 1):
            parts.append(box("bedrail", "trim", (0.10, y1 - y0 + 0.1, 0.035), (side * 0.80, (y0 + y1) / 2, 1.255), 0.012))
        parts.append(box("tailgate", "trim", (1.56, 0.07, 0.035), (0, y0 - 0.03, 1.255), 0.012))
        parts.append(box("bumper", "chrome", (1.80, 0.13, 0.16), (0, v.stations[0] - 0.03, 0.56), 0.03))
        parts.append(box("frontbumper", "trim", (1.50, 0.12, 0.10), (0, v.stations[-1] + 0.030, 0.50), 0.03))
    if v.extras == "box":
        # Frame, cargo box, tanks and the underrun guard.
        parts.append(box("cargo", "cargo", (2.40, 4.95, 2.42), (0, -1.28, 2.12), 0.025))
        for y in (-3.74, 1.18):
            parts.append(box("frame", "chrome", (2.42, 0.05, 2.44), (0, y, 2.12), 0.012))
        parts.append(box("chassis", "floor", (0.86, 6.6, 0.24), (0, -0.40, 0.72), 0.0))
        parts.append(box("skirtboard", "trim", (2.38, 4.9, 0.06), (0, -1.28, 0.87), 0.01))
        for side in (-1, 1):
            parts.append(box("tank", "chrome" if side > 0 else "trim", (0.44, 1.10, 0.46), (side * 0.86, 0.42, 0.60), 0.07))
            parts.append(box("lamps", "taillight", (0.34, 0.03, 0.12), (side * 0.92, -3.79, 0.70), 0.01))
            parts.append(box("turn", "indicator", (0.10, 0.032, 0.12), (side * 0.70, -3.79, 0.70), 0.01))
            parts.append(box("flap", "floor", (0.46, 0.02, 0.42), (side * 0.93, -2.72, 0.42), 0.0))
        parts.append(box("guard", "trim", (2.30, 0.08, 0.13), (0, -3.72, 0.50), 0.02))
        parts.append(box("plate", "plate", (0.50, 0.012, 0.11), (0, -3.80, 0.68), 0.0))
        parts.append(box("doorjoint", "trim", (0.012, 0.012, 2.34), (0, -3.77, 2.12), 0.0))
        for x in (-0.55, -0.35, 0.35, 0.55):
            parts.append(box("bar", "chrome", (0.03, 0.03, 2.30), (x, -3.785, 2.12), 0.008))
        # A wind deflector over the cab, closed at the sides.
        shape = [(2.62, 2.44), (2.36, 2.70), (2.00, 2.96), (1.60, 3.14), (1.34, 3.20)]
        verts, faces = [], []
        for x in (-1.04, -0.90, 0.90, 1.04):
            drop = 0.06 if abs(x) > 1 else 0
            verts += [(x, y, z - drop) for y, z in shape] + [(x, y, 2.40) for y, _ in shape]
        for a in range(3):
            for i in range(4):
                p, q = a * 10 + i, (a + 1) * 10 + i
                faces.append((p, p + 1, q + 1, q))
        for a in (0, 3):
            faces += [(a * 10 + i, a * 10 + i + 1, a * 10 + i + 6, a * 10 + i + 5) for i in range(4)]
        parts.append(smooth(fix_normals(new_object("deflector", verts, faces, ["paint"])), 30))
    return parts


def cut_bed(shell):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -1.73, 1.12))
    cutter = bpy.context.object
    cutter.scale = (1.50, 1.58, 0.90)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    cutter.data.materials.append(material("floor"))
    cut(shell, cutter)


# -------------------------------------------------------------------- wheels


def build_wheel(v, detail):
    """One wheel at the origin with its outer face toward +X. The left ones are the same, turned around."""
    r, half, rim = v.radius, v.tire / 2, v.radius * (0.70 if v.rim != "steel" else 0.60)
    seg = {0: 40, 1: 20, 2: 10}[detail]
    tread = [(-half + 0.02, rim), (-half - 0.002, rim + (r - rim) * 0.35), (-half + 0.012, r - 0.012), (-half + 0.03, r), (half - 0.03, r), (half - 0.012, r - 0.012), (half + 0.002, rim + (r - rim) * 0.35), (half - 0.02, rim)]
    parts = [lathe("tire", tread if detail < 2 else [tread[i] for i in (0, 2, 5, 7)], ["tire"], 0, seg)]
    face = half - 0.03
    if detail == 2:
        parts.append(lathe("disc", [(face, 0.001), (face, rim), (face - 0.02, rim), (face - 0.02, 0.001)], ["rim"], 0, seg))
        return join("wheel", parts)
    barrel = [(half - 0.012, rim + 0.003), (half - 0.006, rim - 0.012), (half - 0.05, rim - 0.022), (-half + 0.03, rim - 0.022), (-half + 0.015, rim + 0.003)]
    parts.append(lathe("rim", barrel, ["rim"], 0, seg))
    parts.append(lathe("back", [(-0.01, 0.001), (-0.01, rim - 0.022), (-0.03, rim - 0.022), (-0.03, 0.001)], ["floor"], 0, seg))
    if v.rim == "steel":
        dish = [(face - 0.075, 0.001), (face - 0.075, rim * 0.34), (face - 0.022, rim * 0.52), (face - 0.030, rim * 0.80), (face - 0.055, rim - 0.018), (face - 0.075, rim - 0.018), (face - 0.09, 0.001)]
        parts.append(lathe("dish", dish, ["rim"], 0, seg))
        parts.append(lathe("cap", [(face - 0.04, 0.001), (face - 0.045, rim * 0.22), (face - 0.08, rim * 0.24), (face - 0.08, 0.001)], ["trim"], 0, max(seg // 2, 8)))
        if detail == 0:
            for i in range(8):
                a = 2 * math.pi * i / 8
                parts.append(box("hole", "floor", (0.012, rim * 0.18, rim * 0.10), (face - 0.024, math.cos(a) * rim * 0.67, math.sin(a) * rim * 0.67), 0, (a + math.pi / 2, 0, 0)))
    else:
        count, spread = (5, 0.30) if v.rim == "five" else (10, 0.13)
        for i in range(count):
            verts, faces = [], []
            a = 2 * math.pi * i / count
            radial, sideways = Vector((0, math.cos(a), math.sin(a))), Vector((0, -math.sin(a), math.cos(a)))
            sections = [(0.045, spread * 0.10, face - 0.030), (rim * 0.5, spread * 0.085, face - 0.018), (rim - 0.012, spread * 0.13, face - 0.008)]
            for at, w, x in sections:
                for sx, sw in ((0, -1), (0, 1), (0.026, 0.8), (0.026, -0.8)):
                    verts.append(tuple(radial * at + sideways * w * sw + Vector((x - sx, 0, 0))))
            for s in range(2):
                for j in range(4):
                    p, q = s * 4 + j, s * 4 + (j + 1) % 4
                    faces.append((p, q, q + 4, p + 4))
            spoke = new_object("spoke", verts, faces, ["rim"])
            parts.append(smooth(fix_normals(spoke)))
        parts.append(lathe("hub", [(face - 0.022, 0.001), (face - 0.026, 0.045), (face - 0.032, 0.062), (face - 0.07, 0.064), (face - 0.07, 0.001)], ["rim"], 0, max(seg // 2, 8)))
    return join("wheel", parts)


# ------------------------------------------------------------------ assembly


def triangulate(obj):
    tri = obj.modifiers.new("tri", "TRIANGULATE")
    tri.keep_custom_normals = True
    return apply_modifiers(obj)


def thin_out(obj, triangles):
    """Fewer triangles, in place of the ones that matter least."""
    now = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if now > triangles:
        dec = obj.modifiers.new("fewer", "DECIMATE")
        dec.ratio = triangles / now
        apply_modifiers(obj)
    return obj


def copy_of(obj, name):
    twin = obj.copy()
    twin.data = obj.data.copy()
    twin.name = name
    bpy.context.collection.objects.link(twin)
    return twin


def build_body(v):
    shell = build_shell(v, 2)
    cut_arches(v, shell)
    if v.extras == "bed":
        cut_bed(shell)
    details = add_details(v, shell)
    return join("body", [smooth(shell, 38), *details])


def bake_occlusion(objects, samples=64):
    """Share of open sky at each vertex, with the ground below."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.world = scene.world or bpy.data.worlds.new("occlusion")
    scene.world.light_settings.distance = 6
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0))
    footprint = bpy.context.object
    footprint.scale = (2.2, 5.2, 1)
    everything = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for obj in objects:
        for other in everything:
            other.hide_render = other is not obj and other is not footprint
        colors = obj.data.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        obj.data.color_attributes.active_color = colors
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    for other in everything:
        other.hide_render = False
    bpy.data.objects.remove(footprint)


def pack(obj):
    """Vertices of a mesh in the game's axes: place in quarter millimeters, normal, open sky and material, and its triangles."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    count = len(mesh.loops)
    normals = np.empty(count * 3, np.float32)
    mesh.corner_normals.foreach_get("vector", normals)
    corner_vertex = np.empty(count, np.int32)
    mesh.loops.foreach_get("vertex_index", corner_vertex)
    places = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", places)
    places = places.reshape(-1, 3)
    sky = np.ones(len(mesh.vertices), np.float32)
    if mesh.color_attributes:
        colors = np.empty(len(mesh.vertices) * 4, np.float32)
        mesh.color_attributes[0].data.foreach_get("color", colors)
        sky = colors.reshape(-1, 4)[:, 0]
    triangles = np.array([(t.loops[0], t.loops[1], t.loops[2]) for t in mesh.loop_triangles], np.int32)
    slots = [KINDS.index(m.name.split(".")[0]) for m in mesh.materials]
    kinds = np.array([slots[t.material_index] for t in mesh.loop_triangles], np.int32)

    corners = triangles.reshape(-1)
    kind = np.repeat(kinds, 3)
    p = places[corner_vertex[corners]]
    n = normals.reshape(-1, 3)[corners]
    record = np.empty((len(corners), 8), np.int16)
    record[:, 0] = np.round(p[:, 0] * 4000)
    record[:, 1] = np.round(p[:, 2] * 4000)
    record[:, 2] = np.round(-p[:, 1] * 4000)
    record[:, 3] = np.round(n[:, 0] * 127)
    record[:, 4] = np.round(n[:, 2] * 127)
    record[:, 5] = np.round(-n[:, 1] * 127)
    record[:, 6] = np.round(np.clip(sky[corner_vertex[corners]], 0, 1) * 255)
    record[:, 7] = kind
    unique, index = np.unique(record, axis=0, return_inverse=True)
    return unique, index.reshape(-1).astype(np.uint32)


def load_coupe():
    """The finished coupe, joined into one body and one wheel of each axle."""
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "models/coupe.glb"))
    objects = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in objects:
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    named = {}
    for o in objects:
        named.setdefault(o.name.split(".")[0], []).append(o)
    return named


def build_coupe():
    named = load_coupe()
    body = [o for name, group in named.items() if not name.startswith(("wheel", "hub")) for o in group]
    wheels = [o for name, group in named.items() if name.startswith("wheel_FR") for o in group]
    for name, group in named.items():
        for o in group:
            if o not in body and o not in wheels:
                bpy.data.objects.remove(o)
    for o in body + wheels:
        for attribute in list(o.data.color_attributes):
            o.data.color_attributes.remove(attribute)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.ops.object.transform_apply(location=o in body, rotation=True, scale=True)
        if o in wheels:
            o.location = (0, 0, 0)
    return join("body", body) if len(body) > 1 else body[0], join("wheel", wheels) if len(wheels) > 1 else wheels[0]


LEVELS = {"coupe": ((42000, 3800), (9000, 900), (1700, 150)), "other": ((22000, 2600), (6000, 700), (1300, 130))}


def make(name):
    """Bodies and wheels of one vehicle in all levels of detail."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if name == "coupe":
        body, wheel = build_coupe()
        wheels = [wheel, copy_of(wheel, "wheel1"), copy_of(wheel, "wheel2")]
    else:
        v = next(x for x in VEHICLES if x.name == name)
        body = build_body(v)
        wheels = [build_wheel(v, detail) for detail in range(3)]
    bodies = [body, copy_of(body, "body1"), copy_of(body, "body2")]
    sizes = LEVELS.get(name, LEVELS["other"])
    for (b, w), body_, wheel_ in zip(sizes, bodies, wheels):
        for obj, count in ((body_, b), (wheel_, w)):
            thin_out(obj, count)
            smooth(obj, 40 if count > 3000 else 55)
            triangulate(obj)
    return bodies, wheels


def main():
    header = {"kinds": KINDS, "models": {}}
    blob = b""
    for name in ["coupe"] + [v.name for v in VEHICLES]:
        bodies, wheels = make(name)
        bake_occlusion(bodies, 48)
        entry = {"body": [], "wheel": []}
        for kind, objects in (("body", bodies), ("wheel", wheels)):
            for obj in objects:
                records, index = pack(obj)
                wide = len(records) > 65535
                part = records.T.tobytes() + index.astype(np.uint32 if wide else np.uint16).tobytes()
                part += b"\0" * (-len(part) % 4)
                entry[kind].append([len(blob), len(records), len(index), int(wide)])
                blob += part
        if name == "coupe":
            entry |= {"wheelbase": coupe.WHEELBASE, "track": [coupe.TRACK["F"], coupe.TRACK["R"]], "radius": coupe.TIRE_RADIUS["F"], "size": [2.27, 0.95, 1.28], "mass": 1600}
        else:
            v = next(x for x in VEHICLES if x.name == name)
            entry |= {"wheelbase": v.wheelbase, "track": [v.track, v.track], "radius": v.radius, "size": list(v.size), "mass": v.mass}
        header["models"][name] = entry
        print(name, [(e[2] // 3) for e in entry["body"]], [(e[2] // 3) for e in entry["wheel"]])
    text = json.dumps(header).encode()
    text += b" " * (-(len(text) + 4) % 4)
    packed = gzip.compress(struct.pack("<I", len(text)) + text + blob, 9, mtime=0)
    (ROOT / "models/fleet.bin").write_bytes(packed)
    print(f"models/fleet.bin: {len(packed) / 1e6:.2f} MB")


def preview(folder, names):
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        bodies, wheels = make(name)
        for o in bodies[1:] + wheels[1:]:
            bpy.data.objects.remove(o)
        v = next((x for x in VEHICLES if x.name == name), None)
        base, track, radius = (v.wheelbase, v.track, v.radius) if v else (coupe.WHEELBASE, 1.62, 0.35)
        for y in (base / 2, -base / 2):
            for side in (-1, 1):
                w = copy_of(wheels[0], "w")
                w.location = (side * track / 2, y, radius)
                w.rotation_euler = (0, 0, 0 if side > 0 else math.pi)
        bpy.data.objects.remove(wheels[0])
        paint = bpy.data.materials["paint"].node_tree.nodes["Principled BSDF"]
        color = {"hatch": (0.45, 0.05, 0.04), "sedan": (0.32, 0.34, 0.36), "suv": (0.03, 0.09, 0.07), "van": (0.75, 0.75, 0.73), "pickup": (0.05, 0.11, 0.22), "truck": (0.55, 0.30, 0.04)}.get(name, (0.02, 0.05, 0.1))
        paint.inputs["Base Color"].default_value = (*color, 1)
        paint.inputs["Metallic"].default_value = 0.25
        length = v.size[0] if v else 2.3
        views = {"front": ((-1.5 * length - 1.2, 2.0 * length, 1.55), (0, 0.15, 0.75 * (1.35 if length > 2.8 else 1)), 40), "back": ((1.55 * length + 1.2, -2.0 * length, 1.75), (0, -0.2, 0.75 * (1.35 if length > 2.8 else 1)), 40)}
        take_pictures(folder, name, views)


def take_pictures(folder, name, views):
    """Check images under a plain sky."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 720, 420
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("sky")
    scene.world = world
    nodes, links = world.node_tree.nodes, world.node_tree.links
    sky = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeValToRGB"), nodes.new("ShaderNodeSeparateXYZ"), nodes.new("ShaderNodeMapRange")
    sky[3].inputs["From Min"].default_value = -1
    links.new(sky[0].outputs["Generated"], sky[2].inputs[0])
    links.new(sky[2].outputs["Z"], sky[3].inputs["Value"])
    links.new(sky[3].outputs[0], sky[1].inputs[0])
    for position, color in ((0.0, (0.05, 0.05, 0.05, 1)), (0.49, (0.09, 0.09, 0.09, 1)), (0.505, (0.95, 0.85, 0.75, 1)), (0.62, (0.42, 0.55, 0.78, 1)), (1.0, (0.12, 0.22, 0.45, 1))):
        sky[1].color_ramp.elements.new(position).color = color
    links.new(sky[1].outputs[0], nodes["Background"].inputs[0])
    bpy.ops.mesh.primitive_plane_add(size=80)
    asphalt = bpy.data.materials.new("asphalt")
    asphalt.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.07, 0.072, 1)
    asphalt.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.8
    bpy.context.object.data.materials.append(asphalt)
    bpy.ops.object.light_add(type="SUN", rotation=(math.radians(52), 0, math.radians(150)))
    bpy.context.object.data.energy = 3.2
    bpy.context.object.data.angle = 0.01
    for view, (eye, target, fov) in views.items():
        camera = bpy.data.objects.new(view, bpy.data.cameras.new(view))
        bpy.context.collection.objects.link(camera)
        camera.location = eye
        camera.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        camera.data.sensor_fit = "VERTICAL"
        camera.data.angle = math.radians(fov)
        scene.camera = camera
        scene.render.filepath = str(folder / f"{name}-{view}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    if "--preview" in sys.argv:
        at = sys.argv.index("--preview")
        preview(Path(sys.argv[at + 1]), sys.argv[at + 2:] or [v.name for v in VEHICLES])
    else:
        main()
