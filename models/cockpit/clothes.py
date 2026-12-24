"""The driver's clothes, as cloth falling onto a body in driving position.

    python models/cockpit/clothes.py [torso|sleeve|leg_left|leg_right]

Writes models/cockpit/source/clothes_*.npz: grids of points where the cloth came to rest. hands.py turns the sleeve into
both arms, driver.py the others into the rest of the driver. Takes two or three minutes for each, so it only runs when
the clothes or the driver's pose change. Axes are Blender's, as in kit.py.
"""

import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable

import numpy as np
from scipy.interpolate import PchipInterpolator

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kit import smooth_path, unit

SOURCE = Path(__file__).resolve().parent / "source"
SEAT_X = -0.37

# The right arm with both hands on the wheel, as src/render/cockpit/hands-view.ts works it out. `FOREARM` and `UPPER_ARM`
# are frames: across, along the arm toward the shoulder, and toward the thumb.
SHOULDER = np.array([-0.17, -0.55, 0.90])
ELBOW = np.array([-0.127206, -0.282808, 0.770474])
WRIST = np.array([-0.184002, -0.031995, 0.845911])
# Which way the elbow drops.
POLE = np.array([0.5, -0.1, -1.0])
FOREARM = np.array([[-0.370442, -0.343458, 0.863024], [0.211926, -0.935871, -0.281483], [0.904356, 0.078624, 0.419473]])
UPPER_ARM = np.array([[-0.230142, 0.454103, 0.860712], [-0.142645, -0.890642, 0.431752], [0.962646, -0.023412, 0.269749]])

# The sleeve ends in a stiff band this many rows long.
CUFF_ROWS = 8

# From the collar down: height, middle, half width, depth ahead of and behind the middle, how much the back rides up,
# how far the sides hang, and how square the outline is.
RINGS = np.array([
    (0.992, -0.572, 0.068, 0.058, 0.062, 0.50, 0.000, 1.00),
    (0.986, -0.576, 0.088, 0.066, 0.080, 0.42, 0.001, 0.98),
    (0.976, -0.580, 0.130, 0.076, 0.102, 0.28, 0.003, 0.92),
    (0.961, -0.583, 0.165, 0.087, 0.120, 0.16, 0.005, 0.86),
    (0.937, -0.586, 0.183, 0.099, 0.132, 0.10, 0.005, 0.80),
    (0.900, -0.590, 0.187, 0.110, 0.140, 0.05, 0.0, 0.78),
    (0.850, -0.596, 0.182, 0.119, 0.143, 0.02, 0.0, 0.80),
    (0.790, -0.600, 0.180, 0.122, 0.140, 0.0, 0.0, 0.82),
    (0.730, -0.599, 0.174, 0.124, 0.134, -0.02, 0.0, 0.85),
    (0.675, -0.596, 0.176, 0.134, 0.127, -0.05, 0.0, 0.86),
    (0.634, -0.592, 0.184, 0.144, 0.121, -0.10, 0.010, 0.86),
    (0.600, -0.590, 0.187, 0.147, 0.119, -0.10, 0.016, 0.86),
])


def body(u, v, grow=0.0):
    """Points on the driver's trunk: `u` from the collar down to the lap, `v` around it from the spine over the right."""
    around = np.asarray(v) * 2 * np.pi
    s, c = np.sin(around), -np.cos(around)
    rows = []
    for z, y, wide, front, back, tilt, hang, square in RINGS:
        x = wide * np.sign(s) * np.abs(s) ** square
        deep = np.where(c > 0, front, back) * np.sign(c) * np.abs(c) ** square
        rows.append(np.stack([SEAT_X + x, y + deep, z - tilt * deep - hang * (np.abs(x) / wide) ** 2], -1))
    rows = np.array(rows)
    at = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(rows, axis=0), axis=-1).mean(1))])
    points = PchipInterpolator(at / at[-1], rows, axis=0)(np.asarray(u))
    if grow:
        points = points + normals(points) * grow
    return points


