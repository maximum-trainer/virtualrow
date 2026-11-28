#!/usr/bin/env python3
"""
#916 FR2 — the bark texture set the tier-e trunks (and the llm-cad-generated
tier-r trees) sample.

Four families, from #847 D3-a: deciduous, coniferous, birch, palm. Each one
is a 256×256 seamless albedo tile, written as a PNG and transcoded to KTX2
(UASTC → BC7) alongside, by `basisu` (devDependency `basis_universal`).
Four KTX2 files × ~65 KB BC7 is comfortably under #847 NFR2's 1 MB bark cap.

The tiles are procedural: layered Perlin-style value noise warped along the
trunk axis, with family-specific grooves and spots. Procedural because the
set is a reference the llm-cad run (#919) and a laptop-regenerated
`build_scenery.py` will later use as the material a trunk primitive points
at; a committed, reproducible source avoids tying the kit to a Poly Haven
download and keeps the LICENSES.md row CC0 (authored for virtualrow). The
real asset-authoring pass can replace the four PNGs with photographs later;
the engine side does not care where the bytes came from.

The PNG is Y-flipped to match `build-ktx2.mjs`'s `-y_flip` for every other
flora texture, so the shader samples with GPU-conventional UV origin.

Usage (build time; not run by CI):
    python3 scripts/build_bark_textures.py

Writes `public/assets/flora/bark/<family>.{png,ktx2}` and
`public/assets/flora/bark/sources.json`.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/flora/bark"
BASISU = ROOT / "node_modules/basis_universal/bin/basisu"

TILE = 256

# Family hex palettes — mid tones at display-referred brightness. The engine's
# ACES pass crushes linear values near 0, so pick values the shader can read
# (crown/trunk guidance in `vegetationPalette.ts`).
FAMILIES = {
    # Grey-brown furrowed bark: oak, plane, maple, poplar, alder, willow.
    "deciduous": {
        "base": (0.44, 0.34, 0.24),
        "dark": (0.20, 0.14, 0.08),
        "light": (0.68, 0.56, 0.42),
        "groove": "vertical",
        "spots": 0.05,
    },
    # Red-brown scaly bark: pine, spruce, fir.
    "coniferous": {
        "base": (0.46, 0.26, 0.14),
        "dark": (0.22, 0.11, 0.05),
        "light": (0.72, 0.48, 0.30),
        "groove": "plates",
        "spots": 0.00,
    },
    # Papery white with dark lenticels: birch.
    "birch": {
        "base": (0.86, 0.84, 0.80),
        "dark": (0.12, 0.10, 0.08),
        "light": (0.98, 0.96, 0.92),
        "groove": "horizontal",
        "spots": 0.25,
    },
    # Fibrous ringed trunk: palm. Horizontal bands with darker clefts.
    "palm": {
        "base": (0.44, 0.30, 0.18),
        "dark": (0.18, 0.12, 0.06),
        "light": (0.64, 0.46, 0.28),
        "groove": "rings",
        "spots": 0.10,
    },
}

SEED_BASE = 916  # issue number; deterministic across machines.


def value_noise(w: int, h: int, period: int, seed: int) -> np.ndarray:
    """Seamless value noise at the given lattice period, bilinearly upsampled."""
    rng = np.random.default_rng(seed)
    cells_x = max(1, w // period)
    cells_y = max(1, h // period)
    # Lattice wraps so the output tile tiles cleanly (seamless at build time).
    lattice = rng.random((cells_y + 1, cells_x + 1))
    lattice[-1] = lattice[0]
    lattice[:, -1] = lattice[:, 0]
    y = np.linspace(0, cells_y, h, endpoint=False)
    x = np.linspace(0, cells_x, w, endpoint=False)
    y0 = np.floor(y).astype(int)
    x0 = np.floor(x).astype(int)
    ty = (y - y0)[:, None]
    tx = (x - x0)[None, :]
    # Smoothstep for lattice interpolation.
    ty = ty * ty * (3 - 2 * ty)
    tx = tx * tx * (3 - 2 * tx)
    a = lattice[y0[:, None], x0[None, :]]
    b = lattice[y0[:, None], x0[None, :] + 1]
    c = lattice[y0[:, None] + 1, x0[None, :]]
    d = lattice[y0[:, None] + 1, x0[None, :] + 1]
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty


def fbm(w: int, h: int, octaves: int, period: int, seed: int) -> np.ndarray:
    """Fractional Brownian motion: octaves of value noise, each half period, half gain."""
    out = np.zeros((h, w), dtype=np.float64)
    amp = 1.0
    norm = 0.0
    for o in range(octaves):
        p = max(2, period // (1 << o))
        out += amp * value_noise(w, h, p, seed + o * 17)
        norm += amp
        amp *= 0.55
    return out / norm


def grooves(w: int, h: int, mode: str, seed: int) -> np.ndarray:
    """Family-specific groove layer. Values in [0, 1], 1 = deepest crease."""
    if mode == "vertical":
        # Warped vertical stripes — bark furrows down the trunk.
        warp = fbm(w, h, octaves=3, period=32, seed=seed) - 0.5
        cols = np.arange(w)[None, :] / w
        theta = (cols + 0.08 * warp) * 2 * np.pi * 6
        base = 0.5 + 0.5 * np.cos(theta)
        return np.clip(base ** 2.2, 0.0, 1.0)
    if mode == "plates":
        # Irregular polygonal plates — pine bark.
        n = fbm(w, h, octaves=4, period=28, seed=seed)
        edges = np.abs(n - 0.5)
        return np.clip(1.0 - edges * 4.0, 0.0, 1.0)
    if mode == "horizontal":
        # Papery horizontal grain — birch.
        warp = fbm(w, h, octaves=2, period=48, seed=seed) - 0.5
        rows = np.arange(h)[:, None] / h
        theta = (rows + 0.04 * warp) * 2 * np.pi * 10
        return np.clip(0.5 + 0.5 * np.cos(theta), 0.0, 1.0)
    if mode == "rings":
        # Palm trunk rings: horizontal bands with darker clefts.
        warp = fbm(w, h, octaves=2, period=64, seed=seed) - 0.5
        rows = np.arange(h)[:, None] / h
        theta = (rows + 0.03 * warp) * 2 * np.pi * 12
        return np.clip((0.5 + 0.5 * np.cos(theta)) ** 0.6, 0.0, 1.0)
    raise ValueError(f"unknown groove mode {mode!r}")


def dots(w: int, h: int, density: float, seed: int) -> np.ndarray:
    """Sparse darker spots (birch lenticels, mossy specks)."""
    if density <= 0:
        return np.zeros((h, w), dtype=np.float64)
    rng = np.random.default_rng(seed)
    n = int(density * 400)
    cx = rng.integers(0, w, size=n)
    cy = rng.integers(0, h, size=n)
    out = np.zeros((h, w), dtype=np.float64)
    for x, y in zip(cx, cy):
        r = rng.integers(2, 5)
        yy, xx = np.ogrid[-r : r + 1, -r : r + 1]
        mask = (xx * xx + yy * yy) <= r * r
        y0 = (y - r) % h
        x0 = (x - r) % w
        ys = (np.arange(-r, r + 1) + y) % h
        xs = (np.arange(-r, r + 1) + x) % w
        for dy, row in enumerate(mask):
            yr = ys[dy]
            for dx, m in enumerate(row):
                if m:
                    out[yr, xs[dx]] = 1.0
    return out


def family_tile(family: str) -> np.ndarray:
    cfg = FAMILIES[family]
    seed = SEED_BASE + hash(family) % 1000
    coarse = fbm(TILE, TILE, octaves=4, period=64, seed=seed)
    fine = fbm(TILE, TILE, octaves=3, period=8, seed=seed + 1001)
    groove = grooves(TILE, TILE, cfg["groove"], seed + 2001)
    spots = dots(TILE, TILE, cfg["spots"], seed + 3001)

    base = np.array(cfg["base"], dtype=np.float64)
    dark = np.array(cfg["dark"], dtype=np.float64)
    light = np.array(cfg["light"], dtype=np.float64)

    # Light-to-base mix by the coarse noise, then darken into the grooves and
    # fine noise.
    mix = 0.45 + 0.55 * coarse
    albedo = light * mix[..., None] + base * (1 - mix)[..., None]
    shade = 0.35 * groove + 0.20 * fine
    albedo = albedo * (1 - shade[..., None])
    albedo = albedo * (1 - 0.6 * spots[..., None]) + dark * (0.6 * spots[..., None])
    return np.clip(albedo, 0.0, 1.0)


def write_png(path: Path, rgb: np.ndarray) -> None:
    arr = (rgb * 255).round().astype(np.uint8)
    # Match `-y_flip` in build-ktx2.mjs: flip the PNG rows so the KTX2 encoder
    # sees the same orientation the shader samples.
    arr = np.flipud(arr)
    Image.fromarray(arr, "RGB").save(path, optimize=True)


def encode_ktx2(png: Path, ktx2: Path) -> None:
    args = [
        str(BASISU),
        "-uastc",
        "-ktx2",
        "-mipmap",
        "-no_multithreading",
        "-output_file",
        str(ktx2),
        str(png),
    ]
    res = subprocess.run(args, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + res.stderr)
        raise SystemExit(f"basisu failed: {png}")


def main() -> None:
    if not BASISU.exists():
        raise SystemExit(f"missing {BASISU}; run `npm install`.")
    OUT.mkdir(parents=True, exist_ok=True)
    sources = []
    total_ktx2 = 0
    for family in FAMILIES:
        png = OUT / f"{family}.png"
        ktx2 = OUT / f"{family}.ktx2"
        print(f"==> {family}")
        tile = family_tile(family)
        write_png(png, tile)
        encode_ktx2(png, ktx2)
        bytes_png = png.stat().st_size
        bytes_ktx2 = ktx2.stat().st_size
        total_ktx2 += bytes_ktx2
        sources.append(
            {
                "family": family,
                "size": TILE,
                "ktx2": ktx2.name,
                "png": png.name,
                "ktx2_bytes": bytes_ktx2,
                "png_bytes": bytes_png,
                "generator": "scripts/build_bark_textures.py",
                "seed": SEED_BASE + hash(family) % 1000,
            }
        )
        print(f"    PNG  {bytes_png:>7} B   KTX2 {bytes_ktx2:>7} B")
    (OUT / "sources.json").write_text(
        json.dumps(
            {
                "licence": "CC0 1.0",
                "origin": "Procedural, authored for virtualrow (#916).",
                "families": sources,
                "total_ktx2_bytes": total_ktx2,
            },
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    cap = 1024 * 1024
    print(f"TOTAL KTX2 {total_ktx2} B (cap {cap} B)")
    if total_ktx2 > cap:
        raise SystemExit("bark set over 1 MB (#847 NFR2).")


if __name__ == "__main__":
    main()
