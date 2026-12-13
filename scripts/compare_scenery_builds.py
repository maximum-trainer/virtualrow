"""Compare two `build_scenery.py` output trees GLB by GLB (#1141 FR2).

    python3 scripts/compare_scenery_builds.py <before-dir> <after-dir>

Exits 0 when both trees hold the same GLB files and every pair is
byte-identical once the node names are masked. CadQuery's assembly export
names each node with a fresh time-based UUID, so two runs of the *same*
script never agree on those 36 bytes; everything else must match exactly.
"""
import hashlib
import re
import sys
from pathlib import Path

UUID = re.compile(rb"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def masked(path: Path) -> bytes:
    return UUID.sub(b"U" * 36, path.read_bytes())


def main(before: Path, after: Path) -> int:
    a = sorted(p.relative_to(before) for p in before.rglob("*.glb"))
    b = sorted(p.relative_to(after) for p in after.rglob("*.glb"))
    only = sorted(set(a) ^ set(b))
    differ = [str(f) for f in a if f in set(b) and masked(before / f) != masked(after / f)]
    raw = sum((before / f).read_bytes() == (after / f).read_bytes() for f in a if f in set(b))
    print(f"{len(a)} vs {len(b)} GLBs; {raw} raw-identical; {len(a) - len(only) - len(differ)} identical with node UUIDs masked")
    for f in only:
        print(f"  only in one tree: {f}")
    for f in differ:
        ha = hashlib.sha256(masked(before / f)).hexdigest()[:12]
        hb = hashlib.sha256(masked(after / f)).hexdigest()[:12]
        print(f"  differs: {f} ({ha} != {hb})")
    return 1 if only or differ else 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))