def normals(grid):
    """Outward normals of a tube given as rows of points around it, whose first and last columns are the same."""
    down = np.gradient(grid, axis=0)
    ring = np.concatenate([grid[:, -2:-1], grid, grid[:, 1:2]], 1)
    across = ring[:, 2:] - ring[:, :-2]
    n = unit(np.cross(down, across))
    middle = grid.mean(1, keepdims=True)
    return n if ((grid - middle) * n).sum() > 0 else -n


def add(name, grid):
    """A tube as a Blender mesh, joined where it meets itself."""
    rows, cols = grid.shape[0], grid.shape[1] - 1
    index = np.arange(rows * cols).reshape(rows, cols)
    turned = np.roll(index, -1, 1)
    faces = np.stack([index[:-1], turned[:-1], turned[1:], index[1:]], -1).reshape(-1, 4)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(grid[:, :-1].reshape(-1, 3).tolist(), [], faces.tolist())
    n = normals(grid)[:, :-1].reshape(-1, 3)
    mesh.update()
    if sum(p.normal.dot(n[p.vertices[0]]) for p in mesh.polygons) < 0:
        mesh.flip_normals()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def drape(cloth, solid, pinned, extra, frames, stiff=1.0, wrinkle=4.0, cut=None):
    """Lets a tube of cloth settle on a solid one. `pinned` points stay put. `extra` is how much longer than its place the
    cloth is, point by point: what does not fit has to fold. `cut` is the shape it was sewn in, if not the same."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    skin = add("skin", solid)
    skin.modifiers.new("hit", "COLLISION")
    skin.collision.thickness_outer = 0.0025
    skin.collision.cloth_friction = 12
    sheet = add("cloth", cloth)
    hold, give = sheet.vertex_groups.new(name="pin"), sheet.vertex_groups.new(name="extra")
    for i, (p, e) in enumerate(zip(pinned[:, :-1].ravel(), (extra / extra.max())[:, :-1].ravel())):
        if p > 0:
            hold.add([i], float(p), "REPLACE")
        give.add([i], float(e), "REPLACE")
    sim = sheet.modifiers.new("cloth", "CLOTH")
    s = sim.settings
    s.quality, s.mass, s.air_damping = 12, 0.25, 1.2
    s.tension_stiffness = s.compression_stiffness = 30 * stiff
    s.shear_stiffness, s.bending_stiffness = 12 * stiff, wrinkle
    s.tension_damping = s.compression_damping = s.shear_damping = 8
    s.vertex_group_mass = "pin"
    s.pin_stiffness = 1
    s.vertex_group_shrink = "extra"
    s.shrink_min, s.shrink_max = 0, -float(extra.max())
    hit = sim.collision_settings
    hit.collision_quality, hit.distance_min = 3, 0.0025
    hit.use_self_collision, hit.self_distance_min = True, 0.0025
    sim.point_cache.frame_end = frames
    if cut is not None:
        sheet.shape_key_add(name="worn")
        sewn = sheet.shape_key_add(name="cut")
        sewn.data.foreach_set("co", cut[:, :-1].reshape(-1))
        sewn.value = 0  # only a yardstick, never worn
        s.rest_shape_key = sewn
    scene = bpy.context.scene
    for f in range(1, frames + 1):
        scene.frame_set(f)
    result = sheet.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    points = np.zeros(len(result.vertices) * 3)
    result.vertices.foreach_get("co", points)
    points = points.reshape(cloth.shape[0], cloth.shape[1] - 1, 3)
    return np.concatenate([points, points[:, :1]], 1)


def torso(rows=76, columns=112, frames=50):
    u, v = np.linspace(0, 1, rows), np.linspace(0, 1, columns + 1)
    solid = body(np.linspace(0, 1, 60), np.linspace(0, 1, 91))
    cloth = body(u, v, 0.006)
    pin = np.zeros((rows, columns + 1))
    pin[:1] = pin[-2:] = 1
    for side in (-1, 1):
        joint = np.array([SEAT_X + side * (SHOULDER[0] - SEAT_X), SHOULDER[1], SHOULDER[2]])
        pin[np.linalg.norm(cloth - joint, axis=-1) < 0.052] = 1
    # Sitting folds the lower half: it was sewn longer than the way from the chest to the lap.
    longer = 0.01 + 0.13 * np.clip(u * 1.8 - 0.55, 0, 1)
    step = np.linalg.norm(np.diff(cloth, axis=0), axis=-1).mean(1)
    cut = cloth.copy()
    cut[1:, :, 2] -= np.cumsum(step * longer[1:])[:, None]
    points = drape(cloth, solid, pin, np.full(pin.shape, 0.015), frames, stiff=6.0, wrinkle=4.0, cut=cut)
    np.savez_compressed(SOURCE / "clothes_torso.npz", points=points.astype(np.float32))
    print("torso", points.shape, "moved", np.linalg.norm(points - cloth, axis=-1).mean().round(4))


def tube(path, thumbward, sizes, columns, straighten=0.0, longer=None):
    """Rings around a path. `sizes` are (share of the way, half width, half height), the height toward `thumbward`.
    `straighten` takes that share of the bends out, and `longer` stretches it by a share at each point of the way."""
    t = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    t /= t[-1]
    p, along = path, unit(np.gradient(path, axis=0))
    if straighten:
        along = unit(along * (1 - straighten) + unit(p[-1] - p[0]) * straighten)
        step = (np.linalg.norm(np.diff(p, axis=0), axis=1) * (1 + longer(t[1:])))[:, None]
        p = p[0] + np.concatenate([[[0, 0, 0]], np.cumsum((along[1:] + along[:-1]) / 2 * step, 0)])
    thumb = thumbward(t)
    thumb = unit(thumb - (thumb * along).sum(-1, keepdims=True) * along)
    across = np.cross(along, thumb)
    r = np.asarray(sizes, float)
    wide, tall = (PchipInterpolator(r[:, 0], r[:, k])(t)[:, None, None] for k in (1, 2))
    a = np.linspace(0, 2 * np.pi, columns + 1)
    ring = lambda k, w, h: across[k] * np.cos(a)[:, None] * w + thumb[k] * np.sin(a)[:, None] * h
    return np.array([p[k] + ring(k, wide[k, 0], tall[k, 0]) for k in range(len(p))]), along[-1], ring(-1, wide[-1, 0], tall[-1, 0])


def arm(sizes, count, columns, **how):
    """A tube along the bent right arm, from the wrist to a round end just past the shoulder."""
    path = np.array([WRIST + (WRIST - ELBOW) * -0.112, WRIST * 0.62 + ELBOW * 0.38, WRIST * 0.22 + ELBOW * 0.78, ELBOW + (SHOULDER - ELBOW) * 0.16 + (WRIST - ELBOW) * 0.02, ELBOW * 0.55 + SHOULDER * 0.45, SHOULDER * 0.85 + ELBOW * 0.15, SHOULDER])

    def thumbward(t):
        # The forearm's frame turns into the upper arm's at the elbow.
        turn = np.clip((t - 0.25) / 0.45, 0, 1)
        turn = (turn * turn * (3 - 2 * turn))[:, None]
        return FOREARM[2] * (1 - turn) + UPPER_ARM[2] * turn

    rings, along, last = tube(smooth_path(path, count=count), thumbward, sizes, columns, **how)
    size = np.linalg.norm(last, axis=1).mean() * 0.92
    middle = rings[-1] - last
    end = [middle + along * np.sin(q) * size + last * max(np.cos(q), 0.02) for q in np.linspace(0, np.pi / 2, 9)[1:]]
    return np.concatenate([rings, np.array(end)]), len(rings)


# From hip to ankle, beside the middle of the seat. The left foot is on the rest beside the clutch, the right one on the
# throttle.
LEGS = {
    "leg_left": ((-0.115, -0.66, 0.485), (-0.120, -0.42, 0.535), (-0.128, -0.16, 0.590), (-0.128, -0.045, 0.588), (-0.122, 0.040, 0.545), (-0.112, 0.200, 0.440), (-0.100, 0.400, 0.345)),
    "leg_right": ((0.100, -0.66, 0.485), (0.104, -0.42, 0.532), (0.112, -0.16, 0.578), (0.114, -0.045, 0.574), (0.112, 0.040, 0.530), (0.110, 0.200, 0.425), (0.108, 0.400, 0.330)),
}


def leg(name, count=124, columns=54, frames=60):
    path = smooth_path(np.array(LEGS[name]) + [SEAT_X, 0, 0], count=count)
    up = lambda t: np.repeat([[0, 0, 1.0]], len(t), 0)
    size = np.array([(0, 0.092, 0.080), (0.16, 0.090, 0.080), (0.32, 0.081, 0.075), (0.48, 0.074, 0.072), (0.58, 0.070, 0.069), (0.74, 0.062, 0.063), (0.88, 0.058, 0.059), (1, 0.057, 0.056)])
    solid, *_ = tube(path[::2], up, size - [0, 0.013, 0.012], 40)
    cloth, *_ = tube(path, up, size, columns)
    # Jeans are sewn straight. Sitting folds them at the hip and behind the knee, and they pile up a little on the shoe.
    cut, *_ = tube(path, up, size, columns, straighten=0.45, longer=lambda t: 0.03 + 0.09 * np.exp(-(((t - 0.10) / 0.10) ** 2)) + 0.12 * np.exp(-(((t - 0.52) / 0.11) ** 2)) + 0.12 * np.exp(-(((t - 0.92) / 0.09) ** 2)))
    pin = np.zeros((count, columns + 1))
    pin[:2] = pin[-3:] = 1
    points = drape(cloth, solid, pin, np.full(pin.shape, 0.010), frames, stiff=6.0, wrinkle=1.8, cut=cut)
    np.savez_compressed(SOURCE / f"clothes_{name}.npz", points=points.astype(np.float32))
    print(name, points.shape, "moved", np.linalg.norm(points - cloth, axis=-1).mean().round(4))


def sleeve(count=112, columns=52, frames=60):
    solid, _ = arm([(0, 0.031, 0.026), (0.2, 0.038, 0.035), (0.42, 0.042, 0.042), (0.55, 0.044, 0.045), (0.75, 0.050, 0.052), (1, 0.054, 0.056)], 60, 40)
    size = [(0, 0.0395, 0.0345), (0.06, 0.0405, 0.036), (0.25, 0.0480, 0.0460), (0.50, 0.0570, 0.0580), (0.75, 0.0610, 0.0640), (1, 0.0635, 0.0690)]
    cloth, tube = arm(size, count, columns)
    # Sewn straighter than the arm bends, and long: it bunches in the crook of the elbow and above the cuff.
    cut, _ = arm(size, count, columns, straighten=0.5, longer=lambda t: 0.06 + 0.13 * np.exp(-(((t - 0.46) / 0.13) ** 2)) + 0.14 * np.exp(-(((t - 0.17) / 0.08) ** 2)))
    rows = len(cloth)
    pin = np.zeros((rows, columns + 1))
    pin[:CUFF_ROWS] = pin[tube - 2:] = 1
    points = drape(cloth, solid, pin, np.full(pin.shape, 0.012), frames, stiff=6.0, wrinkle=1.2, cut=cut)
    np.savez_compressed(SOURCE / "clothes_sleeve.npz", points=points.astype(np.float32), tube=tube)
    print("sleeve", points.shape, "moved", np.linalg.norm(points - cloth, axis=-1).mean().round(4))


if __name__ == "__main__":
    for part in sys.argv[1:] or ("torso", "sleeve", *LEGS):
        leg(part) if part in LEGS else {"torso": torso, "sleeve": sleeve}[part]()
