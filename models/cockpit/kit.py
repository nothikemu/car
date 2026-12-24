"""Modelling tools for the cockpit: smooth upholstered panels, sweeps, turned parts, plates and stitches.

Everything is a `Mesh` of numpy arrays until `emit` hands it to Blender. Axes are Blender's: X right, Y forward, Z up,
in meters, with the origin on the ground midway between the axles. Texture coordinates are meters along the surface.
"""

import bpy  # first: it makes bmesh and mathutils importable

import numpy as np
from mathutils import Matrix, Vector
from scipy.interpolate import make_interp_spline

UP = np.array([0.0, 0.0, 1.0])


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def reverse(faces):
    """Turns faces around. A triangle keeps its last corner repeated."""
    f = np.asarray(faces, int)
    tri = f[:, 2] == f[:, 3]
    return np.where(tri[:, None], f[:, [2, 1, 0, 0]], f[:, ::-1])


class Mesh:
    """Vertices, texture coordinates and quads or triangles (a triangle repeats its last corner), one material."""

    def __init__(self, material, points, uv, faces, sharp=38):
        self.material = material
        self.points = np.asarray(points, float).reshape(-1, 3)
        self.uv = np.asarray(uv, float).reshape(-1, 2) if uv is not None else np.zeros((len(self.points), 2))
        self.faces = np.asarray(faces, int).reshape(-1, 4)
        self.sharp = sharp

    def moved(self, origin=(0, 0, 0), right=(1, 0, 0), ahead=(0, 1, 0), up=(0, 0, 1), scale=1.0):
        """The same mesh with its own X, Y and Z laid along three directions, at a new origin."""
        basis = np.array([right, ahead, up], float)
        copy = Mesh(self.material, self.points * scale @ basis + np.asarray(origin, float), self.uv, self.faces, self.sharp)
        if np.linalg.det(basis) < 0:
            copy.faces = reverse(copy.faces)
        return copy

    def mirrored(self):
        """Left becomes right."""
        copy = Mesh(self.material, self.points * [-1, 1, 1], self.uv, reverse(self.faces), self.sharp)
        return copy

    def of(self, material):
        return Mesh(material, self.points, self.uv, self.faces, self.sharp)


def frame(normal, up=UP):
    """Right, up and normal of a flat thing that faces along `normal`."""
    n = unit(normal)
    r = unit(np.cross(up, n))
    return r, np.cross(n, r), n


def face_on(mesh, origin, normal, up=UP):
    """Places a mesh drawn in its XY plane, facing +Z, so that it faces `normal` at `origin`."""
    r, u, n = frame(normal, up)
    return mesh.moved(origin, r, u, n)


# ----------------------------------------------------------------- surfaces


def grid(material, points, uv, flip=False, close=False, sharp=38):
    """Quads over a rows x columns array of points. They face along (down the rows) x (along the columns)."""
    rows, cols = points.shape[:2]
    index = np.arange(rows * cols).reshape(rows, cols)
    a, b = index[:-1, :-1], index[:-1, 1:]
    c, d = index[1:, 1:], index[1:, :-1]
    faces = np.stack([a, b, c, d], -1).reshape(-1, 4)
    if close:
        wrap = np.stack([index[:-1, -1], index[:-1, 0], index[1:, 0], index[1:, -1]], -1)
        faces = np.concatenate([faces, wrap])
    return Mesh(material, points, uv, faces if flip else reverse(faces), sharp)


def _lengths(points, axis):
    step = np.linalg.norm(np.diff(points, axis=axis), axis=-1)
    total = np.concatenate([np.zeros_like(step.take([0], axis)), np.cumsum(step, axis)], axis)
    return total


# Points in the open air of the cabin: two heads, between the seats, and both footwells.
AIR = np.array([[-0.37, -0.42, 1.1], [0.37, -0.42, 1.1], [0, -0.1, 0.95], [-0.42, 0.1, 0.5], [0.42, 0.1, 0.5]])


