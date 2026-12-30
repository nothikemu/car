# Models and textures

These scripts build the models here and every texture in `public/textures`. The results are committed, so you only need
this if you want to change them.

You need Python 3.13 and, for the cockpit's light, [Rust](https://rustup.rs):

```bash
pip install bpy==5.3.1 numpy scipy pillow
```

## The car from outside

```bash
python models/coupe.py
```

```bash
python models/textures.py
```

`python models/coupe.py --preview some/folder` also renders four check images. The wheel positions must match
`cars/coupe.ts`; `npm test` checks that they do.

## The cockpit

```bash
python models/cockpit_textures.py
```

```bash
models/cockpit/make.sh
```

That runs three steps, in about three minutes:

1. `models/cockpit/build.py` models the cabin in Blender from plain code: panels with rolled and sewn edges, turned
   parts, plates and stitches. Each file covers one part of the car, on top of the tools in `kit.py`.
2. `models/bake` works out how light travels inside it. For each of about 640,000 points it finds how much sky the point
   sees and from which side, what reaches it after bouncing off leather and carpet, and how strongly dials, screen and
   light strips shine on it. The game multiplies that by the sky and sun of the moment, so one bake serves day and night.
3. It packs everything into `models/cockpit.bin`, a gzip file with a JSON header.

`make.sh 160` does a rough bake in half the time. To look at shapes without any of that:

```bash
python models/cockpit/build.py --preview some/folder driver stack shifter
```

The views `lap`, `shoulder_right`, `shoulder_left` and `outside` show the driver.

## The driver

```bash
python models/cockpit/clothes.py
```

This drops cloth onto a body in driving position with Blender's cloth solver: the jacket's trunk and sleeve, and both legs
of the jeans. The cloth is cut a little longer than the body, so it folds where a sitting person's clothes fold. It writes
grids of points to `models/cockpit/source`, about two or three minutes for each piece. Name one to redo only that:
`clothes.py sleeve`. Run it again if you change the driver's pose, then the two steps below.

```bash
python models/cockpit/hands.py
```

This turns the rigged hand in `models/cockpit/source` into a sewn glove, bends its fingers around the rim and the gear
knob with a solver, and finishes the sleeves: cuffs, seams, thread, and which bone moves which bit of cloth. If you change
the shape of the wheel or the knob, run it again. `--preview some/folder` renders the result.

Everything else about the driver is in `models/cockpit/driver.py` and part of the cockpit's build.

## The island

```bash
cd models/island && cargo run --release -- .. /tmp/island
```

This makes `models/island.bin`: land worn by simulated rain, roads found by a path finder and cut into the land, the plan of
the town, fields and woods. It also draws `land.png` and `cover.png` into the folder at the end, and keeps the land and each
found road there, so a second run takes seconds. Leave the folder out for a clean run of about two minutes.

```bash
python models/land_textures.py
```

## The trees

`models/trees/make.mjs` grows them in a headless browser. Its first lines say how to run it.

## Rivals and traffic

```bash
python models/fleet.py
```

This makes `models/fleet.bin`: lighter copies of the coupe for rivals, and six everyday vehicles, each in three levels of
detail with baked shade. It takes about fifteen seconds and needs `models/coupe.glb`. `--preview some/folder van` renders
the van from both ends instead.
