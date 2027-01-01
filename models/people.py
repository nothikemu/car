"""Builds the people of the island and writes them to models/people.bin.

    python models/people.py                 # export
    python models/people.py --preview FILE  # a quick look at all of them instead

Needs Blender's Python module (bpy). Three kinds of people, each fine for close up and coarse for a crowd. Their arms are
parts of their own, so that the game can lift them. Colors are chosen by the game: the file only says which part is what.
"""

import gzip
import json
import math
import sys
from pathlib import Path

import bpy  # first: it makes mathutils importable
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SKIN, TOP, LEGS, SHOES, HAIR = range(5)
BODY, LEFT, RIGHT = range(3)
SHOULDER = (0.185, 0.0, 1.415)

# Shoulders, hips, height, how far the legs are covered (height of the hem), sleeves (height of their end) and hair.
KINDS = {
    "a": dict(shoulders=1.0, hips=1.0, tall=1.0, hem=0.1, sleeve=1.16, hair="short"),
    "b": dict(shoulders=0.86, hips=1.06, tall=0.94, hem=0.1, sleeve=1.3, hair="long"),
    "c": dict(shoulders=1.06, hips=1.04, tall=1.03, hem=0.5, sleeve=1.2, hair="cap"),
}
TARGETS = {"fine": 1500, "coarse": 190}
# Places are stored in steps of 1/16000 m, which leaves room for people up to 2 m. Must match src/world/fair/people-model.ts.
STEPS = 16000


