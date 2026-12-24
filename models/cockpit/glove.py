"""Turns a plain hand into a sewn leather driving glove, and works out how it holds the wheel and the gear knob.

The hand is the right one: fingers along -Y, palm toward -X, thumb toward -Z, in meters. `Glove` gives its mesh, the
turn of every joint in each pose, and small corrections where leather presses against what it holds.
"""

import json
import struct
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

SOURCE = Path(__file__).resolve().parent / "source/generic-hand-right.glb"

WRIST, FOREARM = 0, 25
# Joints of each finger from the knuckle outward, and how thick the gloved finger is, from its core to its skin.
FINGERS = {"index": ((6, 7, 8, 9), 0.0098), "middle": ((11, 12, 13, 14), 0.0100), "ring": ((16, 17, 18, 19), 0.0095), "little": ((21, 22, 23, 24), 0.0086)}
THUMB = ((1, 2, 3, 4), 0.0118)
PALM = np.array([-1.0, 0, 0])
LEATHER = 0.0013


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def turn(axis, angle):
    """Rotation matrix about an axis."""
    x, y, z = unit(np.asarray(axis, float))
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * (k @ k)


def read_source():
    data = SOURCE.read_bytes()
    size = struct.unpack("<I", data[12:16])[0]
    head, blob = json.loads(data[20 : 20 + size]), data[20 + size + 8 :]

    def read(index):
        a = head["accessors"][index]
        view = head["bufferViews"][a["bufferView"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        columns = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        kind = {5126: "<f4", 5123: "<u2", 5121: "u1", 5125: "<u4"}[a["componentType"]]
        return np.frombuffer(blob, kind, a["count"] * columns, start).reshape(-1, columns)

    attributes = head["meshes"][0]["primitives"][0]
    where = attributes["attributes"]
    points, uv = read(where["POSITION"]).astype(float), read(where["TEXCOORD_0"]).astype(float)
    joints, weights = read(where["JOINTS_0"]).astype(int), read(where["WEIGHTS_0"]).astype(float)
    corners = read(attributes["indices"]).reshape(-1, 3).astype(int)
    binds = read(head["skins"][0]["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1)
    places = np.array([np.linalg.inv(m)[:3, 3] for m in binds])

    # One point per place, with a full row of weights. Texture coordinates stay with the corners.
    _, first, index = np.unique(points.round(6), axis=0, return_index=True, return_inverse=True)
    full = np.zeros((len(points), 26))
    np.add.at(full, (np.arange(len(points))[:, None], joints), weights)
    points, full = points[first], full[first] / full[first].sum(1, keepdims=True)
    faces, face_uv = index.ravel()[corners], uv[corners]
    # The flat end of the wrist has a patch of its own in the texture layout.
    middle = face_uv.mean(1)
    cap = (np.abs(middle - [0.235, 0.17]) < [0.08, 0.06]).all(1)
    return points, full, faces[~cap], face_uv[~cap], places


def subdivide(points, weights, faces, uv):
    """One round of Loop subdivision."""
    n = len(points)
    edges = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), 1)
    across = np.concatenate([faces[:, 2], faces[:, 0], faces[:, 1]])
    unique, index, count = np.unique(edges, axis=0, return_inverse=True, return_counts=True)
    index = index.ravel()
    far = np.zeros((len(unique), 3))
    np.add.at(far, index, points[across])
    middle = points[unique].mean(1)
    inner = count == 2
    fresh = np.where(inner[:, None], middle * 0.75 + far * 0.125, middle)

    near, around = np.zeros((n, 3)), np.zeros(n)
    for a, b in ((0, 1), (1, 0)):
        np.add.at(near, unique[:, a], points[unique[:, b]])
        np.add.at(around, unique[:, a], 1)
    beta = np.where(around > 3, 3 / (8 * np.maximum(around, 1)), 3 / 16)
    old = points * (1 - around * beta)[:, None] + near * beta[:, None]
    rim = np.unique(unique[~inner])
    old[rim] = points[rim]

    m = len(faces)
    ab, bc, ca = (n + index[k * m : (k + 1) * m] for k in range(3))
    a, b, c = faces.T
    ua, ub, uc = uv[:, 0], uv[:, 1], uv[:, 2]
    uab, ubc, uca = (ua + ub) / 2, (ub + uc) / 2, (uc + ua) / 2
    new_faces = np.concatenate([np.stack(t, 1) for t in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))])
    new_uv = np.concatenate([np.stack(t, 1) for t in ((ua, uab, uca), (uab, ub, ubc), (uca, ubc, uc), (uab, ubc, uca))])
    return np.concatenate([old, fresh]), np.concatenate([weights, weights[unique].mean(1)]), new_faces, new_uv


