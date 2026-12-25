"""Turns the raw pictures of make.mjs into WebP files in public/textures. Started by make.mjs."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

RAW = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / "public/textures"

for name, quality in (("tree_color", 82), ("tree_cards", 80), ("tree_normals", 78)):
    size = json.loads((RAW / f"{name}.json").read_text())
    pixels = np.frombuffer((RAW / f"{name}.raw").read_bytes(), np.uint8).reshape(size["height"], size["width"], 4)
    if name == "tree_normals":
        pixels = pixels[..., :3]
    Image.fromarray(pixels).save(OUT / f"{name}.webp", quality=quality, alpha_quality=90, method=6, exact=True)
    print(f"{name}.webp: {size['width']} x {size['height']}, {(OUT / f'{name}.webp').stat().st_size / 1e3:.0f} KB")
