"""Command line, output paths and tessellation settings, parsed once at import.

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401


# #973 FR1 / D3-a — the HQ near-rung is authored from the same CadQuery
# source as LOD0, at a tighter OCCT deflection pair, and written to
# `<name>.lod0_hq.glb` beside the LOD0 so `generate-scenery-manifest.mjs`
# attaches it to the parent entry (see FR2 + FR3 in #973). Any other `--lod`
# value (default `lod0`) keeps the historic tolerance and filename.
#
# #1015 — the LOD0 pair is set by `--detail {low,medium,high,ultra}`,
# mirroring the vocabulary llm-cad #53 adopted; `medium` reproduces the
# earlier output byte-for-byte and stays the default, because a `high`
# LOD0 put Willowbrook at 3.1 M triangles on the `high` tier (budget
# 750 K). The smooth silhouettes live in the HQ near-rung instead, which
# keeps its fixed (0.025, 0.05) pair and is drawn on extra-high inside
# 40 m only.
#
# Parsed off argv before OUTPUT_DIR / ONLY so the caller can pass either
# flag anywhere:
#   scripts/build_scenery.py <out> [<id>...] [--lod {lod0,hq}] [--detail {low,medium,high,ultra}]
_argv = list(sys.argv[1:])

if "--lod" in _argv:
    _i = _argv.index("--lod")
    LOD = _argv[_i + 1] if _i + 1 < len(_argv) else "lod0"
    del _argv[_i : _i + 2]
else:
    LOD = "lod0"

if LOD not in ("lod0", "hq", "lod1"):
    print(f"error: --lod must be lod0, hq or lod1, got {LOD!r}", file=sys.stderr)
    sys.exit(2)

# `medium` (the default) is byte-identical to the LOD0 pair used since
# #973; `ultra` on LOD0 lands at the HQ pair. Values are OCCT linear / angular deflection, mm and radians.
_DETAIL_LOD0 = {
    "low":    (0.2,   0.4),
    "medium": (0.1,   0.2),
    "high":   (0.05,  0.1),
    "ultra":  (0.025, 0.05),
}

if "--detail" in _argv:
    _i = _argv.index("--detail")
    DETAIL = _argv[_i + 1] if _i + 1 < len(_argv) else "medium"
    del _argv[_i : _i + 2]
else:
    DETAIL = "medium"

if DETAIL not in _DETAIL_LOD0:
    print(
        f"error: --detail must be one of {sorted(_DETAIL_LOD0)}, got {DETAIL!r}",
        file=sys.stderr,
    )
    sys.exit(2)

# #1040 FR1 — opt-in per-vertex ambient-occlusion bake. Writes the custom
# glTF attribute `_AO` (SCALAR, UNSIGNED_BYTE, normalized) alongside the
# existing POSITION / NORMAL / TEXCOORD_0 accessors; the engine applies
# it as `shade *= mix(1.0, ao, aoStrength)` (loader in glbLoader.ts,
# mix in sceneryMesh.wgsl). Kept off by default so the pre-#1040 build
# is byte-identical: CI runs `--bake-ao` once a kit refresh lands.
#
# Samples per vertex balance noise vs time; 16 is the floor that keeps
# trunk / eave / arch creases from reading as speckle. The ray origin
# offsets the vertex slightly along its normal to dodge self-hits.
if "--bake-ao" in _argv:
    BAKE_AO = True
    _argv.remove("--bake-ao")
else:
    BAKE_AO = False

AO_SAMPLES = int(os.environ.get("SCENERY_AO_SAMPLES", "16"))

# #1040 FR1 — kit-schema version written into each GLB's `asset.extras`
# so the loader can tell baked rungs from pre-#1040 ones at a glance.
# Bump when the baked attribute set changes.
KIT_SCHEMA_VERSION = 2 if BAKE_AO else 1

# #973 D3-a — the tier-E / tier-D-ready OCCT 7.8+ pair for HQ stays fixed.
# For LOD0 the pair comes from the --detail preset; `medium` reproduces
# the pre-#1015 output.
if LOD == "hq":
    TESSELLATION_TOLERANCE = 0.025
    TESSELLATION_ANGULAR_TOLERANCE = 0.05
else:
    TESSELLATION_TOLERANCE, TESSELLATION_ANGULAR_TOLERANCE = _DETAIL_LOD0[DETAIL]

# `.lod0_hq` suffixes the GLB filename when LOD is hq; LOD0 writes `<name>.glb`.
# `--lod lod1` builds only the models with an authored far form (LOD1_MODELS).
GLB_SUFFIX = {"hq": ".lod0_hq.glb", "lod1": ".lod1.glb"}.get(LOD, ".glb")

OUTPUT_DIR = Path(_argv[0]) if len(_argv) > 0 else Path("./output")

ONLY = set(_argv[1:]) if len(_argv) > 1 else None

# STEP files are CAD provenance, not web assets: vite copies public/ into dist
# verbatim, so a .step written beside the .glb is shipped to every browser that
# cannot read it. Keep the sources outside the served tree (issue #232).
CAD_OUTPUT_DIR = Path(os.environ.get("SCENERY_CAD_DIR", "./assets-src/scenery"))

# The multi-view renders are provenance too, and they were the larger half of
# the problem: 133 PNGs, 39 MB, written beside the GLBs and shipped to every
# browser that loads one 90 kB model (issue #332). Nothing in the app or the
# docs ever referenced them. Since #1363 the folder is gitignored: the previews
# are local review output, re-created on every run, never committed.
RENDERS_DIR = Path(os.environ.get("SCENERY_RENDERS_DIR", "./assets-src/scenery/renders"))

for d in (OUTPUT_DIR, RENDERS_DIR, CAD_OUTPUT_DIR):
    d.mkdir(parents=True, exist_ok=True)

def hx(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)

def to_shape(obj):
    """Accept a Workplane or Shape, return a Shape."""
    return obj.val() if isinstance(obj, cq.Workplane) else obj

# ============================================================
# HQ near-rung detail (`--lod hq`)
# ============================================================
# The HQ rung is drawn inside 40 m on extra-high, where a box with a flat
# colour reads as a box. These helpers add the parts a rower that close can
# see (planks, balusters, glazing bars, braces, fittings). They never run
# for LOD0, so every other rung stays byte-identical, and they keep to the
# LOD0 footprint and roofline so the swap at 40 m adds detail without
# moving the silhouette.
HQ = LOD == "hq"
