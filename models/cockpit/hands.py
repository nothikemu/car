"""Builds the driver's gloves and sleeves, posed on the wheel and the gear knob, and writes models/hands.bin.

    python models/cockpit/hands.py                 # texture and file
    python models/cockpit/hands.py --preview DIR   # pictures instead
"""

import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import console
import clothes
import wheel
from glove import FOREARM, Glove, turn, unit, vertex_normals
from kit import Mesh, emit, merge, stitches

ROOT = Path(__file__).resolve().parents[2]

# Where the right hand sits on the rim, in degrees up from three o'clock.
GRIP_AT = np.radians(15)


def rim_distance(points):
    """Distance from points in the wheel's frame to the skin of its rim."""
    angle = np.arctan2(points[:, 1], points[:, 0])
    out = np.stack([np.cos(angle), np.sin(angle)], -1)
    radial = (points[:, :2] * out).sum(1) - np.linalg.norm(wheel.rim_center(angle)[:, :2], axis=1)
    section = wheel.rim_section(GRIP_AT)
    around = np.arctan2(section[:, 1], section[:, 0])
    order = np.argsort(around)
    size = np.interp(np.arctan2(points[:, 2], radial), around[order], np.linalg.norm(section, axis=1)[order], period=2 * np.pi)
    return np.hypot(radial, points[:, 2]) - size


def knob_distance(points):
    """The same for the gear knob, standing upright in the lever's frame: a ball flattened on top."""
    p = (points - [0, 0, 0.1465]) / [0.0228, 0.0228, 0.0262]
    r = np.linalg.norm(p, axis=1)
    return (r - 1) * 0.0236


def rim_root(tilt, roll, across, ahead, along):
    """Places the hand at the rim: a rotation and the wheel-frame spot of the hand's origin.

    `tilt` lays the rim across the palm at a slant, `roll` turns the hand around the rim, and the rest slides it.
    """
    c, s = np.cos(GRIP_AT), np.sin(GRIP_AT)
    outward, onward, toward = np.array([c, s, 0]), np.array([-s, c, 0]), np.array([0, 0, 1.0])
    base = np.column_stack([outward, toward, -onward])
    r = turn(onward, roll) @ base @ turn([1, 0, 0], tilt)
    center = wheel.rim_center(GRIP_AT)
    return r, center - r @ np.array([across, ahead, along])


class Held:
    """A pose with its root placed in the frame of what the hand holds."""

    def __init__(self, glove, root, distance, thumb_goal, **how):
        self.r, self.t = root
        self.to_world = lambda p: p @ self.r.T + self.t
        near = lambda p: distance(self.to_world(p))
        goal = (thumb_goal - self.t) @ self.r
        self.pose = glove.hold(near, goal, **how)
        skinned = self.pose.skin(glove.points, glove.weights)
        self.fix = glove.press(skinned, near)
        self.points = skinned + self.fix
        gap = near(skinned)
        print(f"  deepest press {gap.min() * 1000:.1f} mm, touching {(gap < 0.0015).sum()} of {len(gap)} points")


def grip(glove):
    root = rim_root(tilt=np.radians(13), roll=np.radians(-16), across=-0.0015, ahead=-0.0255, along=0.0140)
    a = GRIP_AT + 0.33
    thumb = wheel.rim_center(a) + [-0.010 * np.cos(a), -0.010 * np.sin(a), 0.0285]
    return Held(glove, root, rim_distance, thumb)


def knob_grip(glove):
    """Palm down on the knob, reaching for it from behind and to the left."""
    swing, dip = np.radians(-22), np.radians(-20)
    ahead, up = np.array([0, 1.0, 0]), np.array([0, 0, 1.0])
    base = np.column_stack([up, -ahead, [1.0, 0, 0]])
    r = turn(up, swing) @ turn([1, 0, 0], dip) @ base
    t = np.array([0, 0, 0.1745]) - r @ np.array([0.0135, -0.0190, 0.0120])
    return Held(glove, (r, t), knob_distance, np.array([-0.030, 0.010, 0.140]), thumb_start=(0.3, 0.1, 0.0, 0.3, 0.3))


def relaxed(glove):
    from glove import FINGERS, Pose
    pose = Pose(glove.places)
    for k, (joints, _) in enumerate(FINGERS.values()):
        glove.bend(pose, joints, [0.30 + 0.05 * k, 0.42 + 0.05 * k, 0.24], 0.03 * (k - 1.5))
    glove.bend_thumb(pose, [0.15, 0.05, 0, 0.2, 0.2])
    return pose