def skinned(points, edges, subdivide):
    """A mesh grown around a skeleton. Points are (x, y, z, radius across, radius deep)."""
    mesh = bpy.data.meshes.new("limb")
    mesh.from_pydata([p[:3] for p in points], edges, [])
    obj = bpy.data.objects.new("limb", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.modifiers.new("skin", "SKIN")
    for v, p in zip(mesh.skin_vertices[0].data, points):
        v.radius = (p[3], p[4])
    mesh.skin_vertices[0].data[0].use_root = True
    s = obj.modifiers.new("smooth", "SUBSURF")
    s.levels = s.render_levels = subdivide
    return obj


def ball(center, radii, turns=14, rings=10, cut=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=turns, ring_count=rings, radius=1, location=(0, 0, 0))
    obj = bpy.context.object
    for v in obj.data.vertices:
        v.co = [v.co[k] * radii[k] + center[k] for k in range(3)]
    if cut:
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not cut(v.co)], context="VERTS")
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def solid(places, faces):
    """An object from points and faces."""
    mesh = bpy.data.meshes.new("solid")
    mesh.from_pydata([list(p) for p in places], [], [list(f) for f in faces])
    obj = bpy.data.objects.new("solid", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


AROUND, UPWARD = 26, 19


def head(grown=0.0, line=None):
    """
    A head with a brow, a nose, cheeks, a jaw and ears: a ball that is pushed and pulled into shape. `grown` makes it
    larger all around and `line` leaves out what is below it, which makes hair that fits. It gives the height of the
    hairline at places from the face to the back of the head, and the hair thins out toward it.
    """
    bump = lambda d, r: math.exp(-(d / r) ** 2)
    points = []
    for j in range(UPWARD + 1):
        up = math.pi * (j / UPWARD - 0.5)
        for i in range(AROUND):
            # Closer together in front, where the face is. Zero looks along -y.
            a = 2 * math.pi * i / AROUND
            a -= 0.42 * math.sin(a)
            x, y, z = math.sin(a) * math.cos(up), -math.cos(a) * math.cos(up), math.sin(up)
            # Narrower toward the chin, flatter in front.
            jaw = max(-z, 0)
            x *= 1 - 0.27 * jaw**1.5
            y *= (1 - 0.24 * jaw**1.5) if y > 0 else (1 + 0.05 * jaw)
            thick = 1.0
            if line:
                thick = z * 0.115 + 1.632 - np.interp(y * 0.092 - 0.008, *line)
            k = 1 + grown / 0.09 * max(min(thick / 0.022, 1), 0)
            x, y, z = x * 0.0745 * k, y * 0.092 * k - 0.008, z * 0.115 * k
            front = max(min((-y - 0.035) / 0.04, 1), 0) * (grown == 0)
            # Nose, brow, sockets, lips and chin. The face is at the low end of y.
            slope = max(min((0.022 - z) / 0.04, 1), 0) * max(min((z + 0.03) / 0.012, 1), 0)
            y -= front * 0.019 * slope * bump(x, 0.0115)
            y -= front * 0.004 * bump(z - 0.032, 0.011) * bump(abs(x) - 0.026, 0.026)
            y += front * 0.007 * bump(z - 0.013, 0.011) * bump(abs(x) - 0.031, 0.014)
            y -= front * 0.004 * bump(z + 0.05, 0.0095) * bump(x, 0.021)
            y -= front * 0.006 * bump(z + 0.088, 0.018) * bump(x, 0.024)
            if grown == 0 and abs(x) > 0.045:
                x += math.copysign(0.012 * bump(z - 0.002, 0.024) * bump(y - 0.008, 0.014), x)
            points.append((x, y, z + 1.632, thick))
    faces = []
    for j in range(UPWARD):
        for i in range(AROUND):
            a, b = j * AROUND + i, j * AROUND + (i + 1) % AROUND
            face = (a, b, b + AROUND, a + AROUND)
            if line is None or max(points[f][3] for f in face) > 0:
                faces.append(face)
    used = sorted({f for face in faces for f in face})
    new = {old: k for k, old in enumerate(used)}
    return solid([points[u][:3] for u in used], [[new[f] for f in face] for face in faces])


def triangles(obj, count, seams=()):
    """Corners and normals of an object, thinned out to about that many triangles, and cut at the heights of its seams."""
    bpy.context.view_layer.update()
    have = sum(len(p.vertices) - 2 for p in obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.polygons)
    if count < have:
        d = obj.modifiers.new("thin", "DECIMATE")
        d.ratio = count / have
    depsgraph = bpy.context.evaluated_depsgraph_get()
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.evaluated_get(depsgraph).to_mesh())
    for z in seams:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, z), plane_no=(0, 0, 1))
    mesh = bpy.data.meshes.new("cut")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.calc_loop_triangles()
    places = np.array([v.co for v in mesh.vertices])
    normals = np.array([v.normal for v in mesh.vertices])
    corners = np.array([t.vertices for t in mesh.loop_triangles])
    bpy.data.meshes.remove(mesh)
    return places[corners], normals[corners]