class Surface:
    """A smooth surface through a grid of control points, given as rows of (x, y, z)."""

    def __init__(self, rows, smooth=(3, 3)):
        c = np.asarray(rows, float)
        self.control = c
        ku, kv = min(smooth[0], c.shape[0] - 1), min(smooth[1], c.shape[1] - 1)
        tu, tv = _lengths(c, 0).mean(1), _lengths(c, 1).mean(0)
        self.u, self.v = tu / tu[-1], tv / tv[-1]
        self.length_u, self.length_v = tu[-1], tv[-1]
        self.along = make_interp_spline(self.u, c, k=ku, axis=0)
        self.kv = kv

    def at(self, u, v):
        """Points at every combination of the parameters `u` (across rows) and `v` (along rows)."""
        rows = self.along(np.clip(u, 0, 1))
        return make_interp_spline(self.v, rows, k=self.kv, axis=1)(np.clip(v, 0, 1))

    def normals(self, u, v):
        e = 1e-3
        du = self.at(np.clip(u + e, 0, 1), v) - self.at(np.clip(u - e, 0, 1), v)
        dv = self.at(u, np.clip(v + e, 0, 1)) - self.at(u, np.clip(v - e, 0, 1))
        return unit(np.cross(du, dv))

    def faces_away(self):
        """Whether its normals point into the bodywork instead of at the people in the car."""
        t = np.linspace(0.1, 0.9, 7)
        points, normal = self.at(t, t).reshape(-1, 3), self.normals(t, t).reshape(-1, 3)
        look = AIR[:, None] - points[None]
        far = np.linalg.norm(look, axis=-1)
        return ((look * normal[None]).sum(-1) / far**3).sum() < 0

    def line(self, start, end, count):
        """Points and normals along a straight line in parameter space, from start = (u, v) to end."""
        us, vs = np.linspace(start[0], end[0], count), np.linspace(start[1], end[1], count)
        points = np.array([self.at(np.array([a]), np.array([b]))[0, 0] for a, b in zip(us, vs)])
        normal = np.array([self.normals(np.array([a]), np.array([b]))[0, 0] for a, b in zip(us, vs)])
        return points, normal


_RNG = np.random.default_rng(21)
_WAVES = [(unit(_RNG.normal(size=3)) * 2 * np.pi / _RNG.uniform(0.045, 0.16), _RNG.uniform(0, 7), _RNG.uniform(0.4, 1)) for _ in range(14)]


def padding(points, amount=0.00042):
    """How far foam under stretched leather lifts it here. Nothing upholstered by hand is truly smooth."""
    return amount * sum(a * np.sin(points @ k + shift) for k, shift, a in _WAVES) / 2.2


def _spread(length, step, edges, roll):
    """Parameter lines for a panel: evenly spaced, with extra ones where an edge rolls over or a seam dips."""
    lines = set(np.linspace(0, 1, max(3, int(length / step) + 1)).round(6))
    for at in edges:
        for d in (0, 0.06, 0.2, 0.42, 0.7, 1.0):
            for side in (-1, 1):
                t = at + side * d * roll / length
                if 0 <= t <= 1:
                    lines.add(round(t, 6))
    return np.array(sorted(lines))


