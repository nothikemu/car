"""The rest of the driver, for anyone who looks down or over a shoulder: a jacket under a seat belt, legs in jeans, and
shoes on the pedals. The arms are in hands.py, and clothes.py works out how the cloth falls."""

import numpy as np

import clothes
from kit import frame, grid, rounded_rect, slab, smooth_path, stitches, sweep, unit

SEAT_X = -0.37
# Middle and half sizes of the head, which only throws a shadow.
HEAD = np.array([-0.37, -0.555, 1.105]), np.array([0.080, 0.100, 0.118])

# The neck leans forward a little.
NECKWARD = unit([0, 0.22, 1])


def shoe(ankle, toe):
    """A driving shoe from heel to toe: leather upper, rubber sole."""
    ankle, toe = np.asarray(ankle, float), np.asarray(toe, float)
    ahead = unit(toe - ankle)
    side = unit(np.cross(ahead, [0, 0, 1.0]))
    up = np.cross(side, ahead)
    length = np.linalg.norm(toe - ankle)
    # Along the foot: share of the length, half width, height of the top, and how pointed the top is.
    shape = ((-0.22, 0.020, 0.040), (-0.16, 0.030, 0.066), (0.0, 0.034, 0.082), (0.16, 0.035, 0.078), (0.34, 0.039, 0.062), (0.55, 0.046, 0.050), (0.74, 0.048, 0.042), (0.90, 0.040, 0.034), (0.98, 0.024, 0.024), (1.01, 0.006, 0.012))
    a = np.linspace(0, np.pi, 17)
    rows, sole = [], []
    for k, wide, top in shape:
        center = ankle + ahead * length * k
        rows.append([center + side * np.cos(b) * wide + up * np.sin(b) ** 0.85 * top for b in a])
        sole.append((center, wide))
    rows = np.array(rows)
    uv = np.stack(np.meshgrid(np.linspace(0, 0.16, 17), np.linspace(0, length * 1.2, len(shape))), -1)
    parts = [grid("leather_black", rows, uv, sharp=70)]
    left = [c - side * w for c, w in sole]
    right = [c + side * w for c, w in sole][::-1]
    edge = smooth_path(np.array(left + right) - up * 0.004, step=0.008, closed=True)
    parts.append(sweep("rubber", edge, rounded_rect(0.007, 0.016, 0.003, 3), side=up, closed_path=True))
    welt = edge + up * 0.0105
    parts.append(stitches("thread", welt, np.tile(up, (len(welt), 1)), plain=True))
    # Laces across the instep.
    for k in (0.22, 0.29, 0.36, 0.43):
        height, wide = np.interp(k, [s[0] for s in shape], [s[2] for s in shape]), 0.017
        middle = ankle + ahead * length * k + up * (height + 0.0015)
        tie = np.array([middle - side * wide - up * 0.004, middle - side * wide * 0.4 + up * 0.0005, middle + side * wide * 0.4 + up * 0.0005, middle + side * wide - up * 0.004])
        parts.append(sweep("thread_dark", smooth_path(tie, count=8), rounded_rect(0.0055, 0.0018, 0.0008, 2)))
    return [p for p in parts]


def trousers(name, inner):
    """A leg of the jeans as clothes.py left it, with the seam along its inside. `inner` is that seam's column."""
    points = np.load(clothes.SOURCE / f"clothes_{name}.npz")["points"].astype(float)
    n = clothes.normals(points)
    # The seam is folded over itself and sewn down twice, which makes it stand up a little.
    lift = np.zeros(points.shape[:2])
    lift[:, inner] = lift[:, inner + 1] = 0.0010
    lift[:, inner - 1] = -0.0006
    points = points + n * lift[..., None]
    around = np.linspace(0, 1, points.shape[1]) * 0.44
    down = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=-1).mean(1))])
    parts = [grid("denim", points, np.stack(np.broadcast_arrays(around[None], down[:, None]), -1), sharp=80)]
    for c, share in ((inner, 0.12), (inner, 0.88)):
        line = points[:, c] * (1 - share) + points[:, c + 1] * share + n[:, c] * 0.0002
        parts.append(stitches("jacket_thread", line, n[:, c], pitch=0.0040, length=0.0030, plain=True, sink=0.0003))
    return parts


