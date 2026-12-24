"""Builds the placeholder coupe and writes models/coupe.glb and public/textures/undercar_ao.png.

Run with Blender's Python module (pip install bpy==5.3.1):

    python models/coupe.py                 # export the model
    python models/coupe.py --preview DIR   # also render check images into DIR

Everything here is original geometry. Blender axes: X right, Y forward, Z up. The glTF exporter turns that into the
game's axes, where the car faces -Z. The origin is on the ground midway between the axles, as in src/sim.
"""

import math
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parent.parent

# Must match cars/coupe.ts. tests/assets/coupe.test.ts checks the exported file against it.
WHEELBASE = 2.70
TRACK = {"F": 1.64, "R": 1.61}
TIRE_RADIUS = {"F": 0.350, "R": 0.351}
TIRE_WIDTH = {"F": 0.275, "R": 0.325}
RIM_RADIUS = 0.254


# ---------------------------------------------------------------- materials

MATERIALS = {
    # name: (color, metallic, roughness)
    "paint": ((0.018, 0.045, 0.095), 0.75, 0.32),
    "glass": ((0.010, 0.012, 0.014), 0.0, 0.05),
    "trim": ((0.012, 0.012, 0.013), 0.0, 0.55),
    "tire": ((0.016, 0.016, 0.017), 0.0, 0.85),
    "rim": ((0.060, 0.062, 0.066), 0.9, 0.35),
    "brake": ((0.42, 0.41, 0.40), 0.9, 0.38),
    "caliper": ((0.62, 0.05, 0.02), 0.1, 0.40),
    "headlight": ((0.80, 0.84, 0.90), 0.0, 0.10),
    "taillight": ((0.55, 0.012, 0.010), 0.0, 0.18),
    "exhaust": ((0.50, 0.46, 0.42), 1.0, 0.25),
    "plate": ((0.70, 0.71, 0.72), 0.0, 0.45),
}


def material(name):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    color, metallic, roughness = MATERIALS[name]
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if name == "paint":
        bsdf.inputs["Coat Weight"].default_value = 1
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    if name == "taillight":
        bsdf.inputs["Emission Color"].default_value = (1, 0.02, 0.01, 1)
        bsdf.inputs["Emission Strength"].default_value = 0.6
    return mat


# ------------------------------------------------------------------ helpers


