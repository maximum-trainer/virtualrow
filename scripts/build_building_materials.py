#!/usr/bin/env python3
"""
#846 FR1, FR2, FR7 - build the building material slices from Poly Haven maps.

Each building profile gets one 512x512 slice (FR1), as two maps (FR2):

  albedo-<profile>.png  RGB = albedo *detail* (sRGB), A = roughness
  normal-<profile>.png  RGB = tangent-space normal (OpenGL convention), A = 255

and the same two as UASTC KTX2 (`.ktx2`) the engine transcodes to BC7 on
`high`+. A slice holds four 256x256 tiles: the profile's two facades down the
left half, its two roofs down the right (`src/lib/scenery/buildingMaterials.ts`
is the layout's source of truth and lists which material goes where).

The albedo is a detail map: each material's luminance over its own mean,
scaled to a mean of 0.5, keeping a third of its own colour variation, so the
building's palette supplies the hue.
Each source image is a seamless tile, resampled whole, so the tiles still wrap.

Sources are Poly Haven's CC0 textures at 1k (diffuse, OpenGL normal,
roughness), downloaded once by hand into a folder of
`<asset>__Diffuse.jpg`, `<asset>__nor_gl.jpg`, `<asset>__Rough.jpg`
(`https://api.polyhaven.com/files/<asset>` lists the URLs). They are not
committed.

Usage (build time, not run by CI):
    python3 scripts/build_building_materials.py <folder of Poly Haven maps>
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/buildings"
MATERIALS_TS = ROOT / "src/lib/scenery/buildingMaterials.ts"
TILE = 256
DETAIL_MEAN = 0.5
# Share of each material's own colour variation the detail map keeps (brick
# against mortar, weathered tiles); the rest of the hue is the palette's.
CHROMA_KEEP = 0.35
# Materials whose photograph runs the wrong way for a wall: corrugated sheet
# cladding runs its ribs vertically.
ROTATE_90 = {"corrugated"}


def flat(img):
    return img.get_flattened_data() if hasattr(img, "get_flattened_data") else img.getdata()


def read_layout():
    """Parse MATERIAL_SOURCES and BUILDING_MATERIAL_SLICES out of the TS module (one source of truth)."""
    ts = MATERIALS_TS.read_text(encoding="utf-8")
    sources_block = re.search(r"MATERIAL_SOURCES[^=]*=\s*\{(.*?)\};", ts, re.S).group(1)
    sources = dict(re.findall(r"'?([\w-]+)'?:\s*'([\w]+)'", sources_block))
    slices_block = re.search(r"BUILDING_MATERIAL_SLICES[^=]*=\s*\[(.*?)\];", ts, re.S).group(1)
    slices = []
    for facades, roofs in re.findall(r"facades:\s*\[([^\]]*)\],\s*roofs:\s*\[([^\]]*)\]", slices_block):
        slices.append((re.findall(r"'([\w-]+)'", facades), re.findall(r"'([\w-]+)'", roofs)))
    return sources, slices


def to_linear(c):
    c /= 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def to_srgb8(c):
    c = max(0.0, min(1.0, c))
    s = c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    return int(round(s * 255))


LIN = [to_linear(float(i)) for i in range(256)]


def detail_tile(src: Path) -> Image.Image:
    """Luminance detail at a mean of DETAIL_MEAN, keeping CHROMA_KEEP of the material's own colour variation."""
    img = Image.open(src).convert("RGB").resize((TILE, TILE), Image.LANCZOS)
    px = [tuple(LIN[v] for v in p) for p in flat(img)]
    lum = [0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in px]
    mean_l = sum(lum) / len(lum)
    chroma = [[1 + (p[c] / max(l, 1e-4) - 1) * CHROMA_KEEP for c in range(3)] for p, l in zip(px, lum)]
    mean_c = [sum(ch[c] for ch in chroma) / len(chroma) for c in range(3)]
    out = [
        tuple(to_srgb8(l / max(mean_l, 1e-4) * DETAIL_MEAN * ch[c] / mean_c[c]) for c in range(3))
        for l, ch in zip(lum, chroma)
    ]
    tile = Image.new("RGB", (TILE, TILE))
    tile.putdata(out)
    return tile


def grey_tile(src: Path) -> Image.Image:
    return Image.open(src).convert("L").resize((TILE, TILE), Image.LANCZOS)


def normal_tile(src: Path) -> Image.Image:
    img = Image.open(src).convert("RGB").resize((TILE, TILE), Image.LANCZOS)
    out = []
    for r, g, b in flat(img):
        x, y, z = r / 127.5 - 1, g / 127.5 - 1, b / 127.5 - 1
        length = max((x * x + y * y + z * z) ** 0.5, 1e-6)
        out.append(tuple(int(round((v / length + 1) * 127.5)) for v in (x, y, z)))
    tile = Image.new("RGB", (TILE, TILE))
    tile.putdata(out)
    return tile


def basisu() -> str:
    for base in (ROOT, ROOT.parent.parent.parent):
        for name in ("basisu.exe", "basisu"):
            p = base / "node_modules/basis_universal/bin" / name
            if p.exists():
                return str(p)
    found = shutil.which("basisu")
    if not found:
        sys.exit("basisu not found: run npm install")
    return found


def main() -> None:
    src = Path(sys.argv[1])
    sources, slices = read_layout()
    OUT.mkdir(parents=True, exist_ok=True)
    tool = basisu()
    manifest = []
    for profile, (facades, roofs) in enumerate(slices):
        albedo = Image.new("RGBA", (TILE * 2, TILE * 2))
        normal = Image.new("RGBA", (TILE * 2, TILE * 2), (128, 128, 255, 255))
        for col, names in ((0, facades), (1, roofs)):
            for row, name in enumerate(names):
                asset = sources[name]
                rgb = detail_tile(src / f"{asset}__Diffuse.jpg")
                rough = grey_tile(src / f"{asset}__Rough.jpg")
                n = normal_tile(src / f"{asset}__nor_gl.jpg")
                if name in ROTATE_90:
                    rgb, rough, n = (im.transpose(Image.Transpose.ROTATE_90) for im in (rgb, rough, n))
                    # Rotating the image turns the tangent frame: (x, y) -> (y, -x) in the map.
                    n = Image.merge("RGB", (n.getchannel("G"), Image.eval(n.getchannel("R"), lambda v: 255 - v), n.getchannel("B")))
                tile = rgb.convert("RGBA")
                tile.putalpha(rough)
                albedo.paste(tile, (col * TILE, row * TILE))
                normal.paste(n.convert("RGBA"), (col * TILE, row * TILE))
                manifest.append({"profile": profile, "tile": [col, row], "material": name, "polyhaven": asset})
        for kind, img, extra in (("albedo", albedo, []), ("normal", normal, ["-linear", "-normal_map"])):
            png = OUT / f"{kind}-{profile}.png"
            img.save(png, optimize=True)
            ktx = OUT / f"{kind}-{profile}.ktx2"
            args = [tool, "-uastc", "-ktx2", "-mipmap", "-uastc_rdo_l", "2", "-no_multithreading", *extra, "-output_file", str(ktx), str(png)]
            res = subprocess.run(args, capture_output=True, text=True)
            if res.returncode != 0:
                sys.exit(f"basisu failed on {png}:\n{res.stdout}\n{res.stderr}")
            print(f"{png.name} {png.stat().st_size} B, {ktx.name} {ktx.stat().st_size} B")
    (OUT / "sources.json").write_text(json.dumps({"licence": "CC0 1.0", "source": "https://polyhaven.com", "tiles": manifest}, indent=1) + "\n")


if __name__ == "__main__":
    main()