# Under the ankle and at the tip of each shoe, beside the middle of the seat: left foot on the rest beside the clutch, right
# foot on the throttle. src/render/cockpit/feet.ts moves them from there.
SHOES = {"leg_left": ((-0.190, 0.435, 0.290), (-0.200, 0.640, 0.362)), "leg_right": ((0.108, 0.435, 0.272), (0.108, 0.650, 0.365))}


def legs():
    """Both legs, each a part of its own that the game can move."""
    offset = np.array([SEAT_X, 0, 0])
    seams = {"leg_left": 3, "leg_right": 23}
    return {name: trousers(name, seams[name]) + shoe(np.array(ankle) + offset, np.array(toe) + offset) for name, (ankle, toe) in SHOES.items()}


def build():
    return belted()


def mat():
    """A floor mat with a bound edge under the driver's feet."""
    ring = rounded_rect(0.43, 0.60, 0.045, 7)
    middle = np.array([SEAT_X, 0.24, 0.2380])
    up = unit([0, 0.010, 1])
    r, a = np.array([1.0, 0, 0]), unit(np.cross(up, [1.0, 0, 0]))
    parts = [slab("carpet", ring, 0.006, bevel=0.001).moved(middle, r, a, up)]
    edge = middle + ring[:, :1] * r + ring[:, 1:] * a
    parts.append(sweep("leather_black", edge, rounded_rect(0.018, 0.009, 0.004, 4), side=up, closed_path=True))
    line = smooth_path(middle + (ring * [0.968, 0.977])[:, :1] * r + (ring * [0.968, 0.977])[:, 1:] * a + up * 0.0046, step=0.01, closed=True)
    parts.append(stitches("thread", line, np.tile(up, (len(line), 1)), plain=True))
    return parts


# ----------------------------------------------------------------- the jacket, and the belt over it


def closed(points, *more):
    """Repeats the first of a ring's points at its end, for each array given."""
    return [np.concatenate([p, p[:1]]) for p in (points, *more)]


def contour(field, level):
    """Longest line through a grid along which `field` has the value `level`, as (row, column) positions."""
    rows, cols = field.shape
    links = {}
    for i in range(rows - 1):
        for j in range(cols - 1):
            corners = ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))
            cuts = []
            for (a, b), (c, d) in zip(corners, corners[1:] + corners[:1]):
                p, q = field[a, b] - level, field[c, d] - level
                if (p < 0) != (q < 0):
                    t = p / (p - q)
                    cuts.append((round(a + (c - a) * t, 5), round(b + (d - b) * t, 5)))
            for a, b in zip(cuts[::2], cuts[1::2]):
                links.setdefault(a, []).append(b)
                links.setdefault(b, []).append(a)
    best = []
    seen = set()
    for start in sorted(links, key=lambda k: len(links[k])):
        line, at = [], start
        while at is not None and at not in seen:
            seen.add(at)
            line.append(at)
            at = next((k for k in links[at] if k not in seen), None)
        if len(line) > len(best):
            best = line
    return np.array(best)


def look_up(grid, at):
    """Values of a grid of vectors at fractional (row, column) positions."""
    i, j = np.floor(at[:, 0]).astype(int), np.floor(at[:, 1]).astype(int)
    i, j = np.minimum(i, grid.shape[0] - 2), np.minimum(j, grid.shape[1] - 2)
    a, b = (at[:, 0] - i)[:, None], (at[:, 1] - j)[:, None]
    return (grid[i, j] * (1 - a) + grid[i + 1, j] * a) * (1 - b) + (grid[i, j + 1] * (1 - a) + grid[i + 1, j + 1] * a) * b


