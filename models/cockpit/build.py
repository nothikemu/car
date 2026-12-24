"""Builds the cockpit and writes it, unlit, to models/build/cockpit.raw.

    python models/cockpit/build.py                       # export
    python models/cockpit/build.py --preview DIR [view]  # quick look from the driver's seat instead

`models/cockpit/make.sh` runs this, then works out the light with models/bake and packs the file the game loads.
"""

import json
import math
import sys
from pathlib import Path

import bpy  # first: it makes bmesh and mathutils importable

import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cabin
import cluster
import console
import dash
import driver as person
import wheel
from kit import Mesh, emit

ROOT = Path(__file__).resolve().parents[2]
EYE = tuple(cabin.EYE)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    center, small_needles = console.build()
    emit("cabin", [dash.build(), cluster.build(), center, cabin.build(), person.build(), person.mat()])
    emit("windshield", [cabin.windshield()])
    emit("steering_wheel", wheel.build(), wheel.ORIGIN, wheel.BASIS)
    for side, name in ((-1, "paddle_left"), (1, "paddle_right")):
        emit(name, wheel.paddle(side), wheel.ORIGIN, wheel.BASIS)
    for name, meshes, origin in cluster.needles():
        emit(name, meshes, origin, (cluster.RIGHT, cluster.UPWARD, cluster.OUT))
    for name, meshes, origin, basis in small_needles:
        emit(name, meshes, origin, basis)
    emit("lever", console.lever(), console.LEVER_PIVOT, (console.GR, console.GU, console.GN))
    emit("handbrake", console.handbrake(), console.HANDBRAKE_O, ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
    for name, meshes, hinge in cabin.pedals():
        emit(name, meshes, hinge)
    for name, meshes in person.legs().items():
        emit(name, meshes)


# How each material looks in the quick preview: color, metallic, roughness.
LOOKS = {
    "leather_black": ((0.036, 0.034, 0.0335), 0, 0.52), "leather_tan": ((0.46, 0.25, 0.122), 0, 0.52), "leather_grip": ((0.034, 0.032, 0.0315), 0, 0.45), "leather_mark": ((0.49, 0.265, 0.128), 0, 0.5),
    "leather_tan_pierced": ((0.40, 0.215, 0.105), 0, 0.55), "seam_black": ((0.036, 0.034, 0.0335), 0, 0.5), "seam_tan": ((0.46, 0.25, 0.122), 0, 0.5), "belt": ((0.03, 0.03, 0.031), 0, 0.8), "label_vin": ((0.4, 0.4, 0.4), 0.5, 0.4), "label_visor": ((0.6, 0.6, 0.57), 0, 0.6), "suede": ((0.03, 0.029, 0.031), 0, 0.95), "suede_light": ((0.155, 0.16, 0.166), 0, 0.95), "carbon": ((0.02, 0.02, 0.022), 0.2, 0.25), "aluminum": ((0.62, 0.62, 0.63), 1, 0.33), "aluminum_dark": ((0.10, 0.10, 0.11), 1, 0.38),
    "chrome": ((0.8, 0.8, 0.8), 1, 0.08), "anodized_red": ((0.55, 0.02, 0.015), 1, 0.3), "piano": ((0.004, 0.004, 0.005), 0, 0.05), "plastic": ((0.038, 0.037, 0.0375), 0, 0.6), "plastic_black": ((0.022, 0.022, 0.0225), 0, 0.55),
    "plastic_white": ((0.6, 0.6, 0.58), 0, 0.4), "rubber": ((0.02, 0.02, 0.02), 0, 0.8), "denim": ((0.055, 0.075, 0.120), 0, 0.85), "jacket": ((0.044, 0.049, 0.060), 0, 0.9), "jacket_thread": ((0.5, 0.27, 0.115), 0, 0.7), "knit": ((0.026, 0.026, 0.028), 0, 0.9), "carpet": ((0.035, 0.034, 0.034), 0, 1), "thread": ((0.62, 0.33, 0.14), 0, 0.7), "thread_dark": ((0.03, 0.025, 0.02), 0, 0.7), "needle": ((0.9, 0.12, 0.02), 0, 0.4),
    "led": ((0.05, 0.05, 0.05), 0, 0.2), "icons": ((0.4, 0.4, 0.4), 0, 0.5), "speaker": ((0.02, 0.02, 0.02), 0, 0.6), "mirror_center": ((0.9, 0.9, 0.9), 1, 0.02),
}


# Parts that neither block light nor bounce it: thread and pointers are too fine, and glass lets it through.
THIN = ("thread", "jacket_thread", "needle", "icons", "label", "glass", "windows")
# What shines at night, by the lamp that feeds it.
GLOWS = {"dial": "cluster", "screen_tach": "cluster", "screen_main": "screen", "light_line": "strip"}


def add_body():
    """The outside of the car. Its shell shades the cabin, and its side and rear glass becomes the windows."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "models/coupe.glb"))
    shell, windows = [], []
    for obj in set(bpy.data.objects) - before:
        if obj.type != "MESH" or obj.name.startswith(("wheel", "hub")):
            continue
        mesh = obj.data
        points = np.array([obj.matrix_world @ v.co for v in mesh.vertices])
        for p in mesh.polygons:
            corners = points[list(p.vertices)]
            normal = np.cross(corners[1] - corners[0], corners[2] - corners[0])
            normal /= np.linalg.norm(normal) + 1e-12
            if mesh.materials[p.material_index].name != "glass":
                shell.append(corners[:3])
            elif np.abs(corners[:, 0]).max() < 0.9 and normal[1] < 0.35:
                # Seen from inside, so turned around, and a touch inside the outer glass.
                windows.append((corners[:3] - normal * 0.003)[::-1])
    for obj in set(bpy.data.objects) - before:
        bpy.data.objects.remove(obj)
    order = lambda n: np.arange(n * 3).reshape(-1, 3)[:, [0, 1, 2, 2]]
    windows = np.array(windows).reshape(-1, 3)
    emit("windows", [Mesh("windows", windows, windows[:, [1, 2]], order(len(windows) // 3))])
    return np.array(shell, np.float32)


def in_the_way():
    """What the game draws elsewhere or not at all, but light has to get around: the driver's head, and both arms."""
    a, b = np.meshgrid(np.linspace(0, np.pi, 9), np.linspace(0, 2 * np.pi, 13), indexing="ij")
    head = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1) * person.HEAD[1] + person.HEAD[0]
    sleeve = np.load(person.clothes.SOURCE / "clothes_sleeve.npz")["points"][::4, ::4]

    def triangles(p):
        a, b, c, d = (q.reshape(-1, 3) for q in (p[:-1, :-1], p[1:, :-1], p[1:, 1:], p[:-1, 1:]))
        return np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)]).astype(np.float32)

    return triangles(head), np.concatenate([triangles(sleeve), triangles(person.side(sleeve))])