def panel(material, rows, roll=0.006, step=0.012, flange=0.012, seams_u=(), seams_v=(), flip=None, open_edges="", dip=0.0016, ribs=None, center=None):
    """An upholstered panel: a smooth surface whose edges roll over and disappear, with sewn seams pulled in.

    `seams_u` and `seams_v` are parameters where a seam crosses. `open_edges` names edges that stay flat because they
    run into something else: any of "top" (u=0), "bottom" (u=1), "left" (v=0), "right" (v=1).
    Edges roll away from the side people see, which is worked out unless `flip` says whether to turn the surface around.
    `ribs` = (count, depth, v0, v1) pads a strip into channels. `center` = (material, v0, v1) covers a strip differently.
    """
    s = rows if isinstance(rows, Surface) else Surface(rows)
    u = _spread(s.length_u, step, [0, 1, *seams_u], roll)
    v = _spread(s.length_v, step, [0, 1, *seams_v], roll)
    points, normal = s.at(u, v), s.normals(u, v)
    if flip is None:
        flip = s.faces_away()
    if flip:
        normal = -normal

    lu, lv = _lengths(points, 0), _lengths(points, 1)
    far = np.full(lu.shape, 1e3)
    edge_u = np.minimum(far if "top" in open_edges else lu, far if "bottom" in open_edges else lu[-1:] - lu)
    edge_v = np.minimum(far if "left" in open_edges else lv, far if "right" in open_edges else lv[:, -1:] - lv)
    a, b = np.clip(roll - edge_u, 0, roll), np.clip(roll - edge_v, 0, roll)
    drop = roll - np.sqrt(np.clip(roll**2 - a**2 - b**2, 0, None))
    for at in seams_u:
        drop = drop + dip * np.exp(-(((lu - at * lu[-1:]) / 0.0021) ** 2))
    for at in seams_v:
        drop = drop + dip * np.exp(-(((lv - at * lv[:, -1:]) / 0.0021) ** 2))
    if ribs:
        count, depth, v0, v1 = ribs
        along = np.abs(np.sin(np.pi * count * lu / lu[-1:])) ** 0.6
        across = np.clip((lv / lv[:, -1:] - v0) / 0.05, 0, 1) * np.clip((v1 - lv / lv[:, -1:]) / 0.05, 0, 1)
        drop = drop + depth * (1 - along) * across
    if material.startswith(("leather", "suede")):
        drop = drop - padding(points)
    points = points - normal * drop[..., None]
    uv = np.stack([lv, -lu], -1)

    # The rolled edge carries on straight down into the gap, so no light shows through it.
    def skirt(points, normal, uv, axis, first):
        p, n, t = (np.take(x, [0 if first else -1], axis) for x in (points, normal, uv))
        parts = [(p - n * flange, n, t), (points, normal, uv)]
        if not first:
            parts.reverse()
        return [np.concatenate(group, axis) for group in zip(*parts)]

    if flange > 0:
        for name, axis, first in (("top", 0, True), ("bottom", 0, False), ("left", 1, True), ("right", 1, False)):
            if name not in open_edges:
                points, normal, uv = skirt(points, normal, uv, axis, first)
    if center:
        name, v0, v1 = center
        a, b = (int(np.argmin(np.abs(v - x))) + (0 if "left" in open_edges else 1) for x in (v0, v1))
        pieces = ((material, slice(None, a + 1)), (name, slice(a, b + 1)), (material, slice(b, None)))
        return [grid(m, points[:, c], uv[:, c], flip=flip, sharp=60) for m, c in pieces]
    return grid(material, points, uv, flip=flip, sharp=60)


# ----------------------------------------------------------------- sweeps


def smooth_path(points, count=None, step=0.008, closed=False):
    """Evenly spaced points on a smooth curve through the given ones."""
    p = np.asarray(points, float)
    if closed:
        p = np.concatenate([p, p[:1]])
    t = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    k = min(3, len(p) - 1)
    curve = make_interp_spline(t, p, k=k, axis=0, bc_type="periodic" if closed and k == 3 else None)
    fine = curve(np.linspace(0, t[-1], 400))
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(fine, axis=0), axis=1))])
    count = count or max(2, int(length[-1] / step) + 1)
    return curve(np.interp(np.linspace(0, length[-1], count), length, np.linspace(0, t[-1], 400)))


def sweep(material, path, profile, side=UP, closed_path=False, closed_profile=True, scale=None, caps=True, sharp=38):
    """Drags a 2D outline along a path. The outline's second axis stays as close to `side` as the path allows."""
    p = np.asarray(path, float)
    q = np.asarray(profile, float)
    if closed_path:
        tangent = unit(np.roll(p, -1, 0) - np.roll(p, 1, 0))
    else:
        tangent = unit(np.gradient(p, axis=0))
    ups = np.broadcast_to(np.asarray(side, float), p.shape)
    right = unit(np.cross(tangent, ups))
    up = np.cross(right, tangent)
    size = np.ones(len(p)) if scale is None else np.asarray(scale, float)
    points = p[:, None] + (right[:, None] * q[None, :, :1] + up[:, None] * q[None, :, 1:]) * size[:, None, None]
    around = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    if closed_profile:
        points = np.concatenate([points, points[:, :1]], 1)
        around = np.append(around, around[-1] + np.linalg.norm(q[-1] - q[0]))
    if closed_path:
        points = np.concatenate([points, points[:1]], 0)
        along = np.append(along, along[-1] + np.linalg.norm(p[-1] - p[0]))
    uv = np.stack(np.broadcast_arrays(along[:, None], around[None, :]), -1)
    mesh = grid(material, points, uv, sharp=sharp)
    if caps and closed_profile and not closed_path:
        mesh = merge([mesh, fan(material, points[0, :-1]), fan(material, points[-1, :-1][::-1])])
        mesh.sharp = sharp
    return mesh


