"""
Colour-aware batch builder for virtualrow scenery assets (issue #216).
Each model is a list of (cadquery object, hex colour) parts.
Exports coloured GLB + STEP, renders a coloured multi-view PNG.
All dims in mm; Z=0 at waterline contact; +Y faces water; centred on X/Y.

The recipes live in the `scenery_kit` package beside this file, one module
per kit tier (#1141 FR2): `config` (this command line), `palette`, `core`
(geometry, tessellation, render, export, HQ detail), `tier_a` … `tier_l`,
`tier_d_osm`, and `registry` (model id → builder, in build order). This
file is only the command line; its flags and output are unchanged:

  scripts/build_scenery.py <out> [<id>...] [--lod {lod0,hq,lod1}] [--detail {low,medium,high,ultra}] [--bake-ao]
"""
import traceback

from scenery_kit.config import LOD, ONLY, OUTPUT_DIR
from scenery_kit.core import build
from scenery_kit.registry import LOD1_MODELS, MODELS

if __name__ == "__main__":
    ok=fail=0
    for name, fn in (LOD1_MODELS if LOD == "lod1" else MODELS).items():
        if ONLY and name not in ONLY:
            continue
        try:
            tier, dims, parts = fn()
        except Exception as e:
            print(f"\n{name}\n  BUILD FN FAILED: {e}"); traceback.print_exc(); fail+=1; continue
        if build(name, tier, dims, parts):
            ok+=1
        else:
            fail+=1
    print(f"\n{'='*64}\nDone: {ok} ok, {fail} failed\n{OUTPUT_DIR}")