def vertex_normals(points, faces):
    out = np.zeros_like(points)
    n = np.cross(points[faces[:, 1]] - points[faces[:, 0]], points[faces[:, 2]] - points[faces[:, 0]])
    for k in range(3):
        np.add.at(out, faces[:, k], n)
    return unit(out)


class Pose:
    """How far each joint is turned from rest: a rotation and a new place for each."""

    def __init__(self, places):
        self.rest = places
        self.turns = np.repeat(np.eye(3)[None], 26, 0)
        self.places = places.copy()

    def chain(self, joints, turns):
        """Bends a finger: each turn acts at its joint and carries everything beyond along."""
        whole, place = np.eye(3), self.rest[joints[0]]
        for k, joint in enumerate(joints):
            if k:
                place = place + whole @ (self.rest[joint] - self.rest[joints[k - 1]])
            if k < len(turns):
                whole = whole @ turns[k]
            self.turns[joint], self.places[joint] = whole, place

    def skin(self, points, weights):
        out = np.zeros_like(points)
        for j in range(26):
            w = weights[:, j]
            use = w > 0
            out[use] += w[use, None] * ((points[use] - self.rest[j]) @ self.turns[j].T + self.places[j])
        return out


class Glove:
    def __init__(self):
        points, weights, faces, uv, places = read_source()
        self.places = np.vstack([places, places[WRIST] + [0, 0.012, 0]])
        points, weights, faces, uv = subdivide(points, weights, faces, uv)
        # Leather is thicker over the back, and rounds off thin fingertips.
        normal = vertex_normals(points, faces)
        points = points + normal * (LEATHER + 0.0005 * np.clip(normal[:, :1], 0, 1))
        self.points, self.weights, self.faces, self.uv = points, weights, faces, uv
        self.add_cuff()
        self.normals = vertex_normals(self.points, self.faces)

    def add_cuff(self):
        """Carries the open end on past the wrist, flaring a little, with a rolled hem. It follows the forearm."""
        edges = np.concatenate([self.faces[:, [0, 1]], self.faces[:, [1, 2]], self.faces[:, [2, 0]]])
        key = {(a, b) for a, b in edges.tolist()}
        follow = {b: a for a, b in key if (b, a) not in key}
        loop = [next(iter(follow))]
        while follow[loop[-1]] != loop[0]:
            loop.append(follow[loop[-1]])
        ring = self.points[loop]
        count = len(loop)
        middle = ring.mean(0)
        out = unit((ring - middle) * [1, 0, 1])
        rows = [np.array(loop)]
        steps = [(0.006, -0.0006, 0.25), (0.012, -0.0010, 0.5), (0.017, 0.0004, 0.7), (0.024, 0.0022, 0.85), (0.033, 0.0040, 1.0), (0.0345, 0.0048, 1.0), (0.0345, 0.0034, 1.0), (0.028, 0.0020, 1.0)]
        base = len(self.points)
        points, weights = [self.points], [self.weights]
        for k, (along, wide, share) in enumerate(steps):
            points.append(np.column_stack([ring[:, 0], np.full(count, middle[1]), ring[:, 2]]) + out * wide + [0, along, 0])
            w = self.weights[loop] * (1 - share)
            w[:, FOREARM] += share
            weights.append(w)
            rows.append(base + k * count + np.arange(count))
        angle = np.linspace(0, 1, count + 1)
        spot = lambda i, k: np.array([0.665 + 0.325 * angle[i], 0.79 + 0.19 * k / len(steps)])
        faces, uv = [], []
        for k in range(len(steps)):
            for i in range(count):
                j = (i + 1) % count
                a, b, c, d = rows[k][i], rows[k][j], rows[k + 1][j], rows[k + 1][i]
                pa, pb, pc, pd = spot(i, k), spot(i + 1, k), spot(i + 1, k + 1), spot(i, k + 1)
                faces += [(a, b, c), (a, c, d)]
                uv += [(pa, pb, pc), (pa, pc, pd)]
        self.points, self.weights = np.concatenate(points), np.concatenate(weights)
        self.faces, self.uv = np.concatenate([self.faces, faces]), np.concatenate([self.uv, uv])
        # The walk above follows the open edge one way around. Make the new faces look outward.
        new = np.arange(len(self.faces) - len(faces), len(self.faces))
        f = self.points[self.faces[new[: count * 2]]]
        n = np.cross(f[:, 1] - f[:, 0], f[:, 2] - f[:, 0])
        if (n * (f.mean(1) - middle) * [1, 0, 1]).sum() < 0:
            self.faces[new], self.uv[new] = self.faces[new][:, ::-1], self.uv[new][:, ::-1]

    # ------------------------------------------------------------- holding

    def bend(self, pose, joints, angles, spread=0.0):
        """Curls a finger by one angle per joint, toward the palm. `spread` swings it sideways at the knuckle."""
        p = self.places
        ahead = unit(p[joints[3]] - p[joints[0]])
        hinge = unit(np.cross(ahead, PALM))
        side = unit(np.cross(hinge, ahead))
        turns = [turn(side, spread) @ turn(hinge, angles[0]), turn(hinge, angles[1]), turn(hinge, angles[2])]
        pose.chain(joints, turns)

    def bend_thumb(self, pose, angles):
        """Swing across the palm, swing toward it, roll, then curl the two outer joints."""
        joints, _ = THUMB
        p = self.places
        ahead = unit(p[joints[3]] - p[joints[1]])
        hinge = unit(np.cross(ahead, [0.35, -0.55, -0.35]))
        hinge = unit(np.cross(ahead, unit(np.cross(PALM + [0, -0.6, 0], ahead))))
        across, toward, roll, first, second = angles
        base = turn([0, 0, 1], -across) @ turn([1, 0, 0], toward) @ turn(ahead, roll)
        pose.chain(joints, [base, turn(hinge, first), turn(hinge, second)])

    def hold(self, distance, thumb_goal, snug=0.0, thumb_start=(0.2, 0.0, 0.0, 0.2, 0.2), limits=1.0):
        """Finds the finger bends that lay every phalanx on a shape. `distance` gives how far points are from its skin."""
        pose = Pose(self.places)

        def along(joints, reach=0.009):
            """Points on the core of a finger, a little past its last joint."""
            q = pose.places[list(joints)]
            tip = q[3] + unit(q[3] - q[2]) * 0.0
            t = np.array([0.35, 0.7, 1.0])[:, None]
            return np.concatenate([q[0] + (q[1] - q[0]) * t, q[1] + (q[2] - q[1]) * t, q[2] + (tip - q[2]) * t])

        for name, (joints, thick) in FINGERS.items():
            def cost(a):
                self.bend(pose, joints, a[:3], a[3])
                gap = distance(along(joints)) - thick - snug
                return np.concatenate([np.where(gap < 0, gap * 3, gap) * 100, [(a[2] - 0.62 * a[1]) * 0.35, a[3] * 1.2, a[0] * 0.02]])
            best = least_squares(cost, [0.7, 0.9, 0.5, 0.0], bounds=([-0.2, 0, 0, -0.16], [1.55 * limits, 1.85, 1.3, 0.16]))
            self.bend(pose, joints, best.x[:3], best.x[3])
        joints, thick = THUMB

        def cost(a):
            self.bend_thumb(pose, a)
            gap = distance(along(joints)[3:]) - thick - snug
            return np.concatenate([np.where(gap < 0, gap * 3, gap) * 100, (pose.places[joints[3]] - thumb_goal) * 45, np.array(a) * [0.05, 0.05, 0.25, 0.12, 0.12]])

        best = least_squares(cost, thumb_start, bounds=([-0.9, -0.9, -0.6, -0.35, -0.25], [1.2, 0.9, 0.6, 0.9, 1.2]))
        self.bend_thumb(pose, best.x)
        return pose

    def press(self, posed, distance, depth=0.0004):
        """Leather gives where it is pressed: points that ended up inside the shape move to its skin, neighbors follow."""
        d = distance(posed)
        inside = d < depth
        e = 1e-4
        slope = np.stack([distance(posed + np.eye(3)[k] * e) - distance(posed - np.eye(3)[k] * e) for k in range(3)], -1)
        move = np.where(inside[:, None], unit(slope) * (depth - d)[:, None], 0)
        edges = np.unique(np.sort(np.concatenate([self.faces[:, [0, 1]], self.faces[:, [1, 2]], self.faces[:, [2, 0]]]), 1), axis=0)
        for _ in range(5):
            total, count = np.zeros_like(move), np.zeros(len(move))
            for a, b in ((0, 1), (1, 0)):
                np.add.at(total, edges[:, a], move[edges[:, b]])
                np.add.at(count, edges[:, a], 1)
            soft = total / np.maximum(count, 1)[:, None]
            move = np.where(inside[:, None], move, soft * 0.72)
        return move


def frame_of(points, faces):
    return vertex_normals(points, faces)
