#!/usr/bin/env python3
"""
`ground-photo` - build the bank ground's photographic detail map.

One 512x512 RGBA PNG, `public/assets/flora/ground-detail.png`, linear (not
sRGB) data:

  R  grass detail  (Poly Haven `leafy_grass`)
  G  earth detail  (Poly Haven `brown_mud_02`, the wet earth at the shore)
  B  128, A 255    (unused)

Each channel is the photo's luminance high-passed (divided by a wide blur of
itself, so the metre-scale blotches that would show the tiling go) and
scaled to a mean of 0.5, contrast held to DETAIL_SPREAD. The bank shader
multiplies its own ground colour by twice the channel, so the biome palette
keeps the hue and the photo adds only the grain (src/lib/renderer/passes/
bank.wgsl, GROUND_PHOTO). Each source is a seamless tile, resampled whole and
blurred with wrap-around, so the result still tiles.

Sources are Poly Haven's CC0 textures at 1k, downloaded once by hand into a
folder as `<asset>__Diffuse.jpg`
(`https://api.polyhaven.com/files/<asset>` lists the URLs). They are not
committed.

Usage (build time, not run by CI):
    python3 scripts/build_ground_detail.py <folder of Poly Haven maps>
"""
import sys
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/flora/ground-detail.png"
SIZE = 512
CHANNELS = {"R": "leafy_grass", "G": "brown_mud_02"}
# The blur the high-pass divides by, as a share of the tile.
HIGH_PASS_SHARE = 0.12
# The detail's spread about 0.5: 1 keeps the photo's own contrast.
DETAIL_SPREAD = 0.8


def tiled_blur(img: Image.Image, radius: float) -> Image.Image:
    """A Gaussian blur that wraps round the edges, so the tile still tiles."""
    w, h = img.size
    big = Image.new(img.mode, (w * 3, h * 3))
    for i in range(3):
        for j in range(3):
            big.paste(img, (i * w, j * h))
    return big.filter(ImageFilter.GaussianBlur(radius)).crop((w, h, 2 * w, 2 * h))


def detail(path: Path) -> Image.Image:
    lum = Image.open(path).convert("L").resize((SIZE, SIZE), Image.LANCZOS)
    low = tiled_blur(lum, SIZE * HIGH_PASS_SHARE)
    px = [l / max(b, 1) for l, b in zip(lum.getdata(), low.getdata())]
    mean = sum(px) / len(px)
    out = [max(0, min(255, round(255 * (0.5 + DETAIL_SPREAD * 0.5 * (p / mean - 1))))) for p in px]
    img = Image.new("L", (SIZE, SIZE))
    img.putdata(out)
    return img


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    chans = {c: detail(src / f"{asset}__Diffuse.jpg") for c, asset in CHANNELS.items()}
    flat = Image.new("L", (SIZE, SIZE), 128)
    opaque = Image.new("L", (SIZE, SIZE), 255)
    Image.merge("RGBA", (chans["R"], chans["G"], flat, opaque)).save(OUT, optimize=True)
    for c, img in chans.items():
        stat = sum(img.getdata()) / (SIZE * SIZE)
        print(f"{c} ({CHANNELS[c]}): mean {stat / 255:.3f}")
    print(f"wrote {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