def new_object(name, verts, faces, materials, face_materials=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for m in materials:
        mesh.materials.append(material(m))
    if face_materials:
        for poly, index in zip(mesh.polygons, face_materials):
            poly.material_index = index
    mesh.update()
    return obj


def apply_modifiers(obj):
    """Replaces the mesh with the result of its modifiers."""
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = bpy.data.meshes.new_from_object(evaluated)
    obj.modifiers.clear()
    obj.data = mesh
    return obj


def fix_normals(obj):
    """Points every face outward."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def smooth(obj, degrees=35):
    """Smooth shading that keeps edges sharper than the given angle."""
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.set_sharp_from_angle(angle=math.radians(degrees))
    return obj


def join(name, objects):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    objects[0].data.name = name
    return objects[0]


def through(points, y):
    """Smooth curve through (y, x, z) control points, without overshoot (monotone cubic)."""
    ys = [p[0] for p in points]
    if y <= ys[0]:
        return points[0][1:]
    if y >= ys[-1]:
        return points[-1][1:]
    k = next(i for i in range(len(ys) - 1) if ys[i] <= y <= ys[i + 1])
    out = []
    for axis in (1, 2):
        v = [p[axis] for p in points]

        def slope(i):
            if i in (0, len(v) - 1):
                j = 0 if i == 0 else i - 1
                return (v[j + 1] - v[j]) / (ys[j + 1] - ys[j])
            a = (v[i] - v[i - 1]) / (ys[i] - ys[i - 1])
            b = (v[i + 1] - v[i]) / (ys[i + 1] - ys[i])
            return 0 if a * b <= 0 else 2 * a * b / (a + b)

        h = ys[k + 1] - ys[k]
        t = (y - ys[k]) / h
        out.append(
            (2 * t**3 - 3 * t**2 + 1) * v[k]
            + (t**3 - 2 * t**2 + t) * h * slope(k)
            + (-2 * t**3 + 3 * t**2) * v[k + 1]
            + (t**3 - t**2) * h * slope(k + 1)
        )
    return out


# --------------------------------------------------------------------- body

# Lines that run the length of the car on its right side, from the underside up to the roof, as (y, x, z).
RAILS = [
    # 0 underside, near the middle
    [(-2.33, 0.40, 0.27), (-1.7, 0.42, 0.14), (0, 0.42, 0.12), (1.8, 0.40, 0.13), (2.24, 0.30, 0.17)],
    # 1 underside edge
    [(-2.33, 0.70, 0.28), (-1.7, 0.78, 0.15), (0, 0.80, 0.13), (1.8, 0.76, 0.13), (2.24, 0.50, 0.18)],
    # 2 sill
    [(-2.33, 0.80, 0.35), (-2.0, 0.915, 0.26), (-1.35, 0.965, 0.20), (-0.7, 0.93, 0.17), (0.6, 0.925, 0.165),
     (1.35, 0.955, 0.175), (1.9, 0.905, 0.17), (2.14, 0.78, 0.18), (2.24, 0.61, 0.20)],
    # 3 lower side
    [(-2.33, 0.855, 0.47), (-2.0, 0.955, 0.45), (-1.35, 0.995, 0.43), (-0.7, 0.920, 0.36), (0.5, 0.910, 0.34),
     (1.35, 0.975, 0.40), (1.9, 0.92, 0.34), (2.14, 0.80, 0.32), (2.24, 0.63, 0.32)],
    # 4 widest line
    [(-2.33, 0.870, 0.65), (-2.0, 0.955, 0.66), (-1.35, 0.998, 0.66), (-0.7, 0.945, 0.62), (0.5, 0.935, 0.60),
     (1.35, 0.975, 0.60), (1.9, 0.91, 0.50), (2.14, 0.78, 0.45), (2.24, 0.61, 0.44)],
    # 5 shoulder
    [(-2.33, 0.840, 0.80), (-2.0, 0.905, 0.840), (-1.35, 0.955, 0.870), (-0.7, 0.910, 0.805), (0.5, 0.900, 0.770),
     (1.35, 0.930, 0.775), (1.9, 0.845, 0.645), (2.14, 0.715, 0.555), (2.24, 0.57, 0.52)],
    # 6 top of the fenders and bottom of the side windows
    [(-2.33, 0.765, 0.895), (-2.0, 0.800, 0.925), (-1.5, 0.825, 0.955), (-1.1, 0.795, 0.935), (-0.6, 0.795, 0.895),
     (0.2, 0.805, 0.872), (0.7, 0.810, 0.864), (1.30, 0.800, 0.874), (1.8, 0.735, 0.752), (2.1, 0.61, 0.60),
     (2.24, 0.51, 0.55)],
    # 7 roof edge, windshield pillar, hood edge
    [(-2.33, 0.56, 0.938), (-2.14, 0.575, 0.922), (-1.9, 0.580, 0.945), (-1.5, 0.580, 1.040), (-1.15, 0.585, 1.115),
     (-0.7, 0.595, 1.172), (-0.35, 0.600, 1.188), (-0.03, 0.605, 1.156), (0.30, 0.635, 1.043), (0.63, 0.675, 0.900),
     (0.85, 0.63, 0.868), (1.35, 0.575, 0.840), (1.8, 0.53, 0.737), (2.1, 0.47, 0.612), (2.24, 0.39, 0.565)],
    # 8 roof, windshield, hood
    [(-2.33, 0.29, 0.955), (-2.14, 0.30, 0.930), (-1.9, 0.31, 0.958), (-1.5, 0.32, 1.072), (-1.15, 0.33, 1.166),
     (-0.7, 0.34, 1.240), (-0.35, 0.34, 1.260), (-0.03, 0.345, 1.222), (0.30, 0.36, 1.094), (0.63, 0.37, 0.930),
     (0.85, 0.345, 0.909), (1.35, 0.315, 0.897), (1.8, 0.285, 0.789), (2.1, 0.24, 0.634), (2.24, 0.20, 0.575)],
    # 9 centerline
    [(-2.33, 0, 0.960), (-2.14, 0, 0.934), (-1.9, 0, 0.964), (-1.5, 0, 1.082), (-1.15, 0, 1.180), (-0.7, 0, 1.256),
     (-0.35, 0, 1.277), (-0.03, 0, 1.238), (0.30, 0, 1.107), (0.63, 0, 0.940), (0.85, 0, 0.900), (1.35, 0, 0.884),
     (1.8, 0, 0.783), (2.1, 0, 0.636), (2.24, 0, 0.578)],
]

STATIONS = [-2.33, -2.28, -2.12, -1.92, -1.70, -1.48, -1.25, -1.00, -0.66, -0.32, -0.03, 0.30, 0.62, 0.84, 1.08, 1.35,
            1.56, 1.78, 1.98, 2.13, 2.24]

SILL, WIDEST, SHOULDER, BELT, ROOF_EDGE, ROOF, CENTER = 2, 4, 5, 6, 7, 8, 9


def build_shell():
    """The body as one closed smooth surface, with windows marked by material."""
    bm = bmesh.new()
    mats = ["paint", "glass", "trim"]
    PAINT, GLASS, TRIM = range(3)

    grid = []
    for y in STATIONS:
        right = [through(rail, y) for rail in RAILS]
        row = [bm.verts.new((x, y, z)) for x, z in right]
        row += [bm.verts.new((-x, y, z)) for x, z in reversed(right[:-1])]
        grid.append(row)

    n = len(grid[0])
    top = CENTER  # index of the centerline vertex within a row
    windows = {"screen": [], "back": [], "left": [], "right": []}

    def rail_of(k):
        return k if k <= top else 2 * top - k

    for i in range(len(STATIONS) - 1):
        for k in range(n):
            a, b = grid[i][k], grid[i][(k + 1) % n]
            c, d = grid[i + 1][(k + 1) % n], grid[i + 1][k]
            face = bm.faces.new((a, d, c, b))
            low = min(rail_of(k), rail_of((k + 1) % n))
            wraps = k == n - 1
            y0, y1 = STATIONS[i], STATIONS[i + 1]
            face.material_index = TRIM if wraps or low == 0 else PAINT
            if wraps:
                continue
            if low >= ROOF_EDGE and y0 >= -0.04 and y1 <= 0.63:
                windows["screen"].append(face)
            elif low >= ROOF_EDGE and y0 >= -1.93 and y1 <= -0.99:
                windows["back"].append(face)
            elif low == BELT and y0 >= -1.26 and y1 <= 0.31:
                windows["right" if k < top else "left"].append(face)

    # Close both ends with a bulging grid, so the bumpers are rounded in plan view.
    for row, sign, bulge in ((grid[0], -1, 0.055), (grid[-1], 1, 0.075)):
        columns = 6
        rows = []
        for k in range(top):
            r, l = row[k], row[n - 1 - k]
            strip = [r]
            for c in range(1, columns):
                f = c / columns
                p = r.co.lerp(l.co, f)
                height = max(0.0, 1 - ((p.z - 0.55) / 0.5) ** 2)
                p.y += sign * bulge * (1 - (2 * f - 1) ** 2) * (0.35 + 0.65 * height)
                strip.append(bm.verts.new(p))
            strip.append(l)
            rows.append(strip)
        for a, b in zip(rows, rows[1:]):
            for c in range(columns):
                quad = (a[c], b[c], b[c + 1], a[c + 1])
                bm.faces.new(quad if sign > 0 else quad[::-1])
        # The last strip meets the centerline vertex.
        last, apex = rows[-1], row[top]
        for c in range(columns):
            tri = (last[c], apex, last[c + 1])
            bm.faces.new(tri if sign > 0 else tri[::-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    crease = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")

    # Windows sit in a black surround, a few millimeters below the paint.
    for faces in windows.values():
        ring = bmesh.ops.inset_region(bm, faces=faces, thickness=0.022, depth=-0.004, use_even_offset=True)["faces"]
        for f in ring:
            f.material_index = TRIM
        for f in faces:
            f.material_index = GLASS
        inside = set(faces)
        for f in list(faces) + ring:
            for e in f.edges:
                if len({g.material_index for g in e.link_faces}) > 1 or not all(g in inside for g in e.link_faces):
                    e[crease] = max(e[crease], 0.45)

    # A soft line along the shoulder and a crisp sill.
    for i in range(len(STATIONS) - 1):
        for k, amount in ((SHOULDER, 0.35), (SILL, 0.6)):
            for index in (k, n - 1 - k):
                edge = bm.edges.get((grid[i][index], grid[i + 1][index]))
                if edge:
                    edge[crease] = max(edge[crease], amount)
    # The trailing edge of the deck is a sharp lip.
    for k in range(BELT, n - 1 - BELT):
        edge = bm.edges.get((grid[0][k], grid[0][k + 1]))
        if edge:
            edge[crease] = 0.85

    mesh = bpy.data.meshes.new("shell")
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(material(m))
    obj = bpy.data.objects.new("shell", mesh)
    bpy.context.collection.objects.link(obj)

    sub = obj.modifiers.new("smooth", "SUBSURF")
    sub.levels = sub.render_levels = 3
    return apply_modifiers(obj)


def cut(shell, cutter):
    """Removes the cutter's volume from the body. The new walls take the cutter's material."""
    boolean = shell.modifiers.new("cut", "BOOLEAN")
    boolean.object = cutter
    boolean.operation = "DIFFERENCE"
    boolean.solver = "EXACT"
    boolean.material_mode = "TRANSFER"
    apply_modifiers(shell)
    bpy.data.objects.remove(cutter)


def recess(shell, left, right, bottom, top, depth, front=False, columns=48):
    """Sinks a panel into the bumper by an even depth, following its curve. `bottom` and `top` may depend on x."""
    surface = Surface(shell)
    way = -1 if front else 1
    at = lambda edge, x: edge(x) if callable(edge) else edge
    verts, faces = [], []
    for c in range(columns + 1):
        x = left + (right - left) * c / columns
        for z in (at(bottom, x), at(top, x)):
            skin = surface.hit((x, -4 * way, z), (0, way, 0), 0)
            verts += [(x, skin.y + way * depth, z), (x, -way * 2.9, z)]
    for c in range(columns):
        a, b = c * 4, c * 4 + 4
        faces += [(a, a + 2, b + 2, b), (a + 1, b + 1, b + 3, a + 3), (a, b, b + 1, a + 1), (a + 2, a + 3, b + 3, b + 2)]
    e = columns * 4
    faces += [(0, 1, 3, 2), (e, e + 2, e + 3, e + 1)]
    cutter = new_object("cutter", verts, faces, ["trim"])
    fix_normals(cutter)
    cut(shell, cutter)


def cut_panels(shell):
    # Band for the light bar, number plate, corner vents, diffuser opening and front intakes.
    recess(shell, -0.83, 0.83, lambda x: 0.742 - 0.010 * (x / 0.83) ** 2, lambda x: 0.838 - 0.012 * (x / 0.83) ** 2, 0.030)
    recess(shell, -0.275, 0.275, 0.525, 0.655, 0.014, columns=12)
    for side in (-1, 1):
        inner, outer = side * 0.735, side * 0.790
        recess(shell, min(inner, outer), max(inner, outer), 0.515, 0.680, 0.045, columns=6)
    recess(shell, -0.70, 0.70, 0.20, lambda x: 0.462 - 0.035 * abs(x / 0.70) ** 3, 0.085)
    recess(shell, -0.56, 0.56, lambda x: 0.215 + 0.02 * (x / 0.56) ** 2, lambda x: 0.385 - 0.03 * (x / 0.56) ** 2, 0.070, front=True)
    return shell


def cut_wheel_arches(shell):
    for axle, y in (("F", WHEELBASE / 2), ("R", -WHEELBASE / 2)):
        for side in (-1, 1):
            depth = 0.62
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=96, radius=TIRE_RADIUS[axle] + 0.032, depth=depth,
                location=(side * (0.60 + depth / 2), y, TIRE_RADIUS[axle] + 0.012), rotation=(0, math.pi / 2, 0),
            )
            cutter = bpy.context.object
            cutter.data.materials.append(material("trim"))
            cut(shell, cutter)
    return shell


# ------------------------------------------------- details laid on the body


class Surface:
    """Finds points on the finished body, so details follow its shape."""

    def __init__(self, obj):
        self.tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())

    def hit(self, origin, direction, lift):
        point, normal, _, _ = self.tree.ray_cast(Vector(origin), Vector(direction))
        return None if point is None else point + normal * lift


def patch(name, mat, rows, facing):
    """A strip of quads through rows of points, with its visible side toward `facing`."""
    verts, faces, width = [], [], len(rows[0])
    for row in rows:
        verts += [tuple(p) for p in row]
    for i in range(len(rows) - 1):
        for j in range(width - 1):
            a = i * width + j
            faces.append((a, a + 1, a + width + 1, a + width))
    obj = new_object(name, verts, faces, [mat])
    if sum(p.normal.dot(Vector(facing)) * p.area for p in obj.data.polygons) < 0:
        obj.data.flip_normals()
    return smooth(obj)


def slab(name, mat, rows, thickness):
    """A thin plate through rows of points."""
    obj = patch(name, mat, rows, (0, 0, 1))
    solid = obj.modifiers.new("solid", "SOLIDIFY")
    solid.thickness, solid.offset = thickness, 0
    return smooth(fix_normals(apply_modifiers(obj)))


def box(name, mat, size, location, bevel=0.0, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        m = obj.modifiers.new("bevel", "BEVEL")
        m.width, m.segments = bevel, 3
        apply_modifiers(obj)
    obj.data.materials.append(material(mat))
    return smooth(obj)


def tube(name, mat, radius, wall, length, location, inner="trim"):
    """A pipe along Y with a rounded lip, open toward -Y."""
    r, w = radius, wall
    profile = [(r, length), (r, 0.004), (r - w * 0.3, 0), (r - w * 0.7, 0), (r - w, 0.004), (r - w, length * 0.8)]
    verts, faces, mats, seg = [], [], [], 40
    for s in range(seg):
        a = 2 * math.pi * s / seg
        for radius_at, y in profile:
            verts.append((math.cos(a) * radius_at, y, math.sin(a) * radius_at))
    n = len(profile)
    for s in range(seg):
        for i in range(n - 1):
            a, b = s * n + i, ((s + 1) % seg) * n + i
            faces.append((a, a + 1, b + 1, b))
            mats.append(1 if i == n - 2 else 0)
    faces.append(tuple(s * n + n - 1 for s in range(seg)))
    mats.append(1)
    obj = new_object(name, verts, faces, [mat, inner], mats)
    obj.location = location
    fix_normals(obj)
    return smooth(obj)


def add_details(shell):
    surface = Surface(shell)
    back, front = (0, 1, 0), (0, -1, 0)
    parts = []

    def across(z_of, half, columns, direction, lift, start):
        points = []
        for c in range(columns + 1):
            x = -half + 2 * half * c / columns
            p = surface.hit((x, start, z_of(x)), direction, lift)
            points.append(p if p else points[-1])
        return points

    # One thin light bar inside its band.
    half = 0.812
    rows = [across(lambda x, t=t: 0.779 + 0.024 * t - 0.011 * (x / half) ** 2, half, 72, back, 0.006, -4) for t in (1, 0.5, 0)]
    parts.append(patch("tail", "taillight", rows, (0, -1, 0)))

    # Number plate, deliberately blank.
    rows = [across(lambda x, z=z: z, 0.26, 8, back, 0.004, -4) for z in (0.645, 0.535)]
    parts.append(patch("plate", "plate", rows, (0, -1, 0)))

    # Fins inside the diffuser opening, reflectors in the corner vents, and four tailpipes.
    for i in range(-2, 3):
        lean = math.radians(-10)
        parts.append(box("fin", "trim", (0.014, 0.34, 0.125), (i * 0.145, -2.165, 0.318), 0.004, (lean, 0, 0)))
    for side in (-1, 1):
        parts.append(box("reflector", "taillight", (0.022, 0.012, 0.070), (side * 0.762, -2.275, 0.600), 0.003))
        for x in (0.475, 0.605):
            parts.append(tube("pipe", "exhaust", 0.050, 0.006, 0.16, (side * x, -2.345, 0.362)))

    # Headlights: slim lamps low in the front fenders.
    for side in (-1, 1):
        rows = []
        for t in (0, 0.5, 1):
            row = []
            for c in range(17):
                f = c / 16
                x = side * (0.42 + 0.36 * f)
                z = 0.555 + 0.050 * f + (0.030 - 0.012 * f) * (t - 0.5) * 2
                p = surface.hit((x, 4, z), front, 0.003)
                row.append(p if p else row[-1])
            rows.append(row)
        parts.append(patch("lamp", "headlight", rows, (0, 1, 0.3)))

    # Splitter under the nose and a blade along each sill.
    rows = []
    for t in (0, 1):
        rows.append([Vector((x := -0.72 + 1.44 * c / 40, 2.235 - 0.42 * abs(x / 0.72) ** 3 + 0.075 * t, 0.158)) for c in range(41)])
    parts.append(slab("splitter", "trim", rows, 0.012))
    for side in (-1, 1):
        rows = [[Vector((side * (0.80 + 0.145 * t), -0.93 + 1.86 * c / 20, 0.135)) for c in range(21)] for t in (0, 1)]
        parts.append(slab("blade", "trim", rows, 0.012))

    # Door mirrors.
    for side in (-1, 1):
        parts.append(box("mirror", "paint", (0.185, 0.105, 0.105), (side * 0.975, 0.36, 0.945), 0.040))
        parts.append(box("mirror_glass", "glass", (0.145, 0.006, 0.072), (side * 0.975, 0.305, 0.945), 0.002))
        parts.append(box("mirror_arm", "trim", (0.13, 0.05, 0.022), (side * 0.865, 0.37, 0.893), 0.008, (0, side * math.radians(-14), 0)))

    # Shut lines, as thin dark strips that follow the skin.
    def line(points, direction, width=0.0045):
        """points: (y, z) seen from the side, or (x, y) seen from above."""
        rows = []
        for (a0, b0), (a1, b1) in zip(points, points[1:]):
            length = math.hypot(a1 - a0, b1 - b0)
            na, nb = -(b1 - b0) / length * width / 2, (a1 - a0) / length * width / 2
            for t in range(int(length / 0.03) + 2):
                f = t / (int(length / 0.03) + 1)
                a, b = a0 + (a1 - a0) * f, b0 + (b1 - b0) * f
                pair = []
                for s in (1, -1):
                    p, q = a + na * s, b + nb * s
                    origin = (direction * 3, p, q) if direction else (p, q, 3)
                    pair.append(surface.hit(origin, (-direction, 0, 0) if direction else (0, 0, -1), 0.0009))
                if all(pair):
                    rows.append(pair)
        return patch("line", "trim", rows, (direction, 0, 0) if direction else (0, 0, 1))

    for side in (-1, 1):
        parts.append(line([(0.56, 0.845), (0.60, 0.60), (0.565, 0.30), (0.49, 0.215)], side))
        parts.append(line([(-0.74, 0.885), (-0.80, 0.62), (-0.72, 0.36), (-0.60, 0.215)], side))
        parts.append(line([(-0.60, 0.215), (0.49, 0.215)], side))
        parts.append(box("handle", "trim", (0.006, 0.17, 0.018), (side * 0.942, -0.54, 0.700), 0.002))
    parts.append(line([(-0.60, -2.26), (-0.565, -1.98)], 0))
    parts.append(line([(0.60, -2.26), (0.565, -1.98)], 0))
    parts.append(line([(-0.565, -1.98), (0.565, -1.98)], 0))
    parts.append(line([(-0.66, 0.72), (-0.60, 1.40), (-0.47, 1.98)], 0))
    parts.append(line([(0.66, 0.72), (0.60, 1.40), (0.47, 1.98)], 0))
    return parts


# ------------------------------------------------------------------- wheels


def lathe(name, profile, mats, face_mats, segments=80):
    """Turns a closed (x, r) profile around the X axis."""
    verts, faces, indices = [], [], []
    n = len(profile)
    for s in range(segments):
        a = 2 * math.pi * s / segments
        verts += [(x, math.cos(a) * r, math.sin(a) * r) for x, r in profile]
    for s in range(segments):
        for i in range(n):
            a, b = s * n + i, ((s + 1) % segments) * n + i
            c, d = ((s + 1) % segments) * n + (i + 1) % n, s * n + (i + 1) % n
            faces.append((a, b, c, d))
            indices.append(face_mats[i] if isinstance(face_mats, list) else face_mats)
    obj = new_object(name, verts, faces, mats, indices)
    fix_normals(obj)
    return smooth(obj, 30)


def build_wheel(axle, side):
    """A wheel at the origin with its outer face toward `side`. Returns (spinning part, fixed part)."""
    radius, width = TIRE_RADIUS[axle], TIRE_WIDTH[axle]
    half = width / 2

    # Tire: tread with four grooves, rounded shoulders, bulging sidewalls.
    profile = [(-half + 0.022, RIM_RADIUS), (-half + 0.004, RIM_RADIUS + 0.022), (-half - 0.004, RIM_RADIUS + 0.050),
               (-half + 0.006, radius - 0.022), (-half + 0.020, radius - 0.006)]
    grooves = [-0.30, -0.105, 0.105, 0.30]
    for g in grooves:
        x = g * width
        profile += [(x - 0.0055, radius - 0.0006), (x - 0.0045, radius - 0.007), (x + 0.0045, radius - 0.007), (x + 0.0055, radius - 0.0006)]
    profile += [(half - 0.020, radius - 0.006), (half - 0.006, radius - 0.022), (half + 0.004, RIM_RADIUS + 0.050),
                (half - 0.004, RIM_RADIUS + 0.022), (half - 0.022, RIM_RADIUS)]
    tire = lathe("tire", profile, ["tire"], 0)

    # Rim barrel with a lip on the outer side.
    o = side
    barrel = [(o * (half - 0.012), RIM_RADIUS + 0.004), (o * (half - 0.004), RIM_RADIUS - 0.002),
              (o * (half - 0.008), RIM_RADIUS - 0.012), (o * (half - 0.045), RIM_RADIUS - 0.022),
              (-o * (half - 0.03), RIM_RADIUS - 0.022), (-o * (half - 0.015), RIM_RADIUS - 0.010), (-o * (half - 0.012), RIM_RADIUS + 0.004)]
    rim = lathe("rim", barrel, ["rim"], 0)

    # Ten spokes in five pairs, dished in toward the hub.
    parts = [tire, rim]
    face = o * (half - 0.022)
    sections = [(0.050, 0.021, face - o * 0.046, 0.030), (0.115, 0.015, face - o * 0.030, 0.026),
                (0.185, 0.012, face - o * 0.014, 0.024), (RIM_RADIUS - 0.016, 0.0145, face - o * 0.010, 0.026)]
    for pair in range(5):
        for lean in (-1, 1):
            verts, faces = [], []
            for r, w, x, depth in sections:
                f = (r - sections[0][0]) / (sections[-1][0] - sections[0][0])
                angle = 2 * math.pi * pair / 5 + lean * (0.21 + 0.05 * f)
                radial = Vector((0, math.cos(angle), math.sin(angle)))
                sideways = Vector((0, -math.sin(angle), math.cos(angle)))
                for sx, sw in ((0, -1), (0, 1), (1, 0.75), (1, -0.75)):
                    verts.append(tuple(radial * r + sideways * w * sw + Vector((x - o * depth * sx, 0, 0))))
            for i in range(len(sections) - 1):
                for j in range(4):
                    a, b = i * 4 + j, i * 4 + (j + 1) % 4
                    faces.append((a, b, b + 4, a + 4))
            faces += [(0, 1, 2, 3), tuple(4 * (len(sections) - 1) + j for j in (3, 2, 1, 0))]
            spoke = new_object("spoke", verts, faces, ["rim"])
            fix_normals(spoke)
            bevel = spoke.modifiers.new("bevel", "BEVEL")
            bevel.width, bevel.segments = 0.004, 2
            parts.append(smooth(apply_modifiers(spoke)))

    hub = [(face - o * 0.040, 0.0005), (face - o * 0.040, 0.030), (face - o * 0.046, 0.034), (face - o * 0.046, 0.066),
           (face - o * 0.052, 0.072), (face - o * 0.110, 0.072), (face - o * 0.110, 0.0005)]
    parts.append(lathe("hub", hub, ["rim"], 0, 48))

    # Vented disc.
    disc_x = -o * 0.020
    disc = [(disc_x - 0.017, 0.105), (disc_x - 0.017, 0.198), (disc_x - 0.005, 0.198), (disc_x - 0.005, 0.192),
            (disc_x + 0.005, 0.192), (disc_x + 0.005, 0.198), (disc_x + 0.017, 0.198), (disc_x + 0.017, 0.105)]
    parts.append(lathe("disc", disc, ["brake"], 0, 72))
    bell = [(disc_x - o * 0.016, 0.060), (disc_x - o * 0.016, 0.108), (disc_x + o * 0.030, 0.100), (disc_x + o * 0.030, 0.060)]
    parts.append(lathe("bell", bell, ["trim"], 0, 48))
    spinning = join(f"wheel_{axle}{'R' if side > 0 else 'L'}", parts)

    # Caliper, which steers with the wheel but does not spin. Ahead of the rear discs, behind the front ones.
    behind = -1 if axle == "F" else 1
    verts, faces, steps = [], [], 14
    for i in range(steps + 1):
        a = math.radians(-33 + 66 * i / steps)
        c, s = math.cos(a) * behind, math.sin(a)
        for x, r in ((-0.045, 0.128), (-0.045, 0.206), (-0.030, 0.216), (0.030, 0.216), (0.045, 0.206), (0.045, 0.128)):
            verts.append((disc_x + x, c * r, s * r))
    for i in range(steps):
        for j in range(5):
            a = i * 6 + j
            faces.append((a, a + 1, a + 7, a + 6))
    faces += [tuple(range(6)), tuple(steps * 6 + j for j in reversed(range(6)))]
    caliper = new_object(f"hub_{axle}{'R' if side > 0 else 'L'}", verts, faces, ["caliper"])
    fix_normals(caliper)
    return spinning, smooth(caliper)


# ----------------------------------------------------------------- assembly


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    shell = cut_panels(cut_wheel_arches(build_shell()))
    details = add_details(shell)
    body = join("body", [smooth(shell, 40), *details])
    body.modifiers.new("normals", "WEIGHTED_NORMAL").keep_sharp = True
    apply_modifiers(body)

    objects = [body]
    for axle, y in (("F", WHEELBASE / 2), ("R", -WHEELBASE / 2)):
        for side in (-1, 1):
            for part in build_wheel(axle, side):
                part.location = (side * TRACK[axle] / 2, y, TIRE_RADIUS[axle])
                objects.append(part)
    for o in objects:
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        tri = o.modifiers.new("tri", "TRIANGULATE")
        tri.keep_custom_normals = True
        apply_modifiers(o)
    return objects


def bake_vertex_occlusion(objects):
    """Stores how much open sky each vertex sees, so crevices, wheel arches and the underside stay dark."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 96
    scene.world = scene.world or bpy.data.worlds.new("occlusion")
    scene.world.light_settings.distance = 10
    # The patch of road under the car is in its shadow, so it lights nothing. The road around it does.
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, -0.05, 0))
    footprint = bpy.context.object
    footprint.scale = (2.0, 4.75, 1)

    def bake(obj):
        colors = obj.data.color_attributes.new("Color", "BYTE_COLOR", "POINT")
        obj.data.color_attributes.active_color = colors
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")

    turning = [o for o in objects if o.name.startswith("wheel")]
    for obj in objects:
        if obj not in turning:
            bake(obj)
    # Wheels turn, so what the body hides from them cannot be baked in. The game adds that part by height.
    others = [o for o in objects if o not in turning] + [footprint]
    for o in others:
        o.hide_render = True
    for obj in turning:
        bake(obj)
    for o in others:
        o.hide_render = False
    bpy.data.objects.remove(footprint)


