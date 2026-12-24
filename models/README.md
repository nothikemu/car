# Models and textures

These scripts build the car model here and every texture in `public/textures`. The results are committed, so you only
need this if you want to change them.

Python 3.13:

```bash
pip install bpy==5.3.1 numpy scipy pillow
```

```bash
python models/coupe.py
```

```bash
python models/textures.py
```

`python models/coupe.py --preview some/folder` also renders four check images.

`coupe.py` is a placeholder exterior for Milestone 1. Its wheel positions must match `cars/coupe.ts`; `npm test` checks
that they do.
