"""Builds the other cars one can own and writes models/<name>.car, one file for each.

    python models/cars.py [name ...]                 # build, bake the shade and write
    python models/cars.py --preview DIR [name ...]   # render check images into DIR instead

Everything here is original geometry. The measurements follow cars/<name>.ts, and tests/assets/cars.test.ts checks them.
A file holds the same parts as models/coupe.glb: a body, four wheels that spin and four hubs that only steer. The body
comes in three pieces, because from the driver's seat only the hood and the tail are seen.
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
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import coupe  # noqa: E402
from bodywork import (airfoil, aim, arc, arch_rings, bar, both, build_wheel, cover, flip, grille, hoop, lamp, mirror_pair, on, plank, projector, ring_line, scoop, sheet, shut, sink, slats, span, tire)  # noqa: E402
from coupe import ROOT, Surface, apply_modifiers, box, cut, fix_normals, join, lathe, material, new_object, patch, slab, smooth, tube  # noqa: E402
from fleet import Vehicle, build_shell, copy_of, curve, take_pictures, triangulate  # noqa: E402


class Car(Vehicle):
    """A vehicle with a little more shape: hips over the wheels, and a hood that may lie lower than the fenders."""

    def __init__(self, **over):
        self.flare = (0.0, 0.0)
        self.spread = 0.50
        self.sunk = False
        self.waist = 0.0
        self.beak = 0.0
        super().__init__(**over)

    def rails(self, y):
        rows = super().rails(y)
        if self.sunk:
            belt, top = curve(self.belt, y), curve(self.top, y)
            over = max(top - belt, 0.0)
            crown = self.crown * min(1.0, 0.35 + over)
            rows[7] = (rows[7][0], top - crown - 0.055 * min(over / 0.5, 1))
            rows[8] = (rows[8][0], top - crown * 0.34)
            rows[9] = (0.0, top)
        # Between the wheels the flanks are drawn in, most below the widest line.
        between = max(0.0, 1 - (2 * y / (self.wheelbase - 0.45)) ** 2) ** 0.6
        for k, share in ((2, 0.35), (3, 1), (4, 0.45)):
            rows[k] = (rows[k][0] - self.waist * between * share, rows[k][1])
        for wheel, amount in zip((self.wheelbase / 2, -self.wheelbase / 2), self.flare):
            away = abs(y - wheel) / self.spread
            if away < 1:
                bump = amount * math.cos(away * math.pi / 2) ** 2
                for k, share in ((1, 0.3), (2, 0.8), (3, 1), (4, 1), (5, 0.72), (6, 0.2)):
                    rows[k] = (rows[k][0] + bump * share, rows[k][1])
        return rows


def cut_arches(v, shell):
    for y, r in ((v.wheelbase / 2, v.radius[0]), (-v.wheelbase / 2, v.radius[1])):
        for side in (-1, 1):
            depth = 0.62
            inner = curve(v.wide, 0) - 0.40
            bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=r + v.gap, depth=depth, location=(side * (inner + depth / 2), y, r + v.gap * 0.45), rotation=(0, math.pi / 2, 0))
            cutter = bpy.context.object
            cutter.data.materials.append(material("floor"))
            cut(shell, cutter)


def doors(v, skin, spans, low, handle="trim", lean=0.03, at=0.13):
    """Shut lines and handles for doors from (front, back) spans."""
    def make(side):
        view, parts = "right" if side > 0 else "left", []
        for front, back in spans:
            belt = lambda y: curve(v.belt, y)
            foot = curve(v.low, front) + low
            parts.append(shut(skin, view, [(front, belt(front) - 0.02), (front + lean, foot + (belt(front) - foot) * 0.5), (front - 0.02, foot + 0.03), (front - 0.06, foot)]))
            parts.append(shut(skin, view, [(back, belt(back) - 0.02), (back - lean * 0.6, foot + (belt(back) - foot) * 0.5), (back + 0.05, foot + 0.05), (back + 0.10, foot)]))
            parts.append(shut(skin, view, [(front - 0.06, foot), (back + 0.10, foot)]))
            z = belt(back + 0.16) - at
            spot = on(skin, view, back + 0.16, z)
            parts.append(box("handle", handle, (0.018, 0.17, 0.022), (spot.x + side * 0.004, back + 0.16, z), 0.006))
        return parts
    return both(make)


def plates(skin, front, back, lift=0.012):
    out = []
    for view, z in (("front", front), ("back", back)):
        if z:
            out.append(cover(skin, "plate", view, -0.26, 0.26, z - 0.056, z + 0.056, lift, 0, 6, 2, "plate"))
    return out


def wipers(v, skin, mat="trim"):
    """Two wipers that rest where the windshield starts."""
    parts = []
    base = v.screen[1]
    for x0, x1 in ((-0.56, 0.02), (-0.02, 0.52)):
        row = [on(skin, "top", x0 + (x1 - x0) * i / 10, base - 0.06 - 0.10 * (i / 10) * (1 - i / 10) * 1.6 - 0.07 * abs((x0 + (x1 - x0) * i / 10) / 0.6) ** 2, 0.012) for i in range(11)]
        parts.append(bar("wiper", mat, [p for p in row if p], 0.006, 6))
    return parts


def hood_lines(v, skin, half, nose, narrow=0.86):
    base = v.screen[1] + 0.05
    return both(lambda s: shut(skin, "top", [(s * half, base), (s * half * (1 + narrow) / 2, (base + nose) / 2), (s * half * narrow, nose)]))


def apron(v, skin):
    """A dark wall below the back edge of the hood. Without it the driver would look through the slot above the dash and see the road."""
    edge = [on(skin, "top", x, v.screen[1] - 0.004) for x in np.linspace(-0.84, 0.84, 27)]
    edge = [p for p in edge if p]
    return patch("apron", "floor", [[p + Vector((0, 0, -0.002)) for p in edge], [p + Vector((0, -0.006, -0.16)) for p in edge]], (0, -1, 0))


# --------------------------------------------------------------------- finch


def dress_finch(v, shell, skin):
    p = []
    mouth = lambda u: 0.465 - 0.06 * abs(u / 0.60) ** 3
    p += grille(shell, skin, "front", -0.60, 0.60, lambda u: 0.215 + 0.02 * (u / 0.6) ** 2, mouth, 0.09)
    p.append(box("crashbar", "trim", (1.16, 0.03, 0.05), (0, 2.045, 0.335), 0.01))
    # A black band joins the lamps, and the lamps are two round eyes each.
    p += grille(shell, skin, "front", -0.455, 0.455, lambda u: 0.605 + 0.015 * (u / 0.45) ** 2, lambda u: 0.700 + 0.012 * (u / 0.45) ** 2, 0.045, bars=2)
    p += both(lambda s: lamp(shell, skin, "front", s, 0.47, 0.805, lambda u: 0.590 + 0.16 * (u - 0.47) ** 2, lambda u: 0.722 + 0.06 * (u - 0.47),
                             [(0.545, 0.658, 0.058), (0.675, 0.668, 0.050)], (0.0, 0.10), 0.07))
    p += both(lambda s: grille(shell, skin, "front", *span(s, 0.665, 0.795), 0.25, 0.43, 0.05, bars=4))
    p += both(lambda s: [cover(skin, "indicator", "front", *span(s, 0.69, 0.80), 0.475, 0.490, 0.003, 0, 6, 1)])
    # Tail: lamps around the corner, a black panel between them, two pipes in the middle.
    p += both(lambda s: lamp(shell, skin, "back", s, 0.475, 0.845, lambda u: 0.795, lambda u: 0.905 + 0.02 * (u - 0.47), (), (0.68, 0.98), 0.035, lit="taillight"))
    p += both(lambda s: [cover(skin, "taillight", "back", *span(s, 0.50, 0.66), 0.80, 0.832, 0, 0.014, 8, 1), cover(skin, "indicator", "back", *span(s, 0.68, 0.80), 0.80, 0.832, 0, 0.014, 6, 1)])
    sink(shell, skin, "back", -0.46, 0.46, 0.79, 0.905, 0.016, "trim")
    sink(shell, skin, "back", -0.30, 0.30, 0.555, 0.695, 0.018, "trim")
    sink(shell, skin, "back", -0.62, 0.62, 0.20, lambda u: 0.405 - 0.05 * abs(u / 0.62) ** 3, 0.07, "floor")
    p.append(slab("ramp", "trim", [[Vector((x, y, z)) for x in np.linspace(-0.60, 0.60, 7)] for y, z in ((-1.52, 0.165), (-1.72, 0.205), (-1.90, 0.275))], 0.010))
    for x in (-0.44, -0.27, 0.27, 0.44):
        p.append(plank("fin", "trim", [(-1.56, 0.155), (-1.89, 0.195), (-1.905, 0.275), (-1.72, 0.205), (-1.56, 0.172)], x, 0.010))
    for x in (-0.066, 0.066):
        p.append(tube("pipe", "exhaust", 0.050, 0.006, 0.18, (x, -1.915, 0.345)))
    # A spoiler carries the roof on over the glass.
    roof = [on(skin, "top", -0.60 + 1.20 * i / 20, -1.30) + Vector((0, 0, 0.010)) for i in range(21)]
    p.append(airfoil("spoiler", "paint", roof, lambda s: 0.40 - 0.10 * abs(2 * s - 1) ** 3, 0.026, 7))
    p.append(cover(skin, "taillight", "back", -0.16, 0.16, 1.322, 1.334, 0.012, 0, 6, 1))
    # Blades along the sill and under the nose.
    lip = [[Vector((x := -0.78 + 1.56 * c / 36, 2.155 - 0.40 * abs(x / 0.78) ** 3.2 + 0.05 * t, 0.150)) for c in range(37)] for t in (0, 1)]
    p.append(slab("lip", "trim", [[a + Vector((0, -0.14, 0)) for a in lip[0]], lip[1]], 0.014))
    p += both(lambda s: slab("sill", "trim", [[Vector((s * (0.80 + 0.11 * t), -0.92 + 1.84 * c / 16, 0.150)) for c in range(17)] for t in (0, 1)], 0.014))
    p += doors(v, skin, [(0.72, -0.30)], 0.07)
    p += mirror_pair(skin, 0.66, 0.945)
    p += hood_lines(v, skin, 0.70, 1.99, 0.80) + [shut(skin, "top", [(-0.56, 1.99), (0.56, 1.99)])]
    p += [ring_line(skin, "right", -1.26, 0.890, 0.070)] + wipers(v, skin) + plates(skin, 0.535, 0.625)
    p += both(lambda s: shut(skin, "back", [(s * 0.465, 0.91), (s * 0.465, 0.73), (s * 0.40, 0.53), (0, 0.52)]))
    p.append(bar("antenna", "trim", [(0, -1.22, 1.44), (0, -1.36, 1.56)], 0.004, 6))
    return p


# ---------------------------------------------------------------------- kite


def dress_kite(v, shell, skin):
    p = []
    p += grille(shell, skin, "front", -0.40, 0.40, 0.640, 0.742, 0.05, bars=3)
    p += grille(shell, skin, "front", -0.58, 0.58, 0.235, lambda u: 0.515 - 0.05 * abs(u / 0.58) ** 4, 0.13)
    # The air cooler that the turbo needs, right behind the net.
    p.append(box("cooler", "brake", (1.02, 0.05, 0.20), (0, 2.16, 0.37), 0.004))
    for i in range(7):
        p.append(box("fin", "trim", (1.02, 0.012, 0.004), (0, 2.187, 0.285 + 0.028 * i), 0))
    # Two square lamps on each side, each with a frame of light.
    for u0, u1 in ((0.425, 0.600), (0.615, 0.800)):
        p += both(lambda s: lamp(shell, skin, "front", s, u0, u1, 0.632, lambda u: 0.752 + 0.03 * (u - 0.42), [((u0 + u1) / 2, 0.693, 0.046)], (0.0, 0.11), 0.065))
        p += both(lambda s: cover(skin, "strip", "front", *span(s, u0 + 0.008, u1 - 0.008), 0.738, 0.748, 0, 0.012, 8, 1))
    p += both(lambda s: lamp(shell, skin, "front", s, 0.655, 0.800, 0.300, 0.440, [(0.722, 0.370, 0.056)], None, 0.06, "floor"))
    # Scoops: one that feeds the cooler, one in the roof for the crew.
    p += scoop(skin, "paint", -0.31, 0.31, 1.16, 1.66, 0.085)
    p += scoop(skin, "trim", -0.15, 0.15, -0.42, -0.02, 0.055)
    for s in (-1, 1):
        sink(shell, skin, "top", *span(s, 0.38, 0.60), 1.42, 1.76, 0.03, "floor", 10)
        p += slats(skin, "trim", "top", *span(s, 0.385, 0.595), 1.75, 1.43, 6, 0.22, -0.006)
    p += both(lambda s: [sink(shell, skin, "right" if s > 0 else "left", 0.80, 0.96, 0.50, 0.70, 0.025, "floor", 8)] and [cover(skin, "mesh", "right" if s > 0 else "left", 0.80, 0.96, 0.50, 0.70, 0, 0.010, 6, 6)])
    # Tail.
    p += both(lambda s: lamp(shell, skin, "back", s, 0.515, 0.835, 0.815, 0.945, [], (0.62, 0.94), 0.035, lit="taillight"))
    p += both(lambda s: [cover(skin, "taillight", "back", *span(s, 0.53, 0.68), 0.826, 0.880, 0, 0.014, 6, 1), cover(skin, "indicator", "back", *span(s, 0.70, 0.79), 0.826, 0.880, 0, 0.014, 5, 1)])
    sink(shell, skin, "back", -0.30, 0.30, 0.655, 0.795, 0.02, "trim")
    sink(shell, skin, "back", -0.66, 0.66, 0.20, 0.395, 0.07, "floor")
    p.append(slab("ramp", "trim", [[Vector((x, y, z)) for x in np.linspace(-0.64, 0.64, 7)] for y, z in ((-1.84, 0.185), (-2.08, 0.220), (-2.28, 0.300))], 0.010))
    for x in (-0.50, -0.25, 0, 0.25):
        p.append(plank("fin", "trim", [(-1.88, 0.175), (-2.27, 0.215), (-2.285, 0.300), (-2.08, 0.220), (-1.88, 0.192)], x, 0.010))
    p.append(tube("pipe", "exhaust", 0.058, 0.007, 0.22, (0.50, -2.325, 0.362)))
    # The wing: two planes between upright plates, on two feet.
    deck = lambda x, y: on(skin, "top", x, y).z
    main = [Vector((x, -1.98 - 0.02 * (x / 0.84) ** 2, 1.420)) for x in np.linspace(-0.84, 0.84, 23)]
    p.append(airfoil("wing", "paint", main, 0.31, 0.030, 9, 0.16))
    p.append(airfoil("wing2", "trim", [Vector((x, -1.90, 1.235)) for x in np.linspace(-0.66, 0.66, 9)], 0.20, 0.020, 6))
    p += both(lambda s: plank("plate_end", "paint", [(-1.94, 1.440), (-2.31, 1.505), (-2.33, 1.330), (-2.27, 1.255), (-2.02, 1.255), (-1.95, 1.330)], s * 0.845, 0.016))
    p += both(lambda s: plank("foot", "trim", [(-1.90, deck(0.60, -1.90) - 0.02), (-1.97, 1.40), (-2.20, 1.43), (-2.13, deck(0.60, -2.10) - 0.02)], s * 0.60, 0.022))
    # Flaps that keep the stones off the doors, and a hook to be pulled out by.
    for y, back in ((v.wheelbase / 2, 0.415), (-v.wheelbase / 2, 0.415)):
        p += both(lambda s: box("flap", "accent", (0.26, 0.007, 0.30), (s * 0.815, y - back, 0.235), 0.002, (math.radians(4), 0, 0)))
    p.append(lathe_ring("hook", "accent", (0.47, 2.315, 0.285), 0.030, 0.007))
    p += arch_rings(skin, "paint", v.wheelbase / 2, v.radius[0], v.radius[0] + 0.040, 0.026, (2, 178), 0.075) + arch_rings(skin, "paint", -v.wheelbase / 2, v.radius[1], v.radius[1] + 0.040, 0.026, (2, 178), 0.075)
    lip = lambda x: 2.315 - 0.38 * abs(x / 0.82) ** 3.2
    p.append(slab("lip", "trim", [[Vector((x, lip(x) - 0.16, 0.168)) for x in np.linspace(-0.82, 0.82, 37)], [Vector((x, lip(x) + 0.045, 0.160)) for x in np.linspace(-0.82, 0.82, 37)]], 0.014))
    p += both(lambda s: slab("sill", "trim", [[Vector((s * (0.80 + 0.13 * t), -0.94 + 1.88 * c / 16, 0.165)) for c in range(17)] for t in (0, 1)], 0.016))
    p += doors(v, skin, [(0.74, -0.285), (-0.285, -1.02)], 0.07)
    p += mirror_pair(skin, 0.68, 0.955)
    p += hood_lines(v, skin, 0.72, 2.12, 0.88) + [shut(skin, "top", [(-0.63, 2.12), (0.63, 2.12)])]
    p += both(lambda s: shut(skin, "top", [(s * 0.66, -1.60), (s * 0.66, -2.10)]))
    p += [ring_line(skin, "right", -1.50, 0.845, 0.072)] + wipers(v, skin) + plates(skin, 0.575, 0.725)
    p.append(bar("antenna", "trim", [(0.20, -0.80, 1.43), (0.20, -1.00, 1.72)], 0.003, 6))
    return p


def lathe_ring(name, mat, center, r, thick, axis="x"):
    """A ring of round wire."""
    profile = [(math.cos(a) * thick, r + math.sin(a) * thick) for a in (2 * math.pi * i / 10 for i in range(10))]
    obj = lathe(name, profile, [mat], 0, 28)
    return aim(obj, center, {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[axis])


# -------------------------------------------------------------------- condor


def dress_condor(v, shell, skin):
    p = []
    # A mouth as wide as the car, with the lamps deep inside it.
    low, high = lambda u: 0.575 + 0.01 * (u / 0.8) ** 2, lambda u: 0.765 - 0.012 * (u / 0.8) ** 2
    sink(shell, skin, "front", -0.80, 0.80, low, high, 0.13, "floor", 30)
    p.append(cover(skin, "mesh", "front", -0.36, 0.36, low, high, 0, 0.055, 24, 6))
    for z in (0.625, 0.670, 0.715):
        p.append(cover(skin, "chrome", "front", -0.36, 0.36, z - 0.0035, z + 0.0035, 0, 0.045, 24, 1))
    for u in (0.475, 0.665):
        p += both(lambda s: projector(on(skin, "front", s * u, 0.670) + Vector((0, -0.075, 0)), (0, 1, 0), 0.083))
    p += hoop(skin, "chrome", "front", -0.80, 0.80, low, high, 0.014, 0.004, 30)
    p += bumper(skin, "front", 0.90, 0.425, 0.535, 0.055) + bumper(skin, "back", 0.87, 0.50, 0.605, 0.050)
    p += grille(shell, skin, "front", -0.52, 0.52, 0.295, 0.375, 0.05, bars=2)
    p += both(lambda s: [cover(skin, "indicator", "front", *span(s, 0.62, 0.74), 0.315, 0.355, 0.004, 0, 6, 1)])
    # The hood breathes at its back, and is held down by pins.
    p += scoop(skin, "paint", -0.36, 0.36, 0.74, 1.95, 0.085, open_front=False)
    for s in (-1, 1):
        spot = on(skin, "top", s * 0.58, 2.18)
        p.append(aim(lathe("pin", [(0, 0.0005), (0.006, 0.0005), (0.006, 0.014), (0.002, 0.022), (0, 0.022)], ["chrome"], 0, 20), spot, (0, 0, 1)))
    p.append(shut(skin, "top", [(-0.74, 2.27), (0.74, 2.27)]))
    p += both(lambda s: shut(skin, "top", [(s * 0.78, 0.66), (s * 0.77, 1.5), (s * 0.74, 2.27)]))
    # Scoops ahead of the back wheels.
    def gill(s):
        view = "right" if s > 0 else "left"
        sink(shell, skin, view, -0.93, -0.74, lambda y: 0.60 + 0.10 * (-0.74 - y), lambda y: 0.79 - 0.05 * (-0.74 - y), 0.05, "floor", 10)
        return [cover(skin, "trim", view, -0.925, -0.745, z - 0.012, z + 0.012, 0, 0.02, 6, 1) for z in (0.645, 0.695, 0.745)]
    p += both(gill)
    # Tail: two lines of light from side to side, and the fuel cap in the middle of them.
    sink(shell, skin, "back", -0.80, 0.80, 0.685, 0.845, 0.035, "floor", 30)
    for a, b in ((0.700, 0.752), (0.778, 0.830)):
        p += both(lambda s: cover(skin, "taillight", "back", *span(s, 0.20, 0.785), a, b, 0, 0.016, 20, 1))
    p += both(lambda s: [cover(skin, "indicator", "back", *span(s, 0.20, 0.785), 0.757, 0.773, 0, 0.022, 20, 1)])
    p += hoop(skin, "chrome", "back", -0.80, 0.80, 0.685, 0.845, 0.010, 0.003, 30)
    cap = on(skin, "back", 0, 0.765)
    p.append(aim(lathe("cap", [(0, 0.0005), (0.018, 0.0005), (0.020, 0.040), (0.014, 0.062), (0.004, 0.072), (-0.02, 0.072), (-0.02, 0.0005)], ["chrome"], 0, 40), cap + Vector((0, 0.008, 0)), (0, -1, 0)))
    edge = [on(skin, "top", x, -2.10) + Vector((0, 0, 0.004)) for x in np.linspace(-0.80, 0.80, 21)]
    p.append(airfoil("ducktail", "paint", edge, lambda s: 0.25 - 0.05 * abs(2 * s - 1) ** 4, 0.028, 13))
    for x in (-0.60, -0.50, 0.50, 0.60):
        p.append(tube("pipe", "exhaust", 0.040, 0.005, 0.24, (x, -2.43, 0.315)))
    p += doors(v, skin, [(0.60, -0.66)], 0.08, "chrome", 0.01)
    p += mirror_pair(skin, 0.46, 0.925, 0.09, (0.165, 0.075, 0.105), "chrome", "chrome")
    p += both(lambda s: cover(skin, "chrome", "right" if s > 0 else "left", -0.96, 0.96, 0.262, 0.280, 0.004, 0, 20, 1))
    p += wipers(v, skin, "chrome") + plates(skin, None, 0.400)
    p += both(lambda s: shut(skin, "top", [(s * 0.70, -1.95), (s * 0.72, -2.26)])) + [shut(skin, "top", [(-0.70, -1.95), (0.70, -1.95)])]
    return p


def bumper(skin, view, half, z0, z1, out, mat="chrome"):
    """A bent blade of metal that stands off the body."""
    way = Vector((0, -1, 0)) if view == "front" else Vector((0, 1, 0))
    middle = (z0 + z1) / 2
    path = [on(skin, view, x, middle) for x in np.linspace(-half * 0.86, half * 0.86, 29)]
    # Around the corners and a hand's width along the flanks.
    for end, side in ((0, -1), (-1, 1)):
        corner = path[end]
        flank = [on(skin, "right" if side > 0 else "left", corner.y + way.y * d, middle) for d in (0.10, 0.20, 0.30)]
        flank = [q for q in flank if q]
        path = flank[::-1] + path if end == 0 else path + flank
    path = arc([path[0], *path[1:-1], path[-1]], 2)
    rows = []
    for t, d in ((0, 0.30), (0.14, 0.9), (0.5, 1), (0.86, 0.9), (1, 0.30)):
        row = []
        for i, q in enumerate(path):
            ahead = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
            away = Vector((ahead.y, -ahead.x, 0)).normalized()
            if away.dot(Vector((q.x * 0.3, -way.y, 0))) < 0:
                away = -away
            row.append(Vector((q.x, q.y, z0 + (z1 - z0) * t)) + away * out * d)
        rows.append(row)
    plate = slab("bumper", mat, rows, 0.014)
    return [plate] + [box("bracket", "trim", (0.05, out + 0.03, 0.05), on(skin, view, s * half * 0.55, (z0 + z1) / 2) - way * (out / 2 - 0.02), 0.004) for s in (-1, 1)]


# ------------------------------------------------------------------- gheppio


def dress_gheppio(v, shell, skin):
    p = []
    # Two deep mouths with a blade between them, and a splitter.
    p += both(lambda s: grille(shell, skin, "front", *span(s, 0.235, 0.735), flip(s, lambda u: 0.165 + 0.03 * (u - 0.235)), flip(s, lambda u: 0.315 + 0.07 * (u - 0.235)), 0.10, columns=18))
    p += both(lambda s: cover(skin, "carbon", "front", *span(s, 0.235, 0.735), flip(s, lambda u: 0.225 + 0.05 * (u - 0.235)), flip(s, lambda u: 0.243 + 0.05 * (u - 0.235)), 0.006, 0, 16, 1))
    p += grille(shell, skin, "front", -0.20, 0.20, 0.185, 0.235, 0.05)
    lip = lambda x: 2.335 - 0.52 * abs(x / 0.90) ** 2.9
    p.append(slab("splitter", "carbon", [[Vector((x, lip(x) - 0.22, 0.112)) for x in np.linspace(-0.90, 0.90, 41)], [Vector((x, lip(x) + 0.055, 0.108)) for x in np.linspace(-0.90, 0.90, 41)]], 0.012))
    # Lamps: three slits that climb the fender, one behind the other.
    for k in range(3):
        u0, lift = 0.475 + 0.078 * k, 0.030 * k
        p += both(lambda s: lamp(shell, skin, "front", s, u0, u0 + 0.19, lambda u: 0.452 + lift + 0.42 * (u - u0), lambda u: 0.482 + lift + 0.47 * (u - u0), [(u0 + 0.060, 0.492 + lift, 0.016), (u0 + 0.105, 0.512 + lift, 0.016)], (0.0, 0.22), 0.045, columns=12))
    # Air that came in through the nose leaves through the hood.
    for s in (-1, 1):
        sink(shell, skin, "top", *span(s, 0.13, 0.50), 1.44, 1.70, 0.06, "floor", 12)
        p += slats(skin, "carbon", "top", *span(s, 0.135, 0.495), 1.68, 1.45, 4, 0.4, -0.016)
    # Flanks: a duct behind each door for the engine.
    def duct(s):
        view = "right" if s > 0 else "left"
        sink(shell, skin, view, -0.98, -0.62, lambda y: 0.36 + 0.42 * max(-0.70 - y, 0) ** 1.3, lambda y: 0.735 + 0.05 * (-0.62 - y), 0.11, "floor", 16)
        blade = [[on(skin, view, -0.60 - 0.02 * t, z) + Vector((s * (0.012 + 0.018 * t), 0, 0)) for z in np.linspace(0.34, 0.75, 9)] for t in (0, 1, 2)]
        return [slab("blade", "carbon", blade, 0.010), cover(skin, "mesh", view, -0.975, -0.64, lambda y: 0.37 + 0.42 * max(-0.70 - y, 0) ** 1.3, 0.73, 0, 0.07, 10, 8)]
    p += both(duct)
    # The engine breathes through louvers behind the roof, and through a snorkel on it.
    sink(shell, skin, "top", -0.40, 0.40, -1.80, -0.86, 0.07, "floor", 16)
    p += slats(skin, "carbon", "top", -0.40, 0.40, -0.88, -1.80, 7, 0.38, 0.004, 0.72)
    p.append(box("intake", "accent", (0.30, 0.62, 0.05), (0, -1.32, 0.90), 0.02))
    p += scoop(skin, "carbon", -0.16, 0.16, -0.86, -0.30, 0.085)
    # Tail: a net from side to side with round lamps in it, three pipes, and a diffuser as tall as the wheels' middle.
    sink(shell, skin, "back", -0.84, 0.84, 0.600, 0.800, 0.07, "floor", 30)
    p.append(cover(skin, "mesh", "back", -0.84, 0.84, 0.600, 0.800, 0, 0.028, 30, 6))
    for u in (0.565, 0.735):
        p += both(lambda s: tail_ring(on(skin, "back", s * u, 0.700) + Vector((0, 0.012, 0)), 0.066))
    p += both(lambda s: cover(skin, "indicator", "back", *span(s, 0.50, 0.80), 0.606, 0.616, 0, 0.012, 8, 1))
    for x, z in ((-0.115, 0.500), (0, 0.520), (0.115, 0.500)):
        p.append(tube("pipe", "exhaust", 0.050, 0.006, 0.20, (x, -2.315, z)))
    sink(shell, skin, "back", -0.78, 0.78, 0.13, lambda u: 0.395 - 0.07 * abs(u / 0.78) ** 3, 0.16, "floor", 26)
    p.append(slab("ramp", "carbon", [[Vector((x, y, z)) for x in np.linspace(-0.76, 0.76, 9)] for y, z in ((-1.62, 0.118), (-1.95, 0.165), (-2.20, 0.245), (-2.35, 0.318))], 0.010))
    for x in (-0.66, -0.44, -0.22, 0.22, 0.44, 0.66):
        p.append(plank("fin", "carbon", [(-1.70, 0.112), (-2.34, 0.185), (-2.35, 0.318), (-2.20, 0.245), (-1.95, 0.165), (-1.70, 0.128)], x, 0.010))
    # The wing hangs from two necks that hold it from above.
    main = [Vector((x, -2.02, 1.205 - 0.02 * (x / 0.90) ** 2)) for x in np.linspace(-0.90, 0.90, 25)]
    p.append(airfoil("wing", "carbon", main, lambda s: 0.36 - 0.05 * abs(2 * s - 1) ** 3, 0.032, 10, 0.18))
    p += both(lambda s: plank("end", "carbon", [(-1.98, 1.225), (-2.42, 1.320), (-2.43, 1.165), (-2.05, 1.115)], s * 0.905, 0.012))
    foot = on(skin, "top", 0.46, -1.78).z - 0.02
    p += both(lambda s: plank("neck", "carbon", [(-1.72, foot), (-1.84, 1.22), (-1.98, 1.285), (-2.15, 1.290), (-2.16, 1.255), (-2.02, 1.250), (-1.92, 1.19), (-1.83, foot)], s * 0.46, 0.014))
    p += both(lambda s: slab("sill", "carbon", [[Vector((s * (0.82 + 0.15 * t), -0.90 + 1.80 * c / 16, 0.118 + 0.02 * t)) for c in range(17)] for t in (0, 1)], 0.012))
    # Small wings on the corners of the nose.
    p += both(lambda s: slab("canard", "carbon", [[Vector((s * (0.79 + 0.10 * t), y, 0.335 + 0.05 * (1.98 - y) / 0.3)) + Vector((0, 0, 0.02 * t)) for y in (1.70, 1.80, 1.90, 1.98)] for t in (0, 1)], 0.007))
    def door(s):
        view = "right" if s > 0 else "left"
        belt = lambda y: curve(v.belt, y)
        return [shut(skin, view, [(0.84, belt(0.84) - 0.01), (0.90, 0.50), (0.80, 0.21)]), shut(skin, view, [(0.80, 0.21), (-0.40, 0.21)]), shut(skin, view, [(-0.40, 0.21), (-0.53, 0.45), (-0.50, belt(-0.50) - 0.02)])]
    p += both(door)
    p += mirror_pair(skin, 0.72, 0.80, 0.14, (0.18, 0.085, 0.085), "carbon", "carbon", 0.055)
    p += both(lambda s: shut(skin, "top", [(s * 0.64, 1.12), (s * 0.55, 1.5), (s * 0.44, 2.02)])) + [shut(skin, "top", [(-0.44, 2.02), (0.44, 2.02)])]
    p += wipers(v, skin) + plates(skin, None, 0.700, 0.004)
    return p


def tail_ring(center, r):
    """A round tail lamp: a ring of light around a dark middle."""
    light = lathe("ring", [(0.000, r * 0.66), (0.010, r * 0.70), (0.012, r * 0.82), (0.010, r * 0.94), (0.000, r * 0.96), (-0.010, r * 0.82)], ["taillight"], 0, 40)
    dark = lathe("middle", [(-0.008, 0.0005), (0.004, 0.0005), (0.006, r * 0.3), (0.000, r * 0.64), (-0.008, r * 0.64)], ["trim"], 0, 32)
    rim = lathe("rim", [(-0.02, r * 0.97), (0.012, r * 0.97), (0.014, r * 1.03), (0.010, r * 1.08), (-0.02, r * 1.08)], ["trim"], 0, 40)
    return [aim(o, center, (0, -1, 0)) for o in (light, dark, rim)]


# -------------------------------------------------------------------- osprey


def dress_osprey(v, shell, skin):
    p = []
    # A black face with round lamps, and steel below it.
    sink(shell, skin, "front", -0.86, 0.86, 0.915, 1.125, 0.045, "trim", 28)
    for z in (0.955, 1.020, 1.085):
        p.append(slab("bar", "trim", [[q + Vector((0, d, 0)) for q in sheet(skin, "front", -0.52, 0.52, z, z, 20, 1, 0, 0.0)[0]] for d in (-0.035, 0.004)], 0.030))
    p += both(lambda s: projector(on(skin, "front", s * 0.69, 1.020) + Vector((0, -0.030, 0)), (0, 1, 0), 0.094, "trim"))
    p += both(lambda s: lathe_strip(on(skin, "front", s * 0.69, 1.020) + Vector((0, -0.012, 0)), 0.088))
    p += both(lambda s: cover(skin, "indicator", "front", *span(s, 0.60, 0.78), 0.872, 0.898, 0.006, 0, 8, 1))
    nose = on(skin, "front", 0, 0.75).y
    p.append(box("bumper", "trim", (1.72, 0.20, 0.17), (0, nose + 0.085, 0.745), 0.035))
    p += both(lambda s: box("corner", "trim", (0.26, 0.30, 0.15), (s * 0.90, nose - 0.045, 0.755), 0.04, (0, 0, s * math.radians(-32))))
    p.append(slab("skid", "chrome", [[Vector((x, nose + 0.17 - 0.05 * abs(x / 0.5) ** 2, 0.66)) for x in np.linspace(-0.50, 0.50, 9)], [Vector((x, nose + 0.02, 0.50)) for x in np.linspace(-0.47, 0.47, 9)], [Vector((x, nose - 0.25, 0.43)) for x in np.linspace(-0.44, 0.44, 9)]], 0.010))
    p.append(aim(lathe("winch", [(-0.20, 0.0005), (-0.20, 0.052), (-0.17, 0.052), (-0.165, 0.034), (0.165, 0.034), (0.17, 0.052), (0.20, 0.052), (0.20, 0.0005)], ["brake"], 0, 28), (0, nose + 0.11, 0.862), (1, 0, 0)))
    p += both(lambda s: lathe_ring("shackle", "accent", (s * 0.52, nose + 0.205, 0.700), 0.034, 0.011))
    p += both(lambda s: projector((s * 0.34, nose + 0.192, 0.750), (0, 1, 0), 0.050, "trim"))
    p.append(bar("bull", "trim", arc([(-0.40, nose + 0.13, 0.80), (-0.40, nose + 0.15, 1.02), (0.40, nose + 0.15, 1.02), (0.40, nose + 0.13, 0.80)], 8), 0.024))
    # Hood with two vents and a low scoop.
    p += scoop(skin, "trim", -0.30, 0.30, 1.56, 1.98, 0.050)
    for s in (-1, 1):
        sink(shell, skin, "top", *span(s, 0.42, 0.66), 1.62, 1.92, 0.03, "floor", 10)
        p += slats(skin, "trim", "top", *span(s, 0.425, 0.655), 1.91, 1.63, 5, 0.25, -0.004)
    # Light on the roof, and a pipe that keeps the engine breathing in deep water.
    top = on(skin, "top", 0, 0.30)
    p.append(box("lightbar", "trim", (1.16, 0.070, 0.085), (0, 0.46, top.z + 0.052), 0.014))
    p += both(lambda s: box("foot", "trim", (0.03, 0.08, 0.06), (s * 0.57, 0.44, top.z + 0.005), 0.005))
    for i in range(7):
        p += projector(((i - 3) * 0.158, 0.488, top.z + 0.052), (0, 1, 0), 0.036, "chrome")
    pillar = [on(skin, "left", 1.50, 1.20), on(skin, "left", 1.24, 1.34), on(skin, "left", 0.86, 1.66), on(skin, "left", 0.58, 1.84)]
    tube_ = [q + Vector((-0.035, 0, 0)) for q in pillar if q]
    p.append(bar("snorkel", "trim", arc([tube_[0] + Vector((0.05, 0, 0)), *tube_, tube_[-1] + Vector((0.0, -0.06, 0.20))], 5), 0.036))
    p.append(box("snorkelhead", "trim", (0.09, 0.15, 0.11), tuple(tube_[-1] + Vector((0, -0.045, 0.235))), 0.025))
    # Bed: a tray with a hoop over it, and the spare wheel strapped down in the middle.
    tray = new_object("cutter", *cube(0, -1.68, 1.25, 1.54, 1.38, 0.86), ["floor"])
    cut(shell, fix_normals(tray))
    p += both(lambda s: box("rail", "trim", (0.11, 1.50, 0.035), (s * 0.835, -1.68, 1.368), 0.012))
    p.append(box("gaterail", "trim", (1.60, 0.07, 0.035), (0, -2.45, 1.368), 0.012))
    hoop_ = lambda y, z: arc([(-0.74, y, 1.37), (-0.70, y + 0.02, z), (0.70, y + 0.02, z), (0.74, y, 1.37)], 8)
    p.append(bar("hoop", "trim", hoop_(-1.06, 1.94), 0.030))
    p += both(lambda s: bar("brace", "trim", [(s * 0.69, -1.05, 1.86), (s * 0.78, -2.10, 1.38)], 0.024))
    p.append(bar("cross", "trim", [(-0.70, -1.05, 1.64), (0.70, -1.05, 1.64)], 0.020))
    p += both(lambda s: projector((s * 0.30, -1.10, 1.975), (0, -1, 0), 0.040, "trim"))
    spare = tire(v.radius[1], v.tire[1], 0.222, True) + [lathe("dish", [(0.05, 0.0005), (0.05, 0.10), (0.10, 0.20), (0.12, 0.222), (-0.12, 0.222), (-0.12, 0.0005)], ["rim"], 0, 40)]
    for o in spare:
        o.data.transform(Matrix.Translation((0, -1.66, 1.16)) @ Matrix.Rotation(math.radians(-72), 4, "Y"))
        p.append(o)
    # Flares, sliders, flaps and the running gear one can see under a tall truck.
    for y, r in ((v.wheelbase / 2, v.radius[0]), (-v.wheelbase / 2, v.radius[1])):
        p += arch_rings(skin, "trim", y, r + 0.03, r + 0.072, 0.078, (-4, 184), 0.115)
        p += both(lambda s: box("flap", "floor", (0.34, 0.010, 0.34), (s * 0.87, y - r - 0.11, 0.42), 0.002, (math.radians(3), 0, 0)))
    p += both(lambda s: bar("slider", "trim", arc([(s * 0.80, 0.98, 0.52), (s * 1.00, 0.90, 0.43), (s * 1.00, -0.90, 0.43), (s * 0.80, -0.98, 0.52)], 6), 0.032))
    for y in (v.wheelbase / 2, -v.wheelbase / 2):
        p.append(bar("axle", "trim", [(-0.80, y, v.radius[0]), (0.80, y, v.radius[0])], 0.045))
        p.append(aim(lathe("diff", [(-0.13, 0.0005), (-0.12, 0.07), (-0.06, 0.135), (0.06, 0.135), (0.12, 0.07), (0.13, 0.0005)], ["trim"], 0, 24), (0.16 if y > 0 else 0, y, v.radius[0]), (0, 1, 0)))
        p += both(lambda s: bar("damper", "accent", [(s * 0.62, y - 0.10, v.radius[0] - 0.02), (s * 0.56, y - 0.03, v.radius[0] + 0.46)], 0.032))
    p.append(bar("shaft", "trim", [(0.02, v.wheelbase / 2, 0.47), (0, 0, 0.60), (0, -v.wheelbase / 2, 0.47)], 0.040))
    p += both(lambda s: box("frame", "floor", (0.09, 4.5, 0.15), (s * 0.44, -0.05, 0.56), 0.01))
    # Tail.
    p += both(lambda s: lamp(shell, skin, "back", s, 0.735, 0.862, 0.96, 1.25, (), None, 0.03))
    p += both(lambda s: [cover(skin, "taillight", "back", *span(s, 0.745, 0.852), 1.07, 1.24, 0, 0.012, 4, 3), cover(skin, "indicator", "back", *span(s, 0.745, 0.852), 1.02, 1.06, 0, 0.012, 4, 1), cover(skin, "chrome", "back", *span(s, 0.745, 0.852), 0.97, 1.01, 0, 0.012, 4, 1)])
    tail = on(skin, "back", 0, 0.80).y
    p.append(box("bumper", "trim", (1.84, 0.17, 0.15), (0, tail - 0.06, 0.700), 0.03))
    p += both(lambda s: lathe_ring("shackle", "accent", (s * 0.50, tail - 0.165, 0.680), 0.034, 0.011))
    p += both(lambda s: shut(skin, "back", [(s * 0.715, 1.30), (s * 0.715, 0.84)], 0.007)) + [shut(skin, "back", [(-0.715, 0.84), (0.715, 0.84)], 0.007), box("gatehandle", "floor", (0.24, 0.02, 0.06), (0, tail - 0.010, 1.235), 0.01)]
    p.append(tube("pipe", "exhaust", 0.045, 0.005, 0.5, (0.62, -2.62, 0.56)))
    p += doors(v, skin, [(1.10, 0.10), (0.10, -0.74)], 0.10, "trim", 0.01, 0.16)
    p += mirror_pair(skin, 1.06, 1.36, 0.13, (0.20, 0.10, 0.20), "trim", "trim", 0.06)
    p += wipers(v, skin) + plates(skin, None, 0.95)
    p += both(lambda s: shut(skin, "top", [(s * 0.80, 1.44), (s * 0.80, 2.0), (s * 0.74, 2.36)], 0.006))
    return p


def cube(x, y, z, wide, long, tall):
    verts = [(x + a * wide / 2, y + b * long / 2, z + c * tall / 2) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)]
    return verts, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]


def lathe_strip(center, r):
    """A ring of daylight around a lamp."""
    return aim(lathe("halo", [(0.000, r * 0.90), (0.006, r * 0.90), (0.006, r), (0.000, r)], ["strip"], 0, 40), center, (0, 1, 0))


# -------------------------------------------------------------- measurements

FINCH = Car(
    name="finch", wheelbase=2.60, track=(1.56, 1.55), radius=(0.322, 0.322), tire=(0.235, 0.235), gap=0.034, rim_radius=0.232, style="ten", disc=0.175,
    stations=[-1.84, -1.80, -1.70, -1.56, -1.38, -1.22, -1.02, -0.82, -0.54, -0.28, -0.21, 0.10, 0.40, 0.68, 0.94, 1.06, 1.30, 1.55, 1.78, 1.96, 2.08],
    wide=[(-1.84, 0.80), (-1.70, 0.848), (-1.30, 0.872), (-0.4, 0.868), (0.6, 0.868), (1.30, 0.876), (1.66, 0.86), (1.94, 0.795), (2.08, 0.70)],
    low=[(-1.84, 0.29), (-1.68, 0.20), (-1.2, 0.150), (1.3, 0.150), (1.8, 0.155), (2.08, 0.185)],
    belt=[(-1.84, 0.985), (-1.56, 1.060), (-1.22, 1.110), (-1.02, 1.105), (-0.82, 1.040), (-0.54, 0.995), (-0.21, 0.970), (0.68, 0.925), (1.06, 0.915), (1.55, 0.870), (1.94, 0.795), (2.08, 0.735)],
    top=[(-1.84, 1.02), (-1.80, 1.10), (-1.56, 1.325), (-1.38, 1.390), (-0.9, 1.432), (-0.2, 1.445), (0.10, 1.42), (0.40, 1.30), (0.94, 1.03), (1.06, 1.000), (1.55, 0.955), (1.94, 0.870), (2.08, 0.790)],
    roof=[(-1.84, 0.81), (-1.56, 0.715), (-0.9, 0.700), (0.10, 0.71), (0.68, 0.79), (1.06, 0.85), (1.6, 0.82), (2.08, 0.76)],
    screen=(0.10, 1.06), back=(-1.80, -1.38), sides=(-1.02, 0.68), pillars=[(-0.28, -0.21)], flare=(0.034, 0.042), waist=0.022, dress=dress_finch,
    size=(2.03, 0.9, 1.44), color=(0.62, 0.20, 0.012),
)

KITE = Car(
    name="kite", wheelbase=2.65, track=(1.60, 1.60), radius=(0.326, 0.326), tire=(0.245, 0.245), gap=0.040, rim_radius=0.232, style="rally", disc=0.178,
    stations=[-2.22, -2.17, -2.02, -1.80, -1.56, -1.325, -1.08, -0.92, -0.60, -0.31, -0.24, 0.08, 0.38, 0.68, 0.96, 1.08, 1.325, 1.62, 1.90, 2.12, 2.24],
    wide=[(-2.22, 0.80), (-2.02, 0.855), (-1.325, 0.885), (-0.4, 0.875), (0.6, 0.875), (1.325, 0.89), (1.75, 0.875), (2.08, 0.82), (2.24, 0.745)],
    low=[(-2.22, 0.33), (-1.95, 0.22), (-1.3, 0.165), (1.4, 0.165), (1.95, 0.175), (2.24, 0.205)],
    belt=[(-2.22, 0.985), (-1.9, 1.005), (-1.1, 0.985), (-0.3, 0.955), (0.68, 0.930), (1.08, 0.920), (1.62, 0.885), (2.08, 0.825), (2.24, 0.770)],
    top=[(-2.22, 1.045), (-2.02, 1.070), (-1.62, 1.095), (-1.325, 1.205), (-0.92, 1.395), (-0.60, 1.455), (-0.25, 1.47), (0.08, 1.445), (0.38, 1.32), (0.96, 1.03), (1.08, 1.005), (1.62, 0.965), (2.08, 0.900), (2.24, 0.825)],
    roof=[(-2.22, 0.84), (-1.62, 0.79), (-0.92, 0.70), (-0.3, 0.695), (0.08, 0.695), (0.68, 0.785), (1.08, 0.85), (1.8, 0.83), (2.24, 0.79)],
    screen=(0.08, 1.08), back=(-1.56, -0.92), sides=(-1.08, 0.68), pillars=[(-0.31, -0.24)], flare=(0.034, 0.034), waist=0.016, dress=dress_kite,
    size=(2.27, 0.92, 1.47), color=(0.55, 0.57, 0.58),
)

CONDOR = Car(
    name="condor", wheelbase=2.80, track=(1.56, 1.55), radius=(0.338, 0.344), tire=(0.245, 0.285), gap=0.040, rim_radius=0.219, style="mag", disc=0.160,
    stations=[-2.34, -2.29, -2.14, -1.92, -1.70, -1.40, -1.15, -0.90, -0.60, -0.42, -0.35, -0.05, 0.18, 0.42, 0.56, 0.80, 1.10, 1.40, 1.72, 2.04, 2.28, 2.40],
    wide=[(-2.34, 0.84), (-2.1, 0.895), (-1.40, 0.915), (-0.6, 0.895), (0.4, 0.895), (1.40, 0.915), (1.9, 0.91), (2.28, 0.885), (2.40, 0.855)],
    low=[(-2.34, 0.36), (-2.05, 0.25), (-1.3, 0.190), (1.4, 0.185), (2.0, 0.215), (2.40, 0.26)],
    belt=[(-2.34, 0.945), (-1.92, 0.975), (-1.40, 0.990), (-0.9, 0.950), (-0.3, 0.905), (0.42, 0.890), (0.56, 0.890), (1.2, 0.895), (1.9, 0.875), (2.28, 0.845), (2.40, 0.805)],
    top=[(-2.34, 0.975), (-2.14, 0.990), (-1.92, 1.005), (-1.70, 1.045), (-1.15, 1.200), (-0.60, 1.295), (-0.35, 1.310), (-0.05, 1.275), (0.18, 1.165), (0.42, 1.020), (0.56, 0.960), (1.2, 0.950), (1.9, 0.925), (2.28, 0.890), (2.40, 0.835)],
    roof=[(-2.34, 0.88), (-1.92, 0.80), (-1.15, 0.670), (-0.5, 0.650), (-0.05, 0.660), (0.42, 0.750), (0.56, 0.840), (1.4, 0.860), (2.40, 0.880)],
    screen=(-0.05, 0.56), back=(-1.70, -0.90), sides=(-1.15, 0.42), pillars=[(-0.42, -0.35)], flare=(0.024, 0.044), waist=0.018, beak=0.5, side=0.70, bulge=(0.035, 0.040), dress=dress_condor,
    size=(2.42, 0.95, 1.31), color=(0.055, 0.016, 0.10), crown=0.030,
)

GHEPPIO = Car(
    name="gheppio", wheelbase=2.65, track=(1.67, 1.62), radius=(0.330, 0.352), tire=(0.255, 0.325), gap=0.030, rim_radius=(0.257, 0.270), style="wye", disc=0.200,
    stations=[-2.22, -2.16, -2.00, -1.80, -1.55, -1.325, -1.05, -0.80, -0.55, -0.36, -0.05, 0.22, 0.50, 0.78, 1.02, 1.325, 1.58, 1.82, 2.02, 2.16, 2.24],
    wide=[(-2.22, 0.875), (-1.95, 0.925), (-1.325, 0.945), (-0.8, 0.925), (-0.3, 0.905), (0.4, 0.900), (1.325, 0.925), (1.75, 0.905), (2.05, 0.835), (2.24, 0.70)],
    low=[(-2.22, 0.30), (-1.9, 0.17), (-1.3, 0.118), (1.4, 0.108), (1.9, 0.112), (2.24, 0.140)],
    belt=[(-2.22, 0.865), (-1.8, 0.905), (-1.325, 0.930), (-0.8, 0.885), (-0.3, 0.820), (0.5, 0.770), (1.02, 0.780), (1.325, 0.795), (1.7, 0.715), (2.05, 0.560), (2.24, 0.440)],
    top=[(-2.22, 0.895), (-1.8, 0.935), (-1.325, 0.995), (-0.8, 1.090), (-0.36, 1.145), (-0.05, 1.160), (0.22, 1.120), (0.50, 1.005), (0.78, 0.880), (1.02, 0.785), (1.325, 0.730), (1.7, 0.645), (2.05, 0.530), (2.24, 0.435)],
    roof=[(-2.22, 0.82), (-1.325, 0.66), (-0.5, 0.60), (-0.05, 0.595), (0.5, 0.67), (1.02, 0.76), (1.4, 0.64), (1.8, 0.62), (2.24, 0.70)],
    screen=(-0.05, 1.02), back=None, sides=(-0.55, 0.78), pillars=[], flare=(0.040, 0.046), waist=0.045, beak=0.35, sunk=True, side=0.60, bulge=(0.045, 0.075), dress=dress_gheppio,
    size=(2.27, 0.97, 1.16), color=(0.62, 0.035, 0.018),
)

OSPREY = Car(
    name="osprey", wheelbase=3.10, track=(1.80, 1.80), radius=(0.442, 0.442), tire=(0.315, 0.315), gap=0.075, rim_radius=0.222, style="bead", disc=0.165,
    stations=[-2.52, -2.48, -2.30, -1.98, -1.55, -1.10, -0.92, -0.88, -0.78, -0.50, -0.16, 0.06, 0.13, 0.40, 0.72, 1.04, 1.28, 1.40, 1.60, 1.92, 2.22, 2.42, 2.50],
    wide=[(-2.52, 0.905), (-2.3, 0.930), (-1.55, 0.945), (-0.5, 0.935), (0.8, 0.935), (1.55, 0.945), (2.05, 0.935), (2.36, 0.900), (2.50, 0.850)],
    low=[(-2.52, 0.70), (-2.2, 0.60), (-1.5, 0.50), (1.5, 0.50), (2.1, 0.56), (2.50, 0.66)],
    belt=[(-2.52, 1.33), (-0.9, 1.335), (0.13, 1.325), (1.04, 1.300), (1.40, 1.280), (2.0, 1.240), (2.36, 1.190), (2.50, 1.140)],
    top=[(-2.52, 1.355), (-0.92, 1.355), (-0.88, 1.380), (-0.78, 1.840), (-0.50, 1.925), (0.06, 1.945), (0.40, 1.920), (0.72, 1.795), (1.28, 1.440), (1.40, 1.400), (2.0, 1.345), (2.36, 1.280), (2.50, 1.190)],
    roof=[(-2.52, 0.93), (-0.92, 0.90), (-0.78, 0.77), (0.06, 0.755), (0.72, 0.79), (1.40, 0.87), (2.2, 0.89), (2.50, 0.88)],
    screen=(0.40, 1.40), back=(-0.88, -0.78), sides=(-0.78, 1.04), pillars=[(0.06, 0.13)], flare=(0.0, 0.0), side=0.66, bulge=(0.02, 0.035), dress=dress_osprey,
    size=(2.56, 1.03, 1.98), color=(0.34, 0.25, 0.15),
)

# The first car has a builder of its own. Only its measurements are needed here.
COUPE = Car(
    name="coupe", wheelbase=coupe.WHEELBASE, track=(coupe.TRACK["F"], coupe.TRACK["R"]), radius=(coupe.TIRE_RADIUS["F"], coupe.TIRE_RADIUS["R"]), tire=(coupe.TIRE_WIDTH["F"], coupe.TIRE_WIDTH["R"]),
    screen=(-0.03, 0.63), back=(-1.93, -0.99), size=(2.27, 0.95, 1.28), color=(0.018, 0.045, 0.095),
)

CARS = {v.name: v for v in (COUPE, FINCH, KITE, CONDOR, GHEPPIO, OSPREY)}


def build_coupe():
    """The coupe of models/coupe.py, with lamps that have something in them."""
    shell = coupe.build_shell()
    skin = Surface(shell)
    coupe.cut_panels(coupe.cut_wheel_arches(shell))
    details = []
    for part in coupe.add_details(shell):
        if part.name.startswith("lamp"):
            bpy.data.objects.remove(part)
        else:
            details.append(part)
    middle = lambda u: 0.555 + 0.050 * (u - 0.42) / 0.36
    tall = lambda u: 0.031 - 0.013 * (u - 0.42) / 0.36
    details += both(lambda s: lamp(shell, skin, "front", s, 0.42, 0.78, lambda u: middle(u) - tall(u), lambda u: middle(u) + tall(u),
                                   [(u, middle(u) - 0.003, r) for u, r in ((0.462, 0.023), (0.520, 0.022), (0.576, 0.021))], (0.80, 1.0), 0.05))
    details += both(lambda s: [cover(skin, "strip", "front", *span(s, 0.61, 0.765), lambda u: middle(u) - 0.014, lambda u: middle(u) - 0.006, 0, 0.014, 10, 1)])
    details += grille(shell, skin, "front", -0.54, 0.54, lambda x: 0.222 + 0.02 * (x / 0.54) ** 2, lambda x: 0.378 - 0.03 * (x / 0.54) ** 2, 0.075)
    return shell, details


# ------------------------------------------------------------------ assembly


def piece(obj, name, keep):
    """A copy of a mesh with only the faces that pass a test."""
    twin = copy_of(obj, name)
    bm = bmesh.new()
    bm.from_mesh(twin.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f.calc_center_median())], context="FACES")
    bm.to_mesh(twin.data)
    bm.free()
    return twin


def build(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    v = CARS[name]
    if name == "coupe":
        shell, details = build_coupe()
    else:
        shell = build_shell(v, 3)
        skin = Surface(shell)
        cut_arches(v, shell)
        details = [*v.dress(v, shell, skin), apron(v, skin)]
    body = join("body", [smooth(shell, 40), *details])
    body.modifiers.new("normals", "WEIGHTED_NORMAL").keep_sharp = True
    apply_modifiers(body)
    triangulate(body)

    wheels = []
    for k, (axle, y) in enumerate((("F", v.wheelbase / 2), ("R", -v.wheelbase / 2))):
        for side in (-1, 1):
            if name == "coupe":
                for part in coupe.build_wheel(axle, side):
                    part.location = (side * v.track[k] / 2, y, v.radius[k])
                    wheels.append(triangulate(part))
                continue
            rim = v.rim_radius[k] if isinstance(v.rim_radius, tuple) else v.rim_radius
            look = {"condor": {"lip": "chrome"}, "gheppio": {"cap": "accent"}, "kite": {"caliper": "accent"}}.get(name, {})
            for part in build_wheel(axle, side, v.radius[k], v.tire[k], rim, v.style, v.disc, name == "osprey", **look):
                part.location = (side * v.track[k] / 2, y, v.radius[k])
                wheels.append(triangulate(part))
    return body, wheels


def write(v, objects, path):
    """One JSON header, then plain columns of numbers, in the game's axes: X right, Y up, Z back."""
    blobs, size, parts = [], 0, []

    def store(array):
        nonlocal size
        data = array.tobytes()
        data += b"\0" * (-len(data) % 4)
        blobs.append(data)
        size += len(data)
        return size - len(data)

    total = 0
    for obj in objects:
        mesh = obj.data
        mesh.calc_loop_triangles()
        loops, count = len(mesh.loops), len(mesh.loop_triangles)
        read = lambda source, name, shape, kind: (lambda a: (source.foreach_get(name, a), a.reshape(shape))[1])(np.zeros(int(np.prod(shape)), kind))
        corners = read(mesh.loop_triangles, "loops", (count, 3), np.int32)
        slots = read(mesh.loop_triangles, "material_index", (count,), np.int32)
        of_loop = read(mesh.loops, "vertex_index", (loops,), np.int32)
        points = read(mesh.vertices, "co", (len(mesh.vertices), 3), np.float32)
        normals = read(mesh.corner_normals, "vector", (loops, 3), np.float32)
        sky = read(mesh.color_attributes[0].data, "color", (len(mesh.vertices), 4), np.float32)[:, 0]
        names = [m.name.split(".")[0] for m in mesh.materials]
        x, y, z = obj.location
        for look in sorted(set(names)):
            use = corners[np.isin(slots, [i for i, n in enumerate(names) if n == look])]
            if not len(use):
                continue
            flat = use.ravel()
            p, n = points[of_loop[flat]], normals[flat]
            p = np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)
            n = np.stack([n[:, 0], n[:, 2], -n[:, 1]], 1)
            low, reach = p.min(0), np.maximum(np.ptp(p, 0), 1e-6)
            record = np.empty((len(flat), 7), np.int32)
            record[:, :3] = np.round((p - low) / reach * 65535)
            record[:, 3:6] = np.round(n * 32767)
            record[:, 6] = np.round(np.clip(sky[of_loop[flat]], 0, 1) * 255)
            _, first, index = np.unique(record, axis=0, return_index=True, return_inverse=True)
            # Corners stay in the order they first appear in, which draws and packs better.
            rank = np.argsort(np.argsort(first))
            rows, index = record[np.sort(first)], rank[index.ravel()]
            wide = len(rows) > 65535
            total += len(use)
            parts.append({
                "node": obj.name, "material": look, "at": [round(float(a), 5) for a in (x, z, -y)], "vertices": len(rows), "triangles": len(use), "wide": wide,
                "low": low.round(6).tolist(), "reach": reach.round(6).tolist(),
                "position": store(rows[:, :3].astype(np.uint16).T), "normal": store(rows[:, 3:6].astype(np.int16).T), "sky": store(rows[:, 6].astype(np.uint8)),
                "index": store(index.astype(np.uint32 if wide else np.uint16)),
            })
    text = json.dumps({"parts": parts}).encode()
    text += b" " * (-(len(text) + 4) % 4)
    packed = gzip.compress(struct.pack("<I", len(text)) + text + b"".join(blobs), 9, mtime=0)
    path.write_bytes(packed)
    print(f"{path.relative_to(ROOT)}: {len(packed) / 1e6:.2f} MB, {total} triangles")