def fan(material, ring):
    """Fills a flat outline from its middle."""
    ring = np.asarray(ring, float)
    n = len(ring)
    points = np.concatenate([ring, [ring.mean(0)]])
    faces = [(i, (i + 1) % n, n, n) for i in range(n)]
    span = ring - ring.mean(0)
    axis = unit(span[0])
    other = unit(np.cross(np.cross(span[0], span[n // 3]), axis))
    uv = np.stack([(points - ring.mean(0)) @ axis, (points - ring.mean(0)) @ other], -1)
    return Mesh(material, points, uv, faces)


def merge(meshes):
    """Joins meshes that share a material."""
    points, uv, faces, base = [], [], [], 0
    for m in meshes:
        points.append(m.points)
        uv.append(m.uv)
        faces.append(m.faces + base)
        base += len(m.points)
    return Mesh(meshes[0].material, np.concatenate(points), np.concatenate(uv), np.concatenate(faces), meshes[0].sharp)


def rounded_rect(width, height, radius, segments=6):
    """Outline of a rectangle with round corners, counterclockwise."""
    r = min(radius, width / 2 - 1e-6, height / 2 - 1e-6)
    out = []
    for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(segments + 1):
            a = np.radians(start + 90 * i / segments)
            out.append((cx * (width / 2 - r) + np.cos(a) * r, cy * (height / 2 - r) + np.sin(a) * r))
    return np.array(out)


def circle(radius, segments=48):
    a = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    return np.stack([np.cos(a) * radius, np.sin(a) * radius], -1)


def lathe(material, profile, segments=64, ridges=0, depth=0.0, ridge_from=None, sharp=30):
    """Turns (radius, height) points around Z. `ridges` cuts that many grooves into radii above `ridge_from`."""
    q = np.asarray(profile, float)
    count = segments if not ridges else ridges * 6
    a = np.linspace(0, 2 * np.pi, count + 1)
    radius = np.repeat(q[None, :, 0], count + 1, 0)
    if ridges:
        wave = 0.5 + 0.5 * np.cos(a * ridges)
        radius = radius - np.where(q[None, :, 0] > (ridge_from or 0), depth * (1 - np.clip(wave * 1.6, 0, 1))[:, None], 0)
    points = np.stack([np.cos(a)[:, None] * radius, np.sin(a)[:, None] * radius, np.repeat(q[None, :, 1], count + 1, 0)], -1)
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    uv = np.stack(np.broadcast_arrays((a * q[:, 0].max())[:, None], length[None, :]), -1)
    return grid(material, points, uv, sharp=sharp)


def slab(material, outline, thickness, bevel=0.0008, holes=(), steps=3, back=True):
    """A plate cut from a 2D outline (with holes), with rounded edges. Its face is at z=0 and it goes down from there."""
    curve = bpy.data.curves.new("plate", "CURVE")
    curve.dimensions, curve.fill_mode = "2D", "BOTH"
    curve.extrude = max(thickness / 2 - bevel, 1e-5)
    curve.bevel_depth, curve.bevel_resolution = bevel, steps - 1
    curve.offset = -bevel
    for ring in (outline, *holes):
        spline = curve.splines.new("POLY")
        spline.points.add(len(ring) - 1)
        spline.points.foreach_set("co", np.column_stack([ring, np.zeros(len(ring)), np.ones(len(ring))]).ravel())
        spline.use_cyclic_u = True
    obj = bpy.data.objects.new("plate", curve)
    bpy.context.collection.objects.link(obj)
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    points = np.zeros(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3) - [0, 0, thickness / 2]
    faces = [tuple(p.vertices) for p in mesh.polygons]
    faces = [f if len(f) == 4 else (*f, f[2]) for f in faces if len(f) in (3, 4)]
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj)
    bpy.data.curves.remove(curve)
    # Blender's fill can face either way: the top must look up.
    out = Mesh(material, points, points[:, :2], faces, 30)
    a, b, c = (out.points[out.faces[:, i]] for i in range(3))
    normal = np.cross(b - a, c - a)
    top = np.abs(out.points[out.faces].mean(1)[:, 2]) < 1e-6
    if top.any() and normal[top, 2].sum() < 0:
        out.faces = reverse(out.faces)
    if not back:
        low = out.points[out.faces].max(1)[:, 2] < -thickness + 1e-6
        out.faces = out.faces[~low]
    return out


def flat(material, width, height, uv=(0, 0, 1, 1)):
    """A plain rectangle facing +Z, centered, showing part of an image."""
    x, y = width / 2, height / 2
    u0, v0, u1, v1 = uv
    return Mesh(material, [(-x, -y, 0), (x, -y, 0), (x, y, 0), (-x, y, 0)], [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], [(0, 1, 2, 3)])


def disc(material, radius, segments=64):
    """A round face whose image fills its bounding square."""
    a = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    ring = np.stack([np.cos(a), np.sin(a)], -1)
    points = np.concatenate([np.column_stack([ring * radius, np.zeros(segments)]), [(0, 0, 0)]])
    uv = np.concatenate([ring * 0.5 + 0.5, [(0.5, 0.5)]])
    return Mesh(material, points, uv, [(i, (i + 1) % segments, segments, segments) for i in range(segments)])


def icon(cell, size):
    """A symbol from the 16 x 16 icon sheet the game draws, as a small square facing +Z."""
    column, row = cell % 16, cell // 16
    e = 0.002
    return flat("icons", size, size, (column / 16 + e, 1 - (row + 1) / 16 + e, (column + 1) / 16 - e, 1 - row / 16 - e))


# ----------------------------------------------------------------- sewing


def stitches(material, points, normals, pitch=0.0062, length=0.0043, thick=0.00042, lean=0.0, sink=0.0001, plain=False):
    """A row of thread along a line on a surface: each stitch rises out of the leather and dives back in.

    `plain` stitches have a third of the triangles, for seams that are never seen up close.
    """
    p = np.asarray(points, float)
    t = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    count = max(1, int(t[-1] / pitch))
    centers = (np.arange(count) + 0.5) * t[-1] / count
    look = lambda x, values: np.stack([np.interp(x, t, values[:, i]) for i in range(3)], -1)
    n = unit(look(centers, np.asarray(normals, float)))
    ahead = unit(look(centers + 5e-4, p) - look(centers - 5e-4, p))
    side = unit(np.cross(n, ahead))
    if lean:
        ahead = unit(ahead * np.cos(lean) + side * np.sin(lean))
        side = unit(np.cross(n, ahead))

    # A round thread in short rings, ends tucked under.
    rings = np.array([(-0.5, -1.0, 0.72), (-0.36, 0.35, 1.0), (0.0, 0.72, 1.08), (0.36, 0.35, 1.0), (0.5, -1.0, 0.72)])
    if plain:
        rings = np.array([(-0.5, -1.0, 0.8), (0.0, 0.8, 1.1), (0.5, -1.0, 0.8)])
    sides = 4 if plain else 6
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False) + 0.3
    local = [(x * length, np.cos(b) * thick * s, h * thick + np.sin(b) * thick * s - sink) for x, h, s in rings for b in a]
    local = np.array(local)
    c = look(centers, p)
    points = c[:, None] + ahead[:, None] * local[None, :, :1] + side[:, None] * local[None, :, 1:2] + n[:, None] * local[None, :, 2:]
    faces = []
    for r in range(len(rings) - 1):
        for k in range(sides):
            faces.append((r * sides + k, (r + 1) * sides + k, (r + 1) * sides + (k + 1) % sides, r * sides + (k + 1) % sides))
    faces = np.array(faces)[:, ::-1]
    every = (faces[None] + (np.arange(count) * len(local))[:, None, None]).reshape(-1, 4)
    uv = np.tile(np.column_stack([local[:, 0], np.tile(a, len(rings)) * thick]), (count, 1))
    return Mesh(material, points, uv, every, 80)


def seam(surface, start, end, material="thread", rows=(-0.0032, 0.0032), flip=None, count=160, dip=0.0016, roll=0.0055, **how):
    """A sewn seam along a line in a surface's parameters: a row of stitches on each side, and the leather gathering
    between them, as a strip that lies over the panel and fades into it. Follows the panel over its rolled edges."""
    points, normal = surface.line(start, end, count)
    if surface.faces_away() if flip is None else flip:
        normal = -normal
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))])
    edge = np.clip(roll - np.minimum(run, run[-1] - run), 0, roll)
    points = points + normal * (padding(points) - (roll - np.sqrt(roll**2 - edge**2)))[:, None]
    ahead = unit(np.gradient(points, axis=0))
    side = unit(np.cross(normal, ahead))
    parts = [stitches(material, points + side * d, normal, **how) for d in rows]
    if len(rows) == 2:
        across = np.array([-10, -7, -4, -2, -0.8, 0, 0.8, 2, 4, 7, 10]) / 1000
        lift = 0.00028 * np.clip((0.0100 - np.abs(across)) / 0.0015, -0.4, 1) - dip * np.exp(-((across / 0.0021) ** 2))
        # The gathers are painted on, so the strip itself can be coarse, except where it rolls over an edge.
        keep = np.unique(np.concatenate([[0, 1, 2, 3], np.arange(4, count - 4, max(1, int(0.011 / (run[-1] / count)))), [count - 4, count - 3, count - 2, count - 1]]))
        strip = points[keep, None] + side[keep, None] * across[None, :, None] + normal[keep, None] * lift[None, :, None]
        along = run[keep]
        uv = np.stack(np.broadcast_arrays(along[:, None], across[None, :]), -1)
        parts.append(grid("seam_black" if material == "thread" else "seam_tan", strip, uv, sharp=60))
    return parts