def export(path):
    """One JSON header, then plain arrays: positions, normals, texture coordinates and corners of every part."""
    game = lambda v: np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1).astype(np.float32)
    blobs, size = [], 0

    def store(array):
        nonlocal size
        blobs.append(array.tobytes())
        size += len(blobs[-1])
        return size - len(blobs[-1])

    shell, (head, arms) = add_body(), in_the_way()
    objects = []
    for obj in sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name):
        mesh = obj.data
        mesh.calc_loop_triangles()
        count, loops = len(mesh.loop_triangles), len(mesh.loops)
        read = lambda source, name, shape, kind: (lambda a: (source.foreach_get(name, a), a.reshape(shape))[1])(np.zeros(int(np.prod(shape)), kind))
        corners = read(mesh.loop_triangles, "loops", (count, 3), np.int32)
        slots = read(mesh.loop_triangles, "material_index", (count,), np.int32)
        of_loop = read(mesh.loops, "vertex_index", (loops,), np.int32)
        points = read(mesh.vertices, "co", (len(mesh.vertices), 3), np.float32)
        normals = read(mesh.corner_normals, "vector", (loops, 3), np.float32)
        uvs = read(mesh.uv_layers[0].data, "uv", (loops, 2), np.float32)
        parts = []
        for slot, material in enumerate(mesh.materials):
            use = corners[slots == slot]
            if not len(use):
                continue
            flat = use.ravel()
            key = np.column_stack([of_loop[flat], np.round(normals[flat] * 2000).astype(np.int64), np.round(uvs[flat] * 200000).astype(np.int64)])
            _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
            # Keep the order in which corners first appear: neighbors stay together, which draws and packs better.
            rank = np.argsort(np.argsort(first))
            pick = flat[np.sort(first)]
            parts.append({
                "material": material.name, "vertices": len(pick), "triangles": len(use),
                "position": store(points[of_loop[pick]]), "normal": store(normals[pick]),
                "uv": store(uvs[pick].astype(np.float32)), "index": store(rank[index.ravel()].astype(np.uint32)),
            })
        m = np.array(obj.matrix_world)
        # Vertices stay in the part's own axes. These say where those axes point in the game.
        axes = [game(m[:3, k]).tolist() for k in range(3)]
        objects.append({"name": obj.name, "origin": game(m[:3, 3]).tolist(), "axes": axes, "parts": parts})

    materials = {}
    for m in {p["material"] for o in objects for p in o["parts"]}:
        color, metallic, _ = LOOKS.get(m, ((0.02, 0.02, 0.025), 0, 0.4))
        glow = next((lamp for name, lamp in GLOWS.items() if m.startswith(name)), None)
        gray = sum(color) / 3
        materials[m] = {"albedo": [(c * 0.6 + gray * 0.4) * (0.6 if metallic else 1) for c in color], "thin": m.startswith(THIN), "glow": glow}
    header = {
        "eye": game(np.array(EYE)).tolist(), "objects": objects,
        "mirrors": {name: {"center": game(o).tolist(), "axes": [game(a).tolist() for a in axes], "size": [w, h]} for name, (o, axes, w, h) in cabin.mirrors().items()}, "materials": materials,
        "shell": {"triangles": len(shell), "position": store(game(shell))},
        "head": {"triangles": len(head), "position": store(game(head))},
        "arms": {"triangles": len(arms), "position": store(game(arms))},
    }
    text = json.dumps(header).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(len(text).to_bytes(4, "little") + text + b"".join(blobs))
    vertices = sum(p["vertices"] for o in objects for p in o["parts"])
    print(f"{path.relative_to(ROOT)}: {vertices} vertices, {path.stat().st_size / 1e6:.1f} MB")