def pieces(v, body):
    """The hood, the tail, and what is between them, which the driver never sees from outside."""
    front = v.screen[1] - 0.02
    behind = v.back[0] if v.back else -0.72
    # Frees the name for the piece in the middle.
    body.name = "whole"
    return [piece(body, "hood", lambda c: c.y >= front), piece(body, "body", lambda c: behind < c.y < front), piece(body, "tail", lambda c: c.y <= behind)]


def main(names):
    for name in names:
        v = CARS[name]
        body, wheels = build(name)
        coupe.bake_vertex_occlusion([body, *wheels])
        write(v, [*pieces(v, body), *wheels], ROOT / f"models/{name}.car")


def preview(folder, names):
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        v = CARS[name]
        build(name)
        for mat in bpy.data.materials:
            if mat.name.startswith("lens"):
                bsdf = mat.node_tree.nodes["Principled BSDF"]
                bsdf.inputs["Alpha"].default_value = 0.10
        paint = bpy.data.materials["paint"].node_tree.nodes["Principled BSDF"]
        paint.inputs["Base Color"].default_value = (*v.color, 1)
        paint.inputs["Metallic"].default_value = 0.2
        k = 1.25 if name == "osprey" else 1.0
        take_pictures(folder, name, {
            "front": ((-3.0 * k, 4.5 * k, 1.35 * k), (0, 0.25, 0.60 * k), 36), "back": ((3.1 * k, -4.5 * k, 1.55 * k), (0, -0.2, 0.62 * k), 36),
            "side": ((7.5 * k, 0, 1.0 * k), (0, 0, 0.62 * k), 27),
        })


if __name__ == "__main__":
    wanted = [a for a in sys.argv[1:] if a in CARS] or list(CARS)
    if "--preview" in sys.argv:
        preview(Path(sys.argv[sys.argv.index("--preview") + 1]), wanted)
    else:
        main(wanted)