def person(kind, count):
    """All parts of one person: corners, normals, what each triangle is, and which limb it belongs to."""
    k = KINDS[kind]
    w, h, t = k["shoulders"], k["hips"], 1.0
    share = lambda part: max(int(count * part), 12)
    out = []

    def add(obj, part, what, limb=BODY, seams=()):
        places, normals = triangles(obj, share(part), seams)
        middle = places.mean(1)
        kinds = np.array([what(m) for m in middle]) if callable(what) else np.full(len(places), what)
        out.append((places, normals, kinds, np.full(len(places), limb)))

    torso = [(0, 0.005, 0.93, 0.148 * h, 0.105), (0, 0.0, 1.06, 0.126 * (w + h) / 2, 0.092), (0, -0.008, 1.22, 0.142 * w, 0.102), (0, 0.004, 1.37, 0.14 * w, 0.094), (0, 0.008, 1.445, 0.06, 0.056), (0, 0.002, 1.52, 0.048, 0.05), (0, 0.004, 1.6, 0.046, 0.05)]
    # Collarbones, or there would be no shoulders.
    torso += [(s * 0.15 * w, 0.006, 1.392, 0.052, 0.058) for s in (-1, 1)]
    legs = []
    edges = [(i, i + 1) for i in range(6)] + [(3, 7), (3, 8)]
    for s in (-1, 1):
        n = len(torso) + len(legs)
        legs += [(s * 0.085 * h, 0.004, 0.84, 0.088 * h, 0.092), (s * 0.095, -0.008, 0.5, 0.058, 0.062), (s * 0.1, 0.018, 0.12, 0.041, 0.045), (s * 0.108, -0.05, 0.05, 0.044, 0.04), (s * 0.113, -0.135, 0.038, 0.042, 0.032)]
        edges += [(0, n)] + [(n + i, n + i + 1) for i in range(4)]
    hem = k["hem"]
    body = lambda m: SHOES if m[2] < 0.085 else SKIN if m[2] < hem else LEGS if m[2] < 0.955 else TOP if m[2] < 1.462 else SKIN
    # Cut where legs bend as well.
    add(skinned(torso + legs, edges, 2), 0.52, body, seams=(0.085, hem, 0.43, 0.49, 0.55, 0.8, 0.875, 0.955, 1.462))
    for s, limb in ((-1, LEFT), (1, RIGHT)):
        x = SHOULDER[0] * w
        arm = [(s * (x - 0.025), 0.004, 1.392, 0.05, 0.054), (s * (x + 0.012), 0.01, 1.28, 0.043, 0.047), (s * (x + 0.03), 0.018, 1.12, 0.035, 0.038), (s * (x + 0.038), -0.014, 0.89, 0.025, 0.028), (s * (x + 0.04), -0.032, 0.81, 0.019, 0.036), (s * (x + 0.038), -0.042, 0.745, 0.013, 0.026)]
        sleeve = k["sleeve"]
        add(skinned(arm, [(i, i + 1) for i in range(5)], 2), 0.14, lambda m: TOP if m[2] > sleeve else SKIN, limb, seams=(sleeve,))
    close = count > 500

    def fitted(obj, what):
        """Close up a part keeps every one of its points."""
        places, normals = triangles(obj, 10**6)
        out.append((places, normals, np.full(len(places), what), np.full(len(places), BODY)))

    if close:
        fitted(head(), SKIN)
    else:
        add(ball((0, -0.012, 1.632), (0.075, 0.093, 0.113)), 0.1, SKIN)
    if k["hair"] == "long":
        if close:
            fitted(head(0.012, ((-0.1, -0.06, -0.04, 0.02, 0.1), (1.7, 1.692, 1.57, 1.545, 1.53))), HAIR)
        else:
            add(ball((0, 0.01, 1.646), (0.083, 0.098, 0.117), cut=lambda c: c[1] > -0.045 or c[2] > 1.7), 0.06, HAIR)
        add(ball((0, 0.05, 1.5), (0.078, 0.042, 0.13)), 0.05, HAIR)
    elif k["hair"] == "cap":
        if close:
            fitted(head(0.009, ((-0.1, -0.02, 0.022, 0.034, 0.1), (1.672, 1.664, 1.655, 1.585, 1.58))), HAIR)
        else:
            add(ball((0, -0.006, 1.652), (0.083, 0.1, 0.1), cut=lambda c: c[2] > 1.655), 0.06, HAIR)
        add(ball((0, -0.112, 1.676), (0.06, 0.058, 0.009)), 0.03, HAIR)
    elif close:
        fitted(head(0.01, ((-0.1, -0.06, -0.035, 0.018, 0.034, 0.1), (1.7, 1.69, 1.657, 1.645, 1.58, 1.572))), HAIR)
    else:
        add(ball((0, 0.002, 1.65), (0.081, 0.097, 0.108), cut=lambda c: c[1] > -0.03 or c[2] > 1.702), 0.08, HAIR)
    places, normals, kinds, limbs = (np.concatenate([part[i] for part in out]) for i in range(4))
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    return places * [1, 1, k["tall"]], normals, kinds, limbs