def ellipse(a, b, segments=56):
    return circle(1, segments) * [a, b]


# ----------------------------------------------------------------- output


def emit(name, meshes, origin=(0, 0, 0), basis=None):
    """Turns meshes into one Blender object with a material slot for each material.

    Without a basis the meshes are in car coordinates and only the pivot moves to `origin`. With one (right, up, normal),
    they are drawn in their own flat frame, and the object carries the turn: the game can then spin it about its own Z.
    """
    flat_list = []
    def collect(x):
        if isinstance(x, Mesh):
            flat_list.append(x)
        else:
            for y in x:
                collect(y)
    collect(meshes)

    names = sorted({m.material for m in flat_list})
    points = np.concatenate([m.points for m in flat_list])
    if basis is None:
        points = points - np.asarray(origin, float)
    uv = np.concatenate([m.uv for m in flat_list])
    loops, starts, totals, slots, smooth_limit, base = [], [], [], [], [], 0
    for m in flat_list:
        f = m.faces + base
        quad = f[:, 2] != f[:, 3]
        for face, is_quad in zip(f, quad):
            corners = face if is_quad else face[:3]
            starts.append(len(loops))
            totals.append(len(corners))
            loops.extend(corners.tolist())
        slots.extend([names.index(m.material)] * len(f))
        smooth_limit.extend([m.sharp] * len(f))
        base += len(m.points)

    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.ravel())
    mesh.loops.add(len(loops))
    mesh.loops.foreach_set("vertex_index", loops)
    mesh.polygons.add(len(starts))
    mesh.polygons.foreach_set("loop_start", starts)
    mesh.polygons.foreach_set("material_index", slots)
    mesh.polygons.foreach_set("use_smooth", [True] * len(starts))
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", uv[np.array(loops)].ravel())
    for n in names:
        mesh.materials.append(bpy.data.materials.get(n) or bpy.data.materials.new(n))
    mesh.update()
    mesh.validate()
    mesh.set_sharp_from_angle(angle=np.radians(np.median(smooth_limit)))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if basis is None:
        obj.location = Vector(origin)
    else:
        turn = Matrix(np.array(basis).T.tolist()).to_4x4()
        obj.matrix_world = Matrix.Translation(Vector(origin)) @ turn
    return obj