class Trunk:
    """The driver's body under the jacket, as a cloud of points to measure heights from."""

    def __init__(self):
        from scipy.spatial import cKDTree
        skin = clothes.body(np.linspace(0, 1, 320), np.linspace(0, 1, 481))
        self.points, self.normals = skin.reshape(-1, 3), clothes.normals(skin).reshape(-1, 3)
        self.tree = cKDTree(self.points)

    def under(self, p):
        """Height of points above the skin, and which way is up there."""
        near = self.tree.query(p)[1]
        n = self.normals[near]
        return ((p - self.points[near]) * n).sum(-1), n

    def strap(self, path, height, touching, start, end):
        """A taut strap along `path`: laid on the body between the shares of its way in `touching`, free elsewhere. Its
        flat side faces along `start` and `end` where it is held."""
        p = smooth_path(path, step=0.006)
        t = np.linspace(0, 1, len(p))
        on = np.clip(np.minimum((t - touching[0]) / 0.08, (touching[1] - t) / 0.05), 0, 1)[:, None]
        on = on * on * (3 - 2 * on)
        for _ in range(14):
            h, n = self.under(p)
            # Where it hangs free it may be higher, but never lower.
            gap = (height - h)[:, None]
            p = p + n * (gap * on + np.maximum(gap, 0) * (1 - on))
            p[1:-1] = p[1:-1] * 0.4 + (p[:-2] + p[2:]) * 0.3
        _, n = self.under(p)
        held = np.where((t < 0.5)[:, None], unit(start), unit(end))
        n = unit(n * on + held * (1 - on))
        for _ in range(30):
            n[1:-1] = unit(n[1:-1] * 0.4 + (n[:-2] + n[2:]) * 0.3)
        return p, n


def side(points):
    """The same place on the driver's other side."""
    return np.asarray(points) * [-1, 1, 1] + [2 * SEAT_X, 0, 0]


# Where the belt's tongue sits in its buckle, which leans toward the driver, and which way its flat side faces.
BUCKLE, TOWARD = np.array([-0.118, -0.470, 0.606]), unit([-0.80, 0.02, 0.60])
FLAT = unit(np.cross([0, 1.0, 0], TOWARD))


def straps():
    """The way of the belt: from the guide on the door pillar over the left shoulder to the right hip, and from there
    across the lap."""
    trunk = Trunk()
    over = [(-0.616, -0.724, 1.074), (-0.550, -0.668, 1.022), (-0.492, -0.596, 0.985), (-0.462, -0.512, 0.930), (-0.410, -0.475, 0.850), (-0.335, -0.470, 0.765), (-0.262, -0.468, 0.700), (-0.205, -0.474, 0.660), BUCKLE + TOWARD * 0.030 + FLAT * 0.004, BUCKLE + FLAT * 0.0016]
    lap = [BUCKLE - FLAT * 0.0016, BUCKLE + TOWARD * 0.030 - FLAT * 0.004, (-0.190, -0.474, 0.640), (-0.265, -0.446, 0.634), (-0.370, -0.436, 0.634), (-0.485, -0.446, 0.630), (-0.566, -0.505, 0.606), (-0.632, -0.590, 0.500), (-0.655, -0.640, 0.400)]
    return [trunk.strap(over, 0.0066, (0.215, 0.84), (0.42, 0.36, 0.84), FLAT), trunk.strap(lap, 0.0066, (0.03, 0.70), FLAT, (-0.9, 0.2, 0.3))]


def tighten(cloth):
    """Smooths the cloth between collar and shoulders: ripples there are finer than the simulation's grid can hold."""
    tight = np.clip((32 - np.arange(len(cloth))) / 10, 0, 1)[1:-1, None, None]
    for _ in range(5):
        ring = np.concatenate([cloth[:, -2:-1], cloth, cloth[:, 1:2]], 1)
        calm = (cloth[:-2] + cloth[2:] + ring[1:-1, :-2] + ring[1:-1, 2:]) / 4
        cloth[1:-1] += (calm - cloth[1:-1]) * 0.6 * tight
    return cloth


def press(cloth, belt):
    """Presses the cloth flat under the straps. It swells up again beside them."""
    from scipy.spatial import cKDTree
    points = cloth.reshape(-1, 3)
    for p, up in belt:
        k = cKDTree(p).query(points)[1]
        ahead, up = unit(np.gradient(p, axis=0))[k], up[k]
        away = points - p[k]
        across, high = np.abs((away * np.cross(up, ahead)).sum(-1)), (away * up).sum(-1)
        under = (np.abs((away * ahead).sum(-1)) < 0.012) & (across < 0.075) & (np.abs(high) < 0.04)
        room = -0.0016 + np.clip(across - 0.0240, 0, None) ** 1.5 * 6.5
        points = points - up * (np.clip(high - room, 0, None) * under)[:, None]
    return points.reshape(cloth.shape)


