#!/usr/bin/env python3
"""
`terrain-cliffs` - build the photographed rock a cliff is made of close by.

One 1024x1024 JPEG, `public/assets/scenery/rock-photo.jpg`, linear (not sRGB)
data, from one seamless Poly Haven scan 2.7 m across:

  R  light: the photo's luminance times its occlusion, divided by a wide
     blur of itself so the tile does not show, 0.5 on average
  G  the relief's slope along the picture, B its slope up the picture:
     0.5 is flat, 0 and 1 are SLOPE_RANGE (see `scenery/rockPhoto.ts`)

Slopes, not normals: they average rightly in the mipmaps, and the shader adds
them to the slopes of its own relief.

The source is Poly Haven's CC0 `rock_face_03` at 1k, downloaded once by hand
as `<asset>__Diffuse.jpg`, `__AO.jpg` and `__nor_gl.jpg`
(`https://api.polyhaven.com/files/<asset>` lists the URLs). Not committed.

Usage (build time, not run by CI):
    python3 scripts/build_rock_photo.py <folder of Poly Haven maps>
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from build_ground_detail import tiled_blur

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/scenery/rock-photo.jpg"
ASSET = "rock_face_03"
SIZE = 1024
HIGH_PASS_SHARE = 0.2
SLOPE_RANGE = 1.5


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    grey = lambda kind: Image.open(src / f"{ASSET}__{kind}.jpg").convert("L").resize((SIZE, SIZE), Image.LANCZOS)
    light = np.asarray(grey("Diffuse"), float) * (np.asarray(grey("AO"), float) / 255) ** 0.7
    light = Image.fromarray(np.clip(light, 0, 255).astype(np.uint8))
    detail = np.asarray(light, float) / np.maximum(np.asarray(tiled_blur(light, SIZE * HIGH_PASS_SHARE), float), 1)
    r = np.clip(0.5 * detail / detail.mean(), 0, 1)
    normal = np.asarray(Image.open(src / f"{ASSET}__nor_gl.jpg").convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), float) / 127.5 - 1
    z = np.maximum(normal[..., 2], 0.2)
    slope = [np.clip(0.5 - 0.5 * normal[..., k] / z / SLOPE_RANGE, 0, 1) for k in (0, 1)]
    out = np.stack([r, *slope], axis=-1)
    Image.fromarray(np.round(out * 255).astype(np.uint8)).save(OUT, quality=86, subsampling=0, optimize=True)
    print(f"means {out.reshape(-1, 3).mean(0).round(3)}, spread {out.reshape(-1, 3).std(0).round(3)}")
    print(f"wrote {OUT.relative_to(ROOT)}, {OUT.stat().st_size // 1024} KiB")


if __name__ == "__main__":
    main()