def pack(places, normals, kinds, limbs):
    """Shares corners that are the same in everything."""
    what = np.repeat(kinds * 4 + limbs, 3)
    # Blender's up is z and its front -y. The game's up is y and its front -z. That turns left into right, so the corners
    # of each triangle have to go the other way around.
    flat, bent = places[:, ::-1].reshape(-1, 3), normals[:, ::-1].reshape(-1, 3)
    flat, bent = (np.stack([p[:, 0], p[:, 2], p[:, 1]], 1) for p in (flat, bent))
    key = np.column_stack([np.round(flat * 2000), np.round(bent * 100), what]).astype(np.int64)
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return flat[first].astype(np.float32), bent[first].astype(np.float32), what[first].astype(np.uint8), index.ravel().astype(np.uint16)


def export(path):
    header, blobs, size = {"shoulder": [SHOULDER[0], SHOULDER[2], SHOULDER[1]], "people": []}, [], 0
    for kind in KINDS:
        for level, count in TARGETS.items():
            places, normals, what, index = pack(*person(kind, count))
            part = {"kind": kind, "level": level, "vertices": len(places), "triangles": len(index) // 3, "shoulders": KINDS[kind]["shoulders"], "tall": KINDS[kind]["tall"]}
            steps = np.round(places * STEPS)
            assert np.abs(steps).max() < 32767, "too tall for the steps"
            steps = steps.astype(np.int16)
            leans = np.round(normals * 127).astype(np.int8)
            for name, data in (("position", steps), ("normal", leans), ("what", what), ("index", index)):
                pad = -size % 4
                blobs.append(b"\0" * pad)
                part[name] = size + pad
                blobs.append(data.tobytes())
                size += pad + len(blobs[-1])
            header["people"].append(part)
            print(f"{kind} {level}: {part['triangles']} triangles, {part['vertices']} points")
    text = json.dumps(header).encode()
    text += b" " * (-(len(text) + 4) % 4)
    path.write_bytes(gzip.compress(len(text).to_bytes(4, "little") + text + b"".join(blobs), 9, mtime=0))
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size // 1000} KB")


def preview(path):
    colors = [(0.55, 0.33, 0.24), (0.12, 0.2, 0.45), (0.05, 0.06, 0.09), (0.3, 0.3, 0.3), (0.06, 0.035, 0.02)]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    made = []
    for i, kind in enumerate(KINDS):
        for j, (level, count) in enumerate(TARGETS.items()):
            made.append((i * 0.75 + j * 2.5 - 2, person(kind, count)))
    for c, color in enumerate(colors):
        m = bpy.data.materials.new(str(c))
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*color, 1)
    for x, (places, normals, kinds, _) in made:
        mesh = bpy.data.meshes.new("p")
        mesh.from_pydata((places.reshape(-1, 3) + [x, 0, 0]).tolist(), [], np.arange(len(places) * 3).reshape(-1, 3).tolist())
        for c in range(len(colors)):
            mesh.materials.append(bpy.data.materials[str(c)])
        for p, kind in zip(mesh.polygons, kinds):
            p.material_index = int(kind)
            p.use_smooth = True
        mesh.normals_split_custom_set(normals.reshape(-1, 3).tolist())
        bpy.context.collection.objects.link(bpy.data.objects.new("p", mesh))
    scene = bpy.context.scene
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.7, 0.8, 1, 1)
    bpy.ops.object.light_add(type="SUN", rotation=(0.8, 0.2, 0.6))
    bpy.context.object.data.energy = 4
    bpy.ops.object.camera_add(location=(0.6, -6.6, 1.5), rotation=(math.radians(84), 0, 0))
    scene.camera = bpy.context.object
    scene.camera.data.lens = 42
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising = 12, True
    scene.render.resolution_x, scene.render.resolution_y = 1100, 480
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if "--preview" in sys.argv:
        preview(sys.argv[sys.argv.index("--preview") + 1])
    else:
        export(ROOT / "models" / "people.bin")