def to_sleeve(cloth, right):
    """How far each point of the trunk's cloth is outside the sleeve on one side, up to 5 cm."""
    from scipy.spatial import cKDTree
    arm = np.load(clothes.SOURCE / "clothes_sleeve.npz")["points"].astype(float)
    p, m = arm.reshape(-1, 3), clothes.normals(arm).reshape(-1, 3)
    if not right:
        p, m = side(p), m * [-1, 1, 1]
    points = cloth.reshape(-1, 3)
    far, k = cKDTree(p).query(points)
    gap = ((points - p[k]) * m[k]).sum(-1)
    return np.where((far < 0.05) | (gap < 0), gap, 0.05).reshape(cloth.shape[:2])


def jacket(belt):
    """The jacket's trunk under the belt, with its seams. Returns the parts, and where the collar goes: the neckline and
    which way is out from it."""
    cloth = press(tighten(np.load(clothes.SOURCE / "clothes_torso.npz")["points"].astype(float)), belt)
    rows, cols = cloth.shape[:2]
    n = clothes.normals(cloth)

    # The sleeves are set in: the cloth dips where it meets them. A seam runs to each from the collar.
    gaps = [to_sleeve(cloth, right) for right in (True, False)]
    dip = 0.0030 * np.exp(-((np.clip(np.minimum(*gaps), 0, None) / 0.0055) ** 2))
    seams = [round((cols - 1) * v) for v in (0.235, 0.765)]
    for c, gap in zip(seams, gaps):
        end = int(np.argmax(gap[:, c] < 0.004))
        dip[1:end, c] = np.maximum(dip[1:end, c], 0.0011)
    cloth = cloth - n * dip[..., None]

    around = np.linspace(0, 1, cols) * np.linalg.norm(np.diff(cloth, axis=1), axis=-1).sum(1).mean()
    down = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(cloth, axis=0), axis=-1).mean(1))])
    # Turned in at the hem.
    middle = cloth[-1].mean(0)
    hem = np.array([middle + (cloth[-1] - middle) * k + [0, 0, z] for k, z in ((0.99, -0.0015), (0.97, 0.0), (0.93, 0.012))])
    uv = np.stack(np.broadcast_arrays(around[None], np.concatenate([down, down[-1] + np.array([0.002, 0.006, 0.018])])[:, None]), -1)
    parts = [grid("jacket", np.concatenate([cloth, hem]), uv, sharp=80)]

    # Thread on both sides of each shoulder seam, and around the top of each armhole.
    for c, gap in zip(seams, gaps):
        end = int(np.argmax(gap[:, c] < 0.007))
        line, up = cloth[1:end, c] + n[1:end, c] * 0.0010, n[1:end, c]
        across = unit(np.cross(up, np.gradient(line, axis=0)))
        parts += [stitches("jacket_thread", line + across * d, up, plain=True, sink=0.0004) for d in (-0.0034, 0.0034)]
        at = contour(gap[: int(rows * 0.6)], 0.0085)
        at = np.stack([np.convolve(np.pad(at[:, k], 3, mode="edge"), np.ones(7) / 7, "valid") for k in (0, 1)], -1)
        parts.append(stitches("jacket_thread", look_up(cloth, at), look_up(n, at), plain=True, sink=0.0003))
    return parts, cloth[0, :-1], unit(n[0, :-1] * [1, 1, 0.15])