def export(objects, path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_texcoords=False, export_yup=True,
                              export_vertex_color="ACTIVE", export_active_vertex_color_when_no_material=True)
    triangles = sum(len(o.data.polygons) for o in objects)
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1e6:.2f} MB, {triangles} triangles")


def bake_ground_occlusion(path, size=256):
    """How much sky the ground under the car can see, so the car sits on the road instead of floating over it."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 400
    scene.world.light_settings.distance = 6

    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0.0005))
    plane = bpy.context.object
    # 4 m wide and 8 m long, with the car's front toward the top of the image.
    plane.scale = (4, 8, 1)
    bpy.ops.object.transform_apply(scale=True)
    image = bpy.data.images.new("occlusion", size, size, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    mat = bpy.data.materials.new("occlusion")
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    mat.node_tree.nodes.active = node
    plane.data.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    plane.select_set(True)
    bpy.context.view_layer.objects.active = plane
    bpy.ops.object.bake(type="AO", margin=0)
    path.parent.mkdir(parents=True, exist_ok=True)
    settings = scene.render.image_settings
    settings.file_format, settings.color_mode, settings.color_depth = "PNG", "BW", "8"
    scene.view_settings.view_transform = "Raw"
    image.save_render(str(path), scene=scene)
    bpy.data.objects.remove(plane)
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1e3:.0f} KB")


def preview(folder):
    """Check images from the angles that matter: the chase view, the side and the front."""
    folder.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 800, 450
    scene.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("sky")
    scene.world = world
    nodes, links = world.node_tree.nodes, world.node_tree.links
    coord, ramp = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeValToRGB")
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(coord.outputs["Generated"], split.inputs[0])
    remap = nodes.new("ShaderNodeMapRange")
    remap.inputs["From Min"].default_value = -1
    links.new(split.outputs["Z"], remap.inputs["Value"])
    links.new(remap.outputs[0], ramp.inputs[0])
    for position, color in ((0.0, (0.05, 0.05, 0.05, 1)), (0.49, (0.09, 0.09, 0.09, 1)), (0.505, (0.95, 0.85, 0.75, 1)), (0.62, (0.42, 0.55, 0.78, 1)), (1.0, (0.12, 0.22, 0.45, 1))):
        ramp.color_ramp.elements.new(position).color = color
    links.new(ramp.outputs[0], nodes["Background"].inputs[0])

    bpy.ops.mesh.primitive_plane_add(size=80)
    ground = bpy.context.object
    asphalt = bpy.data.materials.new("asphalt")
    asphalt.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.07, 0.072, 1)
    asphalt.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.8
    ground.data.materials.append(asphalt)
    bpy.ops.object.light_add(type="SUN", rotation=(math.radians(58), 0, math.radians(140)))
    bpy.context.object.data.energy = 3.2
    bpy.context.object.data.angle = 0.01

    views = {
        "chase": ((0, -5.6, 1.5), (0, 4, 0.95), 48),
        "rear34": ((3.4, -4.6, 1.5), (0, -0.4, 0.6), 40),
        "side": ((7.5, 0, 1.1), (0, 0, 0.62), 38),
        "front34": ((-3.6, 5.0, 1.3), (0, 0.4, 0.55), 40),
    }
    for name, (eye, target, fov) in views.items():
        camera = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.collection.objects.link(camera)
        camera.location = eye
        camera.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        camera.data.sensor_fit = "VERTICAL"
        camera.data.angle = math.radians(fov)
        scene.camera = camera
        scene.render.filepath = str(folder / f"{name}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    objects = build()
    bake_vertex_occlusion(objects)
    export(objects, ROOT / "models/coupe.glb")
    if "--preview" in sys.argv:
        preview(Path(sys.argv[sys.argv.index("--preview") + 1]))
    elif "--no-bake" not in sys.argv:
        bake_ground_occlusion(ROOT / "public/textures/undercar_ao.png")
