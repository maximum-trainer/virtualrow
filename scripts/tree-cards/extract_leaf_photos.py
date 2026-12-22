#!/usr/bin/env python3
"""
`leaf-photo` (docs/graphics-roadmap.md, phase 2) — cut single leaves out of
an ambientCG leaf set (CC0) into small greyscale sprites for the leaf-card
atlas (`leafAtlas.mjs`, `paintLeafAtlas(..., { photos })`).

    python3 scripts/tree-cards/extract_leaf_photos.py <set-dir> <out-dir> [--size 128]

Each leaf is a connected region of the set's opacity map. It is turned so
its long axis runs along +x (the painter's leaf direction), stem at x = 0, cropped, scaled
so its length is `--size` px, and written as `<set>-<n>.png`: luminance in
the grey channels (normalised to a mean of 0.82, the painted leaves' tone,
so a tree's own tint still sets the colour) and the opacity as alpha.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

MEAN_TONE = 0.82


def srgb_to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def extract(set_dir: Path, out_dir: Path, size: int) -> list[Path]:
    colour = next(set_dir.glob('*_Color.jpg'))
    opacity = next(set_dir.glob('*_Opacity.jpg'))
    name = set_dir.name
    rgb = np.asarray(Image.open(colour).convert('RGB'), dtype=np.float64) / 255
    alpha = np.asarray(Image.open(opacity).convert('L'), dtype=np.float64) / 255
    lin = srgb_to_linear(rgb)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    labels, count = ndimage.label(alpha > 0.5)
    sizes = ndimage.sum(np.ones_like(alpha), labels, range(1, count + 1))
    keep = [i + 1 for i, s in enumerate(sizes) if s > 0.15 * sizes.max()]
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for n, label in enumerate(keep):
        ys, xs = np.nonzero(labels == label)
        # The long axis, from the covariance of the leaf's pixels.
        cov = np.cov(np.stack([xs, ys]))
        vals, vecs = np.linalg.eigh(cov)
        major = vecs[:, np.argmax(vals)]
        angle = np.degrees(np.arctan2(major[1], major[0]))
        y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        pad = 4
        y0, x0 = max(0, y0 - pad), max(0, x0 - pad)
        y1, x1 = min(alpha.shape[0], y1 + pad), min(alpha.shape[1], x1 + pad)
        mask = (labels[y0:y1, x0:x1] == label) | (alpha[y0:y1, x0:x1] > 0.02) & ndimage.binary_dilation(labels[y0:y1, x0:x1] == label, iterations=2)
        a = np.where(mask, alpha[y0:y1, x0:x1], 0)
        g = lum[y0:y1, x0:x1]
        tone = (g * a).sum() / max(a.sum(), 1e-6)
        g = g * (srgb_to_linear(np.array(MEAN_TONE)) / max(tone, 1e-6))
        grey = (linear_to_srgb(g) * 255).round().astype(np.uint8)
        rgba = np.dstack([grey, grey, grey, (a * 255).round().astype(np.uint8)])
        img = Image.fromarray(rgba, 'RGBA').rotate(angle, resample=Image.BICUBIC, expand=True)
        img = img.crop(img.getbbox())
        # The stem to the left (x = 0), where the painter roots a leaf: the
        # stem is the end with the longer run of columns under 8 % of the
        # leaf's width.
        cols = (np.asarray(img)[:, :, 3] > 127).sum(axis=0)
        thin = cols < 0.08 * cols.max()
        run = lambda c: int(np.argmax(~c)) if (~c).any() else len(c)
        if run(thin[::-1]) > run(thin):
            img = img.transpose(Image.FLIP_LEFT_RIGHT)
        img = img.resize((size, max(1, round(img.height * size / img.width))), Image.LANCZOS)
        path = out_dir / f'{name}-{n}.png'
        img.save(path)
        written.append(path)
    return written


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    size = int(sys.argv[sys.argv.index('--size') + 1]) if '--size' in sys.argv else 128
    for p in extract(Path(sys.argv[1]), Path(sys.argv[2]), size):
        print(p)