def collar(base, out):
    """A stand-up collar folded from two layers, around the neckline `base`."""
    count = len(base)
    turn = np.linspace(0, 2 * np.pi, count, endpoint=False)
    wave = 0.0012 * np.sin(turn * 3 + 0.6) + 0.0008 * np.sin(turn * 5 + 2.0)
    ring = lambda h, o: base + NECKWARD * (h + wave * np.clip(h / 0.02, 0, 1))[:, None] + out * (o + wave * 1.4)[:, None]
    # Height above the neckline and distance out from it: up the outside, over the fold, and down the inside.
    outline = np.array(((-0.0060, 0.0012), (0.0030, 0.0042), (0.0120, 0.0056), (0.0240, 0.0064), (0.0340, 0.0064), (0.0385, 0.0050), (0.0398, 0.0022), (0.0385, -0.0006), (0.0320, -0.0016), (0.0150, -0.0022), (-0.0040, -0.0022)))
    rings = np.array([closed(ring(np.full(count, h), np.full(count, o)))[0] for h, o in outline])
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(outline, axis=0), axis=1))])
    parts = [grid("jacket", rings, np.stack(np.broadcast_arrays(np.linspace(0, 1, count + 1)[None] * 0.42, length[:, None]), -1), sharp=80)]
    for h, o in ((0.0060, 0.0052), (0.0330, 0.0068)):
        parts.append(stitches("jacket_thread", *closed(ring(np.full(count, h), np.full(count, o)), out), plain=True, sink=0.0003))
    return parts


def rollneck(base):
    """The rolled neck of a ribbed sweater inside the collar, closed at the bottom since there is nobody in it."""
    center, cols = base.mean(0), len(base) + 1
    outline = ((-0.004, 0.90), (0.020, 0.88), (0.036, 0.87), (0.046, 0.885), (0.053, 0.89), (0.057, 0.865), (0.055, 0.83), (0.044, 0.81), (0.030, 0.79), (0.030, 0.40), (0.030, 0.02))
    neck = [closed(center + (base - center) * k + NECKWARD * h)[0] for h, k in outline]
    fine = np.linspace(0, 1, cols * 3)
    neck = np.stack([[np.interp(fine, np.linspace(0, 1, cols), row[:, k]) for k in range(3)] for row in neck]).transpose(0, 2, 1)
    out = unit((neck - neck.mean(1, keepdims=True)) * [1, 1, 0])
    neck[:9] += out[:9] * (0.0008 * np.sin(fine * 2 * np.pi * 84))[None, :, None]
    rise = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(neck, axis=0), axis=-1).mean(1))])
    return [grid("knit", neck, np.stack(np.broadcast_arrays(fine[None] * 0.40, rise[:, None]), -1), sharp=80)]


def webbing(belt):
    """The straps themselves, and the metal tongue in its buckle on a stalk by the tunnel."""
    parts = []
    for p, up in belt:
        parts.append(sweep("belt", p, rounded_rect(0.0470, 0.0015, 0.0007, 3), side=up))
        across = unit(np.cross(up, np.gradient(p, axis=0)))
        for d in (-0.0195, 0.0195):
            parts.append(stitches("thread_dark", p + across * d + up * 0.0008, up, plain=True))
    r, u, f = frame(FLAT, up=TOWARD)
    put = lambda m, along, above: m.moved(BUCKLE + TOWARD * along + f * above, r, u, f)
    parts.append(put(slab("aluminum", rounded_rect(0.056, 0.034, 0.007, 6), 0.0026, bevel=0.0009, holes=[rounded_rect(0.049, 0.0055, 0.0025, 4) + [0, 0.008]]), -0.008, 0.0013))
    parts.append(put(slab("plastic", rounded_rect(0.052, 0.082, 0.010, 6), 0.022, bevel=0.0045, steps=4), -0.062, 0.011))
    parts.append(put(slab("anodized_red", rounded_rect(0.032, 0.017, 0.004, 5), 0.003, bevel=0.0009), -0.036, 0.0125))
    parts.append(sweep("plastic", smooth_path([BUCKLE - TOWARD * 0.095, BUCKLE - TOWARD * 0.13 + [0.012, 0, -0.02], BUCKLE + [0.095, 0.0, -0.20]], step=0.01), rounded_rect(0.030, 0.012, 0.005, 4), side=f))
    return parts


def belted():
    """Jacket, collar and sweater, held down by a lap and shoulder belt."""
    belt = straps()
    parts, neckline, out = jacket(belt)
    return parts + collar(neckline, out) + rollneck(neckline) + webbing(belt)
