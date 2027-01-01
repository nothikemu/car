"""What turns the outline of a car into a car: lamps with depth, grilles, scoops, wings, pipes and wheels.

Used by models/coupe.py's younger siblings in models/cars.py. Everything is laid on a finished body by shooting rays at it,
so the same lamp fits any nose. Axes as in models/coupe.py: X right, Y forward, Z up.
"""

import math

import bpy  # first: it makes bmesh and mathutils importable
from mathutils import Vector

import coupe
from coupe import Surface, apply_modifiers, box, cut, fix_normals, lathe, new_object, patch, slab, smooth, tube

for name, look in {
    "lens": ((0.9, 0.9, 0.9), 0.0, 0.02),
    "chrome": ((0.62, 0.62, 0.63), 1.0, 0.12),
    "mesh": ((0.015, 0.015, 0.016), 0.2, 0.45),
    "strip": ((0.9, 0.93, 1.0), 0.0, 0.2),
    "indicator": ((0.75, 0.25, 0.02), 0.0, 0.2),
    "carbon": ((0.018, 0.018, 0.02), 0.3, 0.3),
    "accent": ((0.5, 0.04, 0.02), 0.0, 0.4),
    "floor": ((0.02, 0.02, 0.02), 0.0, 0.9),
}.items():
    coupe.MATERIALS[name] = look

# Ways of looking at a body: where a ray starts for a spot (u, v) on the picture, and which way it goes.
VIEWS = {
    "front": (lambda u, v: (u, 9, v), Vector((0, -1, 0))),
    "back": (lambda u, v: (u, -9, v), Vector((0, 1, 0))),
    "right": (lambda u, v: (9, u, v), Vector((-1, 0, 0))),
    "left": (lambda u, v: (-9, u, v), Vector((1, 0, 0))),
    "top": (lambda u, v: (u, v, 9), Vector((0, 0, -1))),
}
number = lambda edge, u: edge(u) if callable(edge) else edge


def on(skin, view, u, v, lift=0.0):
    """The spot on the body that one sees at (u, v) from a side, lifted off it, or None."""
    start, way = VIEWS[view]
    return skin.hit(start(u, v), way, lift)


def sheet(skin, view, u0, u1, low, high, columns, rows, lift=0.0, deep=0.0):
    """Rows of points on the body between two edges that may depend on u. `deep` moves them in, along the line of sight."""
    way = VIEWS[view][1]
    out = []
    for r in range(rows + 1):
        line = []
        for c in range(columns + 1):
            u = u0 + (u1 - u0) * c / columns
            v = number(low, u) + (number(high, u) - number(low, u)) * r / rows
            p = on(skin, view, u, v, lift)
            line.append(p + way * deep if p else (line[-1] if line else None))
        # A ray that misses at the start of a line takes the first one that hits.
        first = next((p for p in line if p is not None), None)
        out.append([p if p is not None else first for p in line])
    return [line for line in out if line[0] is not None]


def cover(skin, mat, view, u0, u1, low, high, lift=0.001, deep=0.0, columns=16, rows=4, name="cover"):
    """A skin of its own over part of the body."""
    points = sheet(skin, view, u0, u1, low, high, columns, rows, lift, deep)
    return patch(name, mat, points, -VIEWS[view][1])


def sink(shell, skin, view, u0, u1, low, high, depth, mat="trim", columns=22):
    """Lets a part of the body in by an even depth."""
    way = VIEWS[view][1]
    verts, faces = [], []
    for c in range(columns + 1):
        u = u0 + (u1 - u0) * c / columns
        for v in (number(low, u), number(high, u)):
            p = on(skin, view, u, v)
            if p is None:
                # Past the edge of the body: as deep as the nearest spot that still is on it.
                p = next(q for q in (on(skin, view, u0 + (u1 - u0) * (0.5 + (c / columns - 0.5) * share), v) for share in (0.96, 0.9, 0.8, 0.6, 0.3, 0)) if q)
            verts += [tuple(p + way * depth), tuple(p - way * 0.6)]
    for c in range(columns):
        a, b = c * 4, c * 4 + 4
        faces += [(a, a + 2, b + 2, b), (a + 1, b + 1, b + 3, a + 3), (a, b, b + 1, a + 1), (a + 2, a + 3, b + 3, b + 2)]
    e = columns * 4
    faces += [(0, 1, 3, 2), (e, e + 2, e + 3, e + 1)]
    cutter = new_object("cutter", verts, faces, [mat])
    cut(shell, fix_normals(cutter))