def preview(folder, wanted):
    """Cycles pictures at low quality, to judge shapes and proportions."""
    folder.mkdir(parents=True, exist_ok=True)
    for side in (1, -1):
        sleeve = np.load(person.clothes.SOURCE / "clothes_sleeve.npz")["points"]
        emit("sleeve", [person.grid("jacket", sleeve if side > 0 else person.side(sleeve), np.zeros((*sleeve.shape[:2], 2)), sharp=80)])
    for mat in bpy.data.materials:
        color, metallic, roughness = LOOKS.get(mat.name, ((0.02, 0.02, 0.025) if mat.name.startswith(("dial", "screen")) else (0.5, 0.0, 0.5), 0, 0.4))
        bsdf = mat.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = (*color, 1)
        bsdf.inputs["Metallic"].default_value, bsdf.inputs["Roughness"].default_value = metallic, roughness
        if mat.name.startswith("glass"):
            bsdf.inputs["Alpha"].default_value = 0.04
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.max_bounces = 8, True, 3
    scene.render.resolution_x, scene.render.resolution_y = 800, 450
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = 1.0
    world = bpy.data.worlds.new("sky")
    scene.world = world
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.75, 1.0, 1)
    bpy.ops.object.light_add(type="SUN", rotation=(math.radians(52), 0, math.radians(218)))
    bpy.context.object.data.energy, bpy.context.object.data.angle = 5.0, 0.01
    views = {
        "driver": (EYE, (-0.30, 0.42, 1.000), 60), "wheel": ((-0.37, -0.36, 1.02), (-0.37, 0.25, 0.76), 40), "stack": ((-0.20, -0.30, 0.98), (0.05, 0.22, 0.70), 46),
        "right": (EYE, (0.45, 0.25, 0.86), 60), "left": (EYE, (-0.95, 0.20, 0.86), 60), "shifter": ((-0.16, -0.16, 0.88), (0.04, 0.09, 0.67), 44), "cluster": ((-0.37, -0.16, 0.95), (-0.37, 0.28, 0.79), 34),
        "shoulder_right": (EYE, (-0.10, -0.60, 0.86), 58), "shoulder_left": (EYE, (-0.64, -0.60, 0.86), 58), "lap": (EYE, (-0.18, -0.30, 0.70), 58), "feet": ((-0.36, 0.13, 0.66), (-0.41, 0.66, 0.33), 74), "outside": ((0.35, 0.10, 1.10), (-0.36, -0.52, 0.80), 40),
    }
    for name in wanted or ("driver",):
        eye, target, fov = views[name]
        camera = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.collection.objects.link(camera)
        camera.location = eye
        camera.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
        camera.data.sensor_fit, camera.data.angle, camera.data.clip_start = "VERTICAL", math.radians(fov), 0.02
        scene.camera = camera
        scene.render.filepath = str(folder / f"{name}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    build()
    total = sum(len(p.vertices) - 2 for o in bpy.data.objects if o.type == "MESH" for p in o.data.polygons)
    print(f"cockpit: {total} triangles in {len(bpy.data.objects)} objects")
    if "--preview" in sys.argv:
        at = sys.argv.index("--preview")
        preview(Path(sys.argv[at + 1]), sys.argv[at + 2:])
    else:
        export(ROOT / "models/build/cockpit.raw")