def openness(points, normals, faces, solids, rays=72):
    """Share of the open air around each point, with the glove itself and whatever it holds in the way."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree

    verts, polys = [points], [faces]
    for v, f in solids:
        polys.append(f + sum(len(x) for x in verts))
        verts.append(v)
    tree = BVHTree.FromPolygons(np.concatenate(verts).tolist(), np.concatenate(polys).tolist())
    golden = np.pi * (3 - 5**0.5)
    k = np.arange(rays)
    y = 1 - (2 * k + 1) / rays
    ring = np.sqrt(1 - y * y)
    directions = np.stack([np.cos(golden * k) * ring, y, np.sin(golden * k) * ring], -1)
    out = np.zeros(len(points))
    vectors = [Vector(d) for d in directions]
    for i, (p, n) in enumerate(zip(points, normals)):
        facing = directions @ n
        start = Vector(p + n * 0.0006)
        seen = total = 0.0
        for j in np.flatnonzero(facing > 0):
            total += facing[j]
            distance = tree.ray_cast(start, vectors[j], 0.30)[3]
            seen += facing[j] * (1 if distance is None else min(distance / 0.12, 1))
        out[i] = seen / total
    return out


def rim_solid(held):
    """The part of the rim near the hand, in the hand's frame."""
    angles = np.linspace(GRIP_AT - 0.9, GRIP_AT + 0.9, 40)
    section = wheel.rim_section(GRIP_AT)
    rings = np.array([wheel.rim_center(a) + np.array([np.cos(a), np.sin(a), 0]) * section[:, :1] + np.array([0, 0, 1]) * section[:, 1:] for a in angles])
    return tube_solid((rings.reshape(-1, 3) - held.t) @ held.r, 40, section.shape[0])


def tube_solid(points, rows, columns):
    i = np.arange(rows * columns).reshape(rows, columns)
    a, b = i[:-1], np.roll(i, -1, 1)[:-1]
    c, d = np.roll(i, -1, 1)[1:], i[1:]
    return points, np.concatenate([np.stack([a, b, c], -1).reshape(-1, 3), np.stack([a, c, d], -1).reshape(-1, 3)])


def knob_solid(held):
    a, b = np.meshgrid(np.linspace(0.05, np.pi - 0.05, 14), np.linspace(0, 2 * np.pi, 25)[:-1], indexing="ij")
    ball = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1).reshape(-1, 3) * [0.0228, 0.0228, 0.0262] + [0, 0, 0.1465]
    return tube_solid((ball - held.t) @ held.r, 14, 24)


# ----------------------------------------------------------------- the jacket's sleeve


def game(v):
    """From Blender's axes to the game's."""
    v = np.asarray(v, float)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


def ease(a, b, t):
    q = np.clip((t - a) / (b - a), 0, 1)
    return q * q * (3 - 2 * q)


def triangles(quads):
    q = np.asarray(quads)
    return np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])