def both(make):
    """The same on the right and on the left. `make` gets the side as 1 or -1."""
    out = []
    for side in (1, -1):
        made = make(side)
        out += made if isinstance(made, list) else [made]
    return out


def span(side, a, b):
    """A stretch to one side of the middle, from left to right."""
    return (a, b) if side > 0 else (-b, -a)


def flip(side, edge):
    """An edge that is written for the right side, for either."""
    return edge if side > 0 or not callable(edge) else (lambda u: edge(-u))


# --------------------------------------------------------------------- lamps


def aim(obj, center, out):
    """Turns something made around the X axis so that it looks along `out`."""
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Vector((1, 0, 0)).rotation_difference(Vector(out))
    obj.location = center
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_world)
    obj.matrix_world.identity()
    return obj


def projector(center, out, r, rim="chrome", eye="headlight"):
    """One round lamp: a polished ring, a dark funnel and a ball of glass."""
    ring = lathe("ring", [(0.000, r), (0.010, r), (0.013, r * 0.96), (0.011, r * 0.90), (0.000, r * 0.80), (-0.020, r * 0.72), (-0.024, r * 0.78), (-0.024, r)], [rim], 0, 40)
    funnel = lathe("funnel", [(-0.004, r * 0.82), (-0.016, r * 0.60), (-0.022, r * 0.60), (-0.022, r * 0.82)], ["trim"], 0, 32)
    ball = [(-0.018, 0.0008)] + [(-0.018 + r * 0.42 * math.cos(a), r * 0.62 * math.sin(a)) for a in (math.radians(d) for d in (90, 72, 54, 36, 18, 2))][::-1]
    glass = lathe("ball", ball[::-1], [eye], 0, 32)
    return [aim(o, center, out) for o in (ring, funnel, glass)]


def lamp(shell, skin, view, side, u0, u1, low, high, balls=(), strip=None, depth=0.06, floor="trim", eye="headlight", lit="strip", clear=True, columns=18):
    """A lamp let into the body: balls of (u, v, radius), a line of light as (share of the height it starts and ends), and a clear cover."""
    a, b = span(side, u0, u1)
    low, high = flip(side, low), flip(side, high)
    sink(shell, skin, view, a, b, low, high, depth, floor, columns)
    way = VIEWS[view][1]
    parts = []
    for u, v, r in balls:
        p = on(skin, view, side * u, v)
        if p:
            parts += projector(p + way * depth * 0.55, -way, r, eye=eye)
    if strip:
        s0, s1 = strip
        edge = lambda s: lambda u: number(low, u) + (number(high, u) - number(low, u)) * s
        trim = 0.012 if u1 - u0 > 0.1 else 0.004
        parts.append(cover(skin, lit, view, a + trim, b - trim, edge(s0), edge(s1), 0, 0.012, columns, 2, "strip"))
    if clear:
        parts.append(cover(skin, "lens", view, a, b, low, high, 0.0006, 0, columns, 4, "lens"))
    return parts


# ------------------------------------------------------------------ openings


def grille(shell, skin, view, u0, u1, low, high, depth=0.07, bars=0, mat="mesh", bar="trim", columns=28, frame=None):
    """An opening with a net in it, or bars across it, and a frame around it if asked."""
    sink(shell, skin, view, u0, u1, low, high, depth, "floor", columns)
    parts = []
    if not bars:
        parts.append(cover(skin, mat, view, u0 + 0.002, u1 - 0.002, low, high, 0, depth * 0.35, columns, 6, "net"))
    for i in range(bars):
        s = (i + 0.5) / bars
        at = lambda d: lambda u: number(low, u) + (number(high, u) - number(low, u)) * s + d
        rows = sheet(skin, view, u0 + 0.002, u1 - 0.002, at(-0.006), at(0.006), columns, 1, 0, depth * 0.25)
        plate = slab("bar", bar, [[p + Vector((0, 0, 0)) for p in rows[0]], [p for p in rows[-1]]], 0.016)
        parts.append(plate)
    if frame:
        parts += hoop(skin, frame, view, u0, u1, low, high)
    return parts


def hoop(skin, mat, view, u0, u1, low, high, wide=0.016, lift=0.005, columns=28):
    """A frame that runs around an opening."""
    shift = lambda edge, d: (lambda u: number(edge, u) + d)
    parts = [cover(skin, mat, view, u0 - wide, u1 + wide, shift(high, 0), shift(high, wide), lift, 0, columns, 1, "frame"),
             cover(skin, mat, view, u0 - wide, u1 + wide, shift(low, -wide), shift(low, 0), lift, 0, columns, 1, "frame")]
    for a, b in ((u0 - wide, u0), (u1, u1 + wide)):
        parts.append(cover(skin, mat, view, a, b, low, high, lift, 0, 1, 6, "frame"))
    return parts


def slats(skin, mat, view, u0, u1, v0, v1, count, tilt=0.35, lift=0.004, wide=0.8, columns=14):
    """Thin blades lying across a part of the body, one behind the other, each a little raised at its back."""
    parts = []
    step = (v1 - v0) / count
    for i in range(count):
        a = v0 + step * i
        rows = [sheet(skin, view, u0, u1, a, a, columns, 1, lift)[0], sheet(skin, view, u0, u1, a + step * wide, a + step * wide, columns, 1, lift + abs(step) * tilt)[0]]
        parts.append(slab("blade", mat, rows, 0.004))
    return parts


def scoop(skin, mat, x0, x1, back, front, height, mouth="floor", columns=22, rows=16, open_front=True):
    """A hood scoop: full height at its mouth, and gone where it ends. Opens toward the front, or toward the windshield."""
    def rise(s, t):
        side = max(0.0, 1 - abs(s) ** 5) ** 0.5
        return side * (1 - t) ** 1.25 * (1 + 0.9 * t)
    begin, end = (front, back) if open_front else (back, front)
    grid = []
    for r in range(rows + 1):
        t = r / rows
        line = []
        for c in range(columns + 1):
            s = -1 + 2 * c / columns
            p = on(skin, "top", (x0 + x1) / 2 + (x1 - x0) / 2 * s, begin + (end - begin) * t)
            line.append(p + Vector((0, 0, height * rise(s, t) - 0.0015)))
        grid.append(line)
    top = slab("scoop", mat, grid, 0.007)
    way = -0.03 if open_front else 0.03
    base = [on(skin, "top", p.x, begin) for p in grid[0]]
    hole = patch("mouth", mouth, [[b + Vector((0, way, -0.004)) for b in base], [Vector((p.x, p.y + way, p.z)) for p in grid[0]]], (0, -way, 0))
    return [top, hole]


# --------------------------------------------------------------- bits and pieces


def shut(skin, view, points, width=0.0045, mat="floor", step=0.03, lift=0.0009):
    """A shut line: a thin dark strip that follows the skin through (u, v) points."""
    rows = []
    for (a0, b0), (a1, b1) in zip(points, points[1:]):
        length = math.hypot(a1 - a0, b1 - b0)
        na, nb = -(b1 - b0) / length * width / 2, (a1 - a0) / length * width / 2
        steps = int(length / step) + 1
        for t in range(steps + 1):
            f = t / steps
            a, b = a0 + (a1 - a0) * f, b0 + (b1 - b0) * f
            pair = [on(skin, view, a + na * s, b + nb * s, lift) for s in (1, -1)]
            if all(pair):
                rows.append(pair)
    return patch("line", mat, rows, -VIEWS[view][1])


def ring_line(skin, view, u, v, radius, width=0.004):
    """A round lid, such as the one over the fuel cap."""
    return shut(skin, view, [(u + math.cos(a) * radius, v + math.sin(a) * radius) for a in (math.radians(d) for d in range(0, 361, 15))], width)