def jacket_sleeve():
    """The right sleeve as clothes.py left it, with a stitched cuff and a seam along the top of the arm. Returns cloth and
    thread as arrays. Each point has its shares of the cuff, the forearm and the upper arm, which move it in the game."""
    grid = np.load(clothes.SOURCE / "clothes_sleeve.npz")["points"].astype(float)
    rows, cols = grid.shape[0], grid.shape[1] - 1
    middle = grid[:, :-1].mean(1)
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(middle, axis=0), axis=1))])
    elbow = run[np.argmin(np.linalg.norm(middle - clothes.ELBOW, axis=1))]
    shares = lambda s: (lambda cuff, upper: np.stack([cuff, 1 - cuff - upper, upper], -1))((1 - ease(0.03, elbow - 0.075, s)), ease(elbow - 0.07, elbow + 0.07, s))

    # The cuff is a band sewn on: a little proud of the sleeve, which dips where they meet, as it does along the seam.
    band, seam_at = clothes.CUFF_ROWS, round(cols * 0.915)
    lift = np.zeros((rows, cols + 1))
    lift[:band] = 0.0011
    lift[band] = -0.0009
    lift[band + 1:rows - 14, seam_at] = -0.0010
    grid = grid + clothes.normals(grid) * lift[..., None]
    normal = clothes.normals(grid)

    # The edge of the cuff is folded inward.
    ahead = unit(middle[2] - middle[0])
    lip = lambda k, deep: middle[0] + (grid[0] - middle[0]) * k + ahead * deep
    cloth = np.concatenate([[lip(0.900, 0.016), lip(0.930, 0.002), lip(0.965, -0.0010)], grid])
    along = np.concatenate([[-0.016, -0.004, -0.001], run])
    quads = np.arange(len(cloth) * (cols + 1)).reshape(len(cloth), cols + 1)
    quads = np.stack([quads[:-1, :-1], quads[:-1, 1:], quads[1:, 1:], quads[1:, :-1]], -1).reshape(-1, 4)
    points = cloth.reshape(-1, 3)
    faces = triangles(quads)
    out = vertex_normals(points, faces)
    if (out.reshape(len(cloth), cols + 1, 3)[3:] * normal).sum() < 0:
        faces, out = faces[:, ::-1], -out
    out = out.reshape(len(cloth), cols + 1, 3)
    out[:, 0] = out[:, -1] = unit(out[:, 0] + out[:, -1])
    out = out.reshape(-1, 3)
    around = np.linspace(0, 2 * np.pi, cols + 1) * 0.052
    uv = np.stack(np.broadcast_arrays(around[None], along[:, None]), -1).reshape(-1, 2)
    trunk = np.load(clothes.SOURCE / "clothes_torso.npz")["points"].astype(float)
    at = np.arange(trunk.shape[0] * trunk.shape[1]).reshape(trunk.shape[:2])
    trunk = (trunk.reshape(-1, 3), triangles(np.stack([at[:-1, :-1], at[:-1, 1:], at[1:, 1:], at[1:, :-1]], -1).reshape(-1, 4)))
    open_air = openness(points, out, faces, [trunk])
    parts = {"sleeve": (points, out, uv, faces, open_air, shares(np.repeat(np.maximum(along, 0), cols + 1)))}

    # Thread: around the cuff's edge, along both sides of its seam, and beside the seam up the arm.
    def ring(s):
        look = lambda values: np.stack([[np.interp(s, run, values[:, c, k]) for k in range(3)] for c in range(cols + 1)])
        return stitches("thread", look(grid), look(normal), plain=True, sink=0.0002)
    top = slice(band + 1, rows - 14)
    side = unit(np.cross(normal[top, seam_at], np.gradient(grid[top, seam_at], axis=0)))
    beside = lambda d: stitches("thread", grid[top, seam_at] + normal[top, seam_at] * 0.0010 + side * d, normal[top, seam_at], plain=True, sink=0.0004)
    thread = merge([ring(0.0045), ring(run[band] - 0.0042), ring(run[band] - 0.0075), beside(-0.0034), beside(0.0034)])
    sewn = triangles(thread.faces)
    out = vertex_normals(thread.points, sewn)
    from scipy.spatial import cKDTree
    under = cKDTree(points).query(thread.points)[1]
    parts["sewing"] = (thread.points, out, thread.uv, sewn, open_air[under], shares(np.maximum(along, 0))[under // (cols + 1)])
    return parts


# ----------------------------------------------------------------- texture


def paint(glove, size=1024):
    """Seams, stitches, creases and holes, drawn on the glove's own texture layout."""
    from PIL import Image
    from scipy.ndimage import distance_transform_edt, gaussian_filter
    from scipy.spatial import cKDTree

    sys.path.insert(0, str(ROOT / "models"))
    from cockpit_textures import FOLDER
    from textures import fractal_noise, normals as slopes, smoothstep

    # Where on the hand each pixel lies.
    where, facing = np.zeros((size, size, 3)), np.zeros((size, size, 3))
    owner = np.full((size, size), -1)
    hold = np.zeros((size, size, 26), np.float32)
    corners = glove.points[glove.faces]
    area = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1).sum()
    e1, e2 = glove.uv[:, 1] - glove.uv[:, 0], glove.uv[:, 2] - glove.uv[:, 0]
    scale = np.sqrt(area / np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum())
    for k, (f, uv) in enumerate(zip(glove.faces, glove.uv * size)):
        lo, hi = np.floor(uv.min(0) - 0.5).astype(int), np.ceil(uv.max(0) + 0.5).astype(int)
        lo, hi = np.clip(lo, 0, size - 1), np.clip(hi, 0, size - 1)
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        m = np.array([uv[1] - uv[0], uv[2] - uv[0]]).T
        det = np.linalg.det(m)
        if abs(det) < 1e-9:
            continue
        b = np.linalg.solve(m, np.stack([x.ravel() + 0.5 - uv[0, 0], y.ravel() + 0.5 - uv[0, 1]]))
        w = np.stack([1 - b[0] - b[1], b[0], b[1]], -1)
        inside = (w > -0.02).all(1)
        px, py = x.ravel()[inside], y.ravel()[inside]
        w = w[inside]
        where[py, px], facing[py, px] = w @ glove.points[f], w @ glove.normals[f]
        hold[py, px] = w @ glove.weights[f]
        owner[py, px] = k
    inside = owner >= 0
    print(f"  texture covers {inside.mean():.0%}, {scale / size * 1000:.2f} mm per pixel")

    rng = np.random.default_rng(8)
    height = 0.00022 * fractal_noise(size, rng, 1.7, low=8, high=90)
    tone = np.full((size, size), 0.5) + 0.05 * fractal_noise(size, rng, 1.5, low=4, high=60)
    rough = np.full((size, size), 0.50)

    # Edges of the two halves are sewn together with a running stitch just inside the edge.
    seam = []
    edge_of = {}
    for k, f in enumerate(glove.faces):
        for i in range(3):
            a, b = f[i], f[(i + 1) % 3]
            edge_of.setdefault((min(a, b), max(a, b)), []).append((k, i))
    for (a, b), users in edge_of.items():
        if len(users) == 2:
            (k, i), (l, j) = users
            p, q = glove.uv[k][[i, (i + 1) % 3]], glove.uv[l][[(j + 1) % 3, j]]
            if np.abs(p - q).max() > 0.02:
                seam += [(p, glove.points[[a, b]]), (q, glove.points[[a, b]])]
    # Follow the seam through space, so that stitches keep their pitch around the fingertips.
    middle = np.array([s[1].mean(0) for s in seam])
    run = middle @ [0.35, 1.0, 0.25]
    samples = np.concatenate([np.stack([p[0] + (p[1] - p[0]) * t for t in np.linspace(0, 1, 5)]) for p, _ in seam])
    points = np.concatenate([np.stack([x[0] + (x[1] - x[0]) * t for t in np.linspace(0, 1, 5)]) for _, x in seam])
    yy, xx = np.nonzero(inside)
    d, near = cKDTree(samples * scale).query(np.stack([(xx + 0.5) / size, (yy + 0.5) / size], -1) * scale)
    gap = np.full((size, size), 1.0)
    gap[yy, xx] = d
    along = np.zeros((size, size))
    along[yy, xx] = points[near] @ unit(np.array([0.30, 1.0, 0.20]))
    dash = smoothstep(0.30, 0.22, np.abs((along / 0.0031) % 1 - 0.5))
    height += 0.00042 * smoothstep(0.0013, 0.0004, gap) - 0.00022 * np.exp(-(((gap - 0.0026) / 0.0006) ** 2))
    thread = np.exp(-(((gap - 0.0018) / 0.00034) ** 2)) * dash
    height += 0.00026 * thread
    tone += 0.42 * thread - 0.24 * np.exp(-(((gap - 0.0026) / 0.0005) ** 2))

    # Three raised lines on the back of the hand.
    back = smoothstep(0.15, 0.5, facing[..., 0]) * (where[..., 1] > -0.032)
    knuckles = glove.places[[6, 11, 16, 21]]
    for i in range(3):
        a = (knuckles[i] + knuckles[i + 1])[1:] / 2 + [0.010, 0]
        b = a * [1, 0.45] + [0.043, 0.006]
        v = b - a
        q = where[..., 1:] - a
        t = np.clip((q @ v) / (v @ v), 0, 1)
        off = np.linalg.norm(q - t[..., None] * v, axis=-1)
        ends = smoothstep(0, 0.08, t) * smoothstep(1, 0.92, t)
        height += back * ends * (0.00075 * np.exp(-((off / 0.0010) ** 2)) - 0.00022 * np.exp(-(((off - 0.0022) / 0.0006) ** 2)))
        sewn = back * ends * np.exp(-(((off - 0.0015) / 0.00032) ** 2)) * smoothstep(0.30, 0.22, np.abs((t * np.linalg.norm(v) / 0.0031) % 1 - 0.5))
        height += 0.0002 * sewn
        tone += 0.40 * sewn - 0.18 * back * ends * np.exp(-(((off - 0.0025) / 0.0006) ** 2))

    # Leather creases where fingers bend, deepest inside the joint.
    fingers = ((6, 7, 8, 9), (11, 12, 13, 14), (16, 17, 18, 19), (21, 22, 23, 24), (1, 2, 3, 4))
    wobble = 0.0011 * fractal_noise(size, rng, 1.4, low=12, high=160)
    for joints in fingers:
        mine = hold[..., list(joints)].sum(-1)
        for k, joint in enumerate(joints[:3]):
            if k == 0 and joints[0] == 1:
                continue
            axis = unit(glove.places[joints[k + 1]] - glove.places[joint])
            t = (where - glove.places[joint]) @ axis + wobble
            inner = smoothstep(0.35, -0.35, facing[..., 0])
            for shift, deep in ((-0.0045, 0.5), (-0.0017, 1.0), (0.0008, 0.9), (0.0036, 0.6), (0.0070, 0.3)):
                fold = np.exp(-(((t - shift * (1.5 if k == 0 else 1)) / 0.00055) ** 2)) * np.clip(mine * 1.4, 0, 1)
                amount = deep * (0.35 + 0.65 * inner)
                height -= 0.00026 * amount * fold
                tone -= 0.13 * amount * fold

    # Rows of small holes along the back of each finger, and a patch behind the knuckles.
    for joints in fingers[:4]:
        a, b = glove.places[joints[0]], glove.places[joints[1]]
        axis = unit(b - a)
        side = unit(np.cross(axis, [1.0, 0, 0]))
        t, w = (where - a) @ axis, (where - (a + b) / 2) @ side
        mine = hold[..., [joints[0], joints[1]]].sum(-1) * (facing[..., 0] > 0.45)
        region = (t > 0.011) & (t < 0.036) & (np.abs(w) < 0.0062)
        cell = np.hypot((t / 0.0031) % 1 - 0.5, ((w + 0.00155) / 0.0031) % 1 - 0.5)
        hole = smoothstep(0.24, 0.17, cell) * region * (mine > 0.4)
        height -= 0.00035 * hole
        tone -= 0.42 * hole

    # Palm: two long creases, and leather worn smooth and darker where it grips.
    palm = smoothstep(-0.1, -0.6, facing[..., 0])
    for path in (((-0.026, -0.018), (-0.012, 0.004), (0.012, 0.010), (0.045, 0.004)), ((-0.022, 0.050), (-0.012, 0.026), (-0.016, 0.004), (-0.024, -0.012))):
        line = np.concatenate([np.linspace(path[i], path[i + 1], 40) for i in range(3)])
        reach, _ = cKDTree(gaussian_filter(line, (6, 0), mode="nearest")).query(where[inside][:, 1:])
        crease = np.zeros((size, size))
        crease[inside] = np.exp(-((reach / 0.0009) ** 2))
        height -= 0.00035 * palm * crease
        tone -= 0.10 * palm * crease
    tips = smoothstep(0.35, 0.9, hold[..., [4, 9, 14, 19, 24, 8, 13, 18, 23]].sum(-1))
    worn = np.clip(palm * 0.8 + tips * 0.5, 0, 1)
    rough -= 0.13 * worn
    tone -= 0.05 * worn

    # A strap across the back of the wrist, sewn down at one side and snapped at the other.
    along = where[..., 1] - 0.0545 + 0.10 * (where[..., 2] - 0.012)
    span = smoothstep(-0.022, -0.0205, where[..., 2]) * smoothstep(0.034, 0.0325, where[..., 2]) * (facing[..., 0] > 0.05)
    band = span * smoothstep(0.0088, 0.0080, np.abs(along))
    height += 0.0011 * band
    border = span * np.exp(-(((np.abs(along) - 0.0064) / 0.00034) ** 2)) * smoothstep(0.30, 0.22, np.abs((where[..., 2] / 0.0031) % 1 - 0.5))
    height += 0.00024 * border
    tone += 0.42 * border - 0.20 * span * np.exp(-(((np.abs(along) - 0.0094) / 0.0008) ** 2))

    # Hem of the cuff: two rows of stitches and a bound edge.
    cuff = (np.arange(size) + 0.5) / size
    u, v = np.meshgrid(cuff, cuff)
    on_cuff = (u > 0.66) & (v > 0.785)
    k = (v - 0.79) / 0.19 * 8
    for row in (4.35, 4.75):
        sewn = on_cuff * np.exp(-(((k - row) / 0.055) ** 2)) * smoothstep(0.32, 0.24, np.abs((u * 74) % 1 - 0.5))
        height += 0.00022 * sewn
        tone += 0.42 * sewn
    height -= on_cuff * 0.0003 * np.exp(-(((k - 2.2) / 0.16) ** 2)) + on_cuff * 0.0002 * np.exp(-(((k - 1.4) / 0.12) ** 2))

    # Spread colors past the edges of each patch, so blurring at a distance does not pick up black.
    index = distance_transform_edt(~inside, return_distances=False, return_indices=True)
    height, tone, rough = (x[index[0], index[1]] for x in (height, tone, rough))
    n = slopes(gaussian_filter(height, 0.7), scale)
    image = np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, rough, np.clip(tone, 0.02, 1)])
    # Rows run downward in the source's layout and upward in the game's.
    Image.fromarray((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(FOLDER / "glove.webp", quality=92, method=6, exact=True)
    print(f"  glove.webp: {(FOLDER / 'glove.webp').stat().st_size / 1e3:.0f} KB")
    return scale


def preview(folder):
    import build
    folder.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    glove = Glove()
    held = grip(glove)
    emit("steering_wheel", wheel.build(), wheel.ORIGIN, wheel.BASIS)
    for side in (1, -1):
        p = held.to_world(held.points) * [side, 1, 1]
        f = glove.faces if side > 0 else glove.faces[:, ::-1]
        faces = np.column_stack([f, f[:, 2]])
        emit(f"hand{side}", [Mesh("glove", p, np.zeros((len(p), 2)), faces, 180)], wheel.ORIGIN, wheel.BASIS)
    k = knob_grip(glove)
    basis = (console.GR, console.GU, console.GN)
    emit("lever", console.lever(), console.LEVER_PIVOT, basis)
    emit("hand_knob", [Mesh("glove", k.to_world(k.points), np.zeros((len(k.points), 2)), np.column_stack([glove.faces, glove.faces[:, 2]]), 180)], console.LEVER_PIVOT, basis)
    for name, (points, _, uv, faces, *_) in jacket_sleeve().items():
        emit(name, [Mesh(name, points, uv, np.column_stack([faces, faces[:, 2]]), 180)])
    build.LOOKS["glove"] = ((0.16, 0.07, 0.03), 0, 0.5)
    build.LOOKS |= {"sleeve": ((0.05, 0.055, 0.065), 0, 0.9), "sewing": ((0.5, 0.27, 0.115), 0, 0.7)}
    from mathutils import Vector
    import math
    views = {"driver": ((-0.37, -0.42, 1.115), (-0.37, 0.05, 0.80), 40), "right": ((-0.20, -0.30, 1.02), (-0.20, 0.03, 0.80), 26), "top": ((-0.10, 0.0, 1.20), (-0.20, 0.03, 0.80), 26), "knob": ((-0.33, -0.30, 1.08), (0.03, 0.07, 0.76), 26)}
    for mat in bpy.data.materials:
        color, metallic, rough = build.LOOKS.get(mat.name, ((0.3, 0.3, 0.3), 0, 0.5))
        b = mat.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value, b.inputs["Metallic"].default_value, b.inputs["Roughness"].default_value = (*color, 1), metallic, rough
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.max_bounces = 10, True, 2
    scene.render.resolution_x, scene.render.resolution_y = 640, 480
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.7, 0.8, 1, 1)
    bpy.ops.object.light_add(type="SUN", rotation=(math.radians(40), math.radians(20), math.radians(200)))
    bpy.context.object.data.energy = 3
    for name, (eye, target, fov) in views.items():
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.collection.objects.link(cam)
        cam.location = eye
        cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        cam.data.angle, cam.data.clip_start = math.radians(fov), 0.01
        scene.camera = cam
        scene.render.filepath = str(folder / f"{name}.png")
        bpy.ops.render.render(write_still=True)


def quaternion(m):
    from mathutils import Matrix
    q = Matrix(m.tolist()).to_quaternion()
    return [q.x, q.y, q.z, q.w]


def export(path):
    """A JSON header with poses and places, then plain arrays, inside gzip. Read by src/render/cockpit/hands-model.ts."""
    import gzip
    import json

    glove = Glove()
    scale = paint(glove)
    held = {"grip": grip(glove), "knob": knob_grip(glove)}
    loose = relaxed(glove)

    flat = glove.faces.ravel()
    key = np.column_stack([flat, np.round(glove.uv.reshape(-1, 2) * 1e5)]).astype(np.int64)
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    pick, uv = flat[first], glove.uv.reshape(-1, 2)[first]
    order = np.argsort(-glove.weights, 1)[:, :4]
    weight = np.take_along_axis(glove.weights, order, 1)
    weight /= weight.sum(1, keepdims=True)

    def shade(pose, fix, solids):
        points = pose.skin(glove.points, glove.weights) + fix
        return openness(points, vertex_normals(points, glove.faces), glove.faces, solids)[pick]

    nothing = np.zeros_like(glove.points)
    # The snap sits on the strap, near the little finger's side.
    back = np.flatnonzero((np.abs(glove.points[:, 1] - 0.053) < 0.004) & (np.abs(glove.points[:, 2] - 0.022) < 0.004) & (glove.normals[:, 0] > 0.5))
    snap = {"place": (glove.points[back].mean(0) + unit(glove.normals[back].mean(0)) * 0.0010).tolist(), "facing": unit(glove.normals[back].mean(0)).tolist()}
    arrays = {
        "position": glove.points[pick], "normal": glove.normals[pick], "uv": uv, "index": index.ravel().astype(np.uint16), "joint": order[pick].astype(np.uint8), "weight": weight[pick],
        "gripFix": held["grip"].fix[pick], "knobFix": held["knob"].fix[pick],
        "gripOpen": shade(held["grip"].pose, held["grip"].fix, [rim_solid(held["grip"])]), "knobOpen": shade(held["knob"].pose, held["knob"].fix, [knob_solid(held["knob"])]), "looseOpen": shade(loose, nothing, []),
    }
    for name, (points, normals, cloth, faces, open_air, bones) in jacket_sleeve().items():
        arrays |= {f"{name}Position": game(points), f"{name}Normal": game(normals), f"{name}Uv": cloth, f"{name}Index": faces.ravel().astype(np.uint16), f"{name}Open": open_air, f"{name}Bones": bones}

    c, s = np.cos(GRIP_AT), np.sin(GRIP_AT)
    rim = np.column_stack([[c, s, 0], [-s, c, 0], [0, 0, 1.0]])
    h = held["grip"]
    header = {
        "gripAt": GRIP_AT, "textureScale": scale, "snap": snap, "rest": glove.places.tolist(),
        "poses": {name: {"turns": [quaternion(m) for m in p.turns], "places": p.places.tolist()} for name, p in (("grip", h.pose), ("knob", held["knob"].pose), ("loose", loose))},
        # On the rim: axes out from the wheel, along the rim, and toward the driver, from the middle of the grip.
        "gripRoot": {"turn": quaternion(rim.T @ h.r), "place": ((h.t - wheel.rim_center(GRIP_AT)) @ rim).tolist()},
        # The arm the sleeve was draped on, in the car's frame.
        "arm": {name: game(v).tolist() for name, v in (("shoulder", clothes.SHOULDER), ("elbow", clothes.ELBOW), ("wrist", clothes.WRIST), ("thumb", clothes.FOREARM[2]), ("pole", clothes.POLE))},
        "knobRoot": {"turn": quaternion(held["knob"].r), "place": held["knob"].t.tolist()},
        "rim": {"radius": wheel.RADIUS, "flat": wheel.FLAT, "samples": [[a, *wheel.rim_center(a)[:2].tolist()] for a in np.linspace(-3, 3, 13)]},
        "arrays": {},
    }
    blob = b""
    for name, a in arrays.items():
        a = np.ascontiguousarray(a if a.dtype in (np.uint8, np.uint16) else a.astype(np.float32))
        blob += b"\0" * (-len(blob) % 4)
        header["arrays"][name] = {"type": a.dtype.name, "at": len(blob), "count": a.size}
        blob += a.tobytes()
    text = json.dumps(header).encode()
    text += b" " * (-len(text) % 4)
    path.write_bytes(gzip.compress(len(text).to_bytes(4, "little") + text + blob, 9, mtime=0))
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1e3:.0f} KB, {len(pick)} points and {len(glove.faces)} triangles a hand")


if __name__ == "__main__":
    if "--preview" in sys.argv:
        preview(Path(sys.argv[sys.argv.index("--preview") + 1]))
    else:
        export(ROOT / "models/hands.bin")