def airfoil(name, mat, points, chord, thick, tilt, curl=0.0):
    """A wing through points from left to right. `tilt` in degrees lifts its back edge, `chord` may depend on the share of the way."""
    shape = [(0.0, 0.0), (0.06, 0.45), (0.25, 0.9), (0.5, 0.95), (0.8, 0.5), (1.0, 0.06), (1.0, -0.02), (0.75, 0.0), (0.45, -0.1), (0.15, -0.28), (0.03, -0.22)]
    verts, faces, n = [], [], len(shape)
    for i, p in enumerate(points):
        share = i / (len(points) - 1)
        c = chord(share) if callable(chord) else chord
        a = math.radians(tilt)
        for along, up in shape:
            y, z = -along * c, up * thick + curl * along * along * c
            verts.append((p[0], p[1] + y * math.cos(a) - z * math.sin(a), p[2] - y * math.sin(a) + z * math.cos(a)))
    for i in range(len(points) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    faces += [tuple(range(n)), tuple((len(points) - 1) * n + j for j in reversed(range(n)))]
    return smooth(fix_normals(new_object(name, verts, faces, [mat])), 40)


def plank(name, mat, outline, x, thick):
    """An upright plate across X: its outline as (y, z) points."""
    n = len(outline)
    verts = [(x + s * thick / 2, y, z) for s in (-1, 1) for y, z in outline]
    faces = [tuple(range(n)), tuple(n + j for j in reversed(range(n)))] + [(j, (j + 1) % n, n + (j + 1) % n, n + j) for j in range(n)]
    obj = fix_normals(new_object(name, verts, faces, [mat]))
    bevel = obj.modifiers.new("bevel", "BEVEL")
    bevel.width, bevel.segments = min(0.003, thick * 0.3), 2
    return smooth(apply_modifiers(obj), 40)


def bar(name, mat, points, radius, segments=14):
    """A bent tube through points."""
    points = [Vector(p) for p in points]
    verts, faces = [], []
    side = None
    for i, p in enumerate(points):
        ahead = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        side = ahead.cross(Vector((0, 0, 1)) if abs(ahead.z) < 0.95 else Vector((0, 1, 0))).normalized() if side is None else (side - ahead * side.dot(ahead)).normalized()
        up = side.cross(ahead)
        for s in range(segments):
            a = 2 * math.pi * s / segments
            verts.append(tuple(p + side * math.cos(a) * radius + up * math.sin(a) * radius))
    for i in range(len(points) - 1):
        for s in range(segments):
            a, b = i * segments + s, i * segments + (s + 1) % segments
            faces.append((a, b, b + segments, a + segments))
    faces += [tuple(range(segments)), tuple((len(points) - 1) * segments + s for s in reversed(range(segments)))]
    return smooth(fix_normals(new_object(name, verts, faces, [mat])), 50)


def arc(points, steps=6):
    """Rounds the corners of a line of points."""
    out = []
    points = [Vector(p) for p in points]
    for i, p in enumerate(points):
        if i in (0, len(points) - 1):
            out.append(p)
            continue
        a, b = (p + points[i - 1]) / 2, (p + points[i + 1]) / 2
        a, b = p + (points[i - 1] - p) * 0.35, p + (points[i + 1] - p) * 0.35
        for k in range(steps + 1):
            t = k / steps
            out.append(a * (1 - t) ** 2 + p * 2 * t * (1 - t) + b * t * t)
    return out


def mirror_pair(skin, y, z, out=0.10, size=(0.19, 0.10, 0.115), mat="paint", stalk="trim", lift=0.035):
    """Door mirrors, and the glass in them."""
    def make(side):
        spot = on(skin, "right" if side > 0 else "left", y, z - 0.03)
        x = spot.x + side * out
        w, d, h = size
        return [box("mirror", mat, size, (x + side * 0.03, y, z + lift), min(size) * 0.36),
                box("mirror_glass", "glass", (w * 0.8, 0.006, h * 0.74), (x + side * 0.03, y - d / 2 - 0.0005, z + lift), 0.002),
                box("mirror_arm", stalk, (out + 0.06, 0.045, 0.024), (x - side * (out / 2 - 0.02), y + 0.012, z - 0.012), 0.008, (0, side * math.radians(-12), 0))]
    return both(make)


def arch_rings(skin, mat, y, z, r, out, view_half=(-12, 192), wide=0.085, steps=40):
    """Flares bolted on around a wheel: from the skin outward, over the edge, and back in."""
    def make(side):
        view = "right" if side > 0 else "left"
        rows = []
        for i in range(steps + 1):
            a = math.radians(view_half[0] + (view_half[1] - view_half[0]) * i / steps)
            at = lambda rr: on(skin, view, y + math.cos(a) * rr, max(z + math.sin(a) * rr, 0.16))
            base = at(r + wide + 0.02)
            if base is None:
                continue
            spot = lambda rr, x: Vector((x, y + math.cos(a) * rr, max(z + math.sin(a) * rr, 0.16)))
            x = base.x
            rows.append([spot(r + wide + 0.02, x - side * 0.004), spot(r + wide * 0.75, x + side * out * 0.75), spot(r + wide * 0.35, x + side * out), spot(r + 0.006, x + side * out * 0.96), spot(r, x + side * out * 0.8), spot(r, x - side * 0.05)])
        return patch("flare", mat, rows, (side, 0, 0))
    return both(make)


# -------------------------------------------------------------------- wheels


def spoke(sections, side, mat="rim", bevel=0.004):
    """One spoke through sections of (angle, distance from the middle, half its width, its face, its depth)."""
    verts, faces = [], []
    for angle, r, w, x, depth in sections:
        radial = Vector((0, math.cos(angle), math.sin(angle)))
        across = Vector((0, -math.sin(angle), math.cos(angle)))
        for sx, sw in ((0, -1), (0, 1), (1, 0.72), (1, -0.72)):
            verts.append(tuple(radial * r + across * w * sw + Vector((x - side * depth * sx, 0, 0))))
    for i in range(len(sections) - 1):
        for j in range(4):
            a, b = i * 4 + j, i * 4 + (j + 1) % 4
            faces.append((a, b, b + 4, a + 4))
    faces += [(0, 1, 2, 3), tuple(4 * (len(sections) - 1) + j for j in (3, 2, 1, 0))]
    obj = fix_normals(new_object("spoke", verts, faces, [mat]))
    if bevel:
        m = obj.modifiers.new("bevel", "BEVEL")
        m.width, m.segments = bevel, 2
        apply_modifiers(obj)
    return smooth(obj)


def tire(radius, width, rim, knobs=False):
    """A road tire with four grooves, or a desert one with blocks as thick as a thumb."""
    half, wall = width / 2, radius - rim
    shoulder = 0.022 if not knobs else 0.03
    profile = [(-half + 0.022, rim), (-half + 0.004, rim + wall * 0.22), (-half - 0.005, rim + wall * 0.5), (-half + 0.006, radius - shoulder), (-half + 0.022, radius - 0.006)]
    if not knobs:
        for g in (-0.30, -0.105, 0.105, 0.30):
            x = g * width
            profile += [(x - 0.0055, radius - 0.0006), (x - 0.0045, radius - 0.007), (x + 0.0045, radius - 0.007), (x + 0.0055, radius - 0.0006)]
    profile += [(half - 0.022, radius - 0.006), (half - 0.006, radius - shoulder), (half + 0.005, rim + wall * 0.5), (half - 0.004, rim + wall * 0.22), (half - 0.022, rim)]
    low = 0.014 if knobs else 0
    parts = [lathe("tire", [(x, r - low if r > radius - 0.01 else r) for x, r in profile], ["tire"], 0, 88)]
    if knobs:
        count, verts, faces = 30, [], []
        def block(angle, x, long, wide, turn, top, deep):
            k = len(verts)
            ca, sa = math.cos(turn), math.sin(turn)
            for r, grow in ((top - deep, 1.12), (top, 1.0)):
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    dx, dt = a * wide / 2 * grow, b * long / 2 * grow
                    px, pt = x + dx * ca - dt * sa, dx * sa + dt * ca
                    at = angle + pt / radius
                    verts.append((px, math.cos(at) * r, math.sin(at) * r))
            faces.extend([(k + 4, k + 5, k + 6, k + 7)] + [(k + j, k + (j + 1) % 4, k + 4 + (j + 1) % 4, k + 4 + j) for j in range(4)])
        for i in range(count):
            a = 2 * math.pi * i / count
            h = math.pi / count
            block(a, -width * 0.10, 0.050, width * 0.17, 0.5, radius, 0.02)
            block(a + h, width * 0.10, 0.050, width * 0.17, 0.5, radius, 0.02)
            for s in (-1, 1):
                block(a + (h if s > 0 else 0), s * width * 0.335, 0.046, width * 0.24, s * 0.12, radius - 0.002, 0.02)
                # Lugs that reach down the shoulder.
                block(a + (h if s > 0 else 0), s * (half - 0.004), 0.040, 0.016, 0, radius - 0.020, 0.045)
        parts.append(smooth(fix_normals(new_object("knobs", verts, faces, ["tire"])), 30))
    return parts


def build_wheel(axle, side, radius, width, rim, style, disc=0.19, knobs=False, lip="rim", face_mat="rim", cap="trim", caliper="caliper"):
    """A wheel at the origin with its outer face toward `side`. Returns (spinning part, fixed part) like the coupe's."""
    half, o = width / 2, side
    parts = tire(radius, width, rim, knobs)
    barrel = [(o * (half - 0.012), rim + 0.004), (o * (half - 0.004), rim - 0.002), (o * (half - 0.008), rim - 0.012), (o * (half - 0.045), rim - 0.022),
              (-o * (half - 0.03), rim - 0.022), (-o * (half - 0.015), rim - 0.010), (-o * (half - 0.012), rim + 0.004)]
    parts.append(lathe("rim", barrel, [lip], 0))
    face, edge = o * (half - 0.022), rim - 0.016
    spokes = []
    if style == "ten":
        for i in range(10):
            a = 2 * math.pi * i / 10
            spokes.append(spoke([(a, 0.046, 0.0125, face - o * 0.040, 0.030), (a, edge * 0.55, 0.0095, face - o * 0.022, 0.026), (a, edge, 0.0135, face - o * 0.008, 0.026)], o, face_mat))
    elif style == "rally":
        for i in range(7):
            a = 2 * math.pi * i / 7
            spokes.append(spoke([(a, 0.050, 0.024, face - o * 0.030, 0.034), (a, edge * 0.45, 0.021, face - o * 0.016, 0.030), (a, edge * 0.8, 0.024, face - o * 0.010, 0.030), (a, edge, 0.036, face - o * 0.010, 0.030)], o, face_mat, 0.005))
    elif style == "mag":
        for i in range(5):
            a = 2 * math.pi * i / 5
            spokes.append(spoke([(a, 0.050, 0.036, face - o * 0.050, 0.040), (a, edge * 0.42, 0.033, face - o * 0.040, 0.036), (a, edge * 0.72, 0.029, face - o * 0.044, 0.034), (a, edge, 0.046, face - o * 0.052, 0.034)], o, face_mat, 0.007))
    elif style == "wye":
        for i in range(5):
            a = 2 * math.pi * i / 5
            spokes.append(spoke([(a, 0.040, 0.020, face - o * 0.034, 0.030), (a, edge * 0.46, 0.014, face - o * 0.016, 0.026)], o, face_mat))
            for lean in (-1, 1):
                spokes.append(spoke([(a + lean * 0.03, edge * 0.42, 0.011, face - o * 0.017, 0.024), (a + lean * 0.2, edge * 0.75, 0.0095, face - o * 0.010, 0.022), (a + lean * 0.27, edge, 0.013, face - o * 0.006, 0.024)], o, face_mat))
    elif style == "bead":
        # A dish with holes, held by a bolted ring that keeps the tire on at low pressure.
        for i in range(8):
            a = 2 * math.pi * i / 8
            spokes.append(spoke([(a, 0.060, 0.032, face - o * 0.060, 0.022), (a, edge * 0.5, 0.030, face - o * 0.046, 0.022), (a, edge * 0.78, 0.034, face - o * 0.040, 0.022), (a, edge, 0.062, face - o * 0.044, 0.022)], o, face_mat, 0.006))
        spokes.append(lathe("lock", [(face + o * 0.014, rim - 0.022), (face + o * 0.020, rim - 0.014), (face + o * 0.020, rim + 0.012), (face + o * 0.010, rim + 0.018), (face, rim + 0.010), (face, rim - 0.022)], ["chrome"], 0))
        for i in range(20):
            a = 2 * math.pi * i / 20
            bolt = lathe("bolt", [(face + o * 0.018, 0.0005), (face + o * 0.026, 0.0005), (face + o * 0.026, 0.006), (face + o * 0.018, 0.006)], ["trim"], 0, 6)
            bolt.data.transform(__import__("mathutils").Matrix.Translation((0, math.cos(a) * (rim - 0.001), math.sin(a) * (rim - 0.001))))
            spokes.append(bolt)
    parts += spokes
    deep = {"mag": 0.050, "bead": 0.060}.get(style, 0.040)
    hub = [(face - o * deep, 0.0005), (face - o * deep, 0.030), (face - o * (deep + 0.006), 0.034), (face - o * (deep + 0.006), 0.062), (face - o * (deep + 0.012), 0.068), (face - o * (deep + 0.070), 0.068), (face - o * (deep + 0.070), 0.0005)]
    parts.append(lathe("hub", hub, [face_mat], 0, 48))
    nut = 0.030 if style in ("wye",) else 0.024
    parts.append(lathe("cap", [(face - o * (deep - 0.016), 0.0005), (face - o * (deep - 0.016), nut * 0.8), (face - o * (deep - 0.010), nut), (face - o * deep, nut * 1.05), (face - o * deep, 0.0005)], [cap], 0, 6 if style == "wye" else 32))
    if style != "wye":
        for i in range(5):
            a = 2 * math.pi * (i + 0.5) / 5
            lug = lathe("lug", [(face - o * (deep + 0.006), 0.0005), (face - o * (deep - 0.008), 0.0005), (face - o * (deep - 0.008), 0.0065), (face - o * (deep + 0.006), 0.0075)], ["chrome"], 0, 6)
            lug.data.transform(__import__("mathutils").Matrix.Translation((0, math.cos(a) * 0.048, math.sin(a) * 0.048)))
            parts.append(lug)

    d = min(disc, rim - 0.040)
    at = -o * 0.020
    parts.append(lathe("disc", [(at - 0.016, d * 0.54), (at - 0.016, d), (at - 0.005, d), (at - 0.005, d - 0.006), (at + 0.005, d - 0.006), (at + 0.005, d), (at + 0.016, d), (at + 0.016, d * 0.54)], ["brake"], 0, 72))
    parts.append(lathe("bell", [(at - o * 0.015, 0.060), (at - o * 0.015, d * 0.56), (at + o * 0.030, d * 0.52), (at + o * 0.030, 0.060)], ["trim"], 0, 48))
    spinning = coupe.join(f"wheel_{axle}{'R' if side > 0 else 'L'}", parts)

    behind = -1 if axle == "F" else 1
    verts, faces, steps = [], [], 14
    for i in range(steps + 1):
        a = math.radians(-32 + 64 * i / steps)
        c, s = math.cos(a) * behind, math.sin(a)
        for x, r in ((-0.044, d * 0.66), (-0.044, d + 0.008), (-0.030, d + 0.018), (0.030, d + 0.018), (0.044, d + 0.008), (0.044, d * 0.66)):
            verts.append((at + x, c * r, s * r))
    for i in range(steps):
        for j in range(5):
            a = i * 6 + j
            faces.append((a, a + 1, a + 7, a + 6))
    faces += [tuple(range(6)), tuple(steps * 6 + j for j in reversed(range(6)))]
    fixed = new_object(f"hub_{axle}{'R' if side > 0 else 'L'}", verts, faces, [caliper])
    fix_normals(fixed)
    return spinning, smooth(fixed)
