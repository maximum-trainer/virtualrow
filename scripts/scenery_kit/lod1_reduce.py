"""`osm-lod1` — the middle-distance rung of an OSM kit building or row,
reduced from its own LOD0 parts (`--lod lod1`).

A mapped city draws thousands of buildings between 120 m and the far rung,
where a window is a few pixels and a sill or cornice none. The simplifier
(`scripts/build-scenery-lod.mjs`) cannot drop a box and keep a building's
bounds, so the reduction works on the recipe's parts instead:

- the volumes that make the silhouette stay as they are: every part at
  least `KEEP_MM` across in two directions (walls, roofs, gable skins,
  towers, oriels), and the long members that read as lines from afar
  (pilasters, storey bands: `LONG_MM`);
- each pane becomes one flat quad on its outer face, two triangles where the
  box spent twelve, if it sits on a wall that stays; a dormer from
  `DORMER_MM` wide stays as one box with its pane, a smaller one goes;
- each chimney (stack and cap) becomes one box;
- trim, frames, sills, cornices, balconies and small dormers go, unless the
  building's footprint or height would move without them: a part that
  reaches past the kept ones by more than `FOOTPRINT_MM` (`HEIGHT_MM` at the
  top or foot) is kept as it is, so the rung keeps LOD0's outline to
  `osmBuildingLod1.test.ts`'s 0.3 m and 0.5 m.

Over `TARGET_SHARE` of LOD0's triangles, the rung gives up detail in turn
until it fits: neighbouring panes of a storey on one wall share a quad by
twos, then threes, then as one band; then the dormers go, then the long
members.
"""
import cadquery as cq

from .config import TESSELLATION_ANGULAR_TOLERANCE, TESSELLATION_TOLERANCE
from .core import to_shape
from .palette import _GLASS, CHIM, OSM_COM_GLAZE

KEEP_MM = 2500
# A long member (a pilaster up the front, a storey band along it) reads as a
# line from afar and costs one box: kept from this length and thickness on.
LONG_MM = 8000
LONG_MIN_MM = 350
FOOTPRINT_MM = 120
HEIGHT_MM = 250
# A pane's host is found this far behind its outer face.
HOST_PROBE_MM = 100
# A dormer at least this wide stays, as a box with its pane; a smaller one goes.
DORMER_MM = 1000
# The share of LOD0's triangles a rung aims under, counted as built (a
# facade pane as the two triangles it ships with); compression trims LOD0
# more than the rung's boxes and quads, so the shipped share comes out a
# few points higher.
TARGET_SHARE = 0.28
# A light model (a row of two small houses) keeps a pane per window up to
# this many triangles: its share hardly costs, and a band across two houses
# reads as a shop front.
MIN_BUDGET = 200
# The detail given up in turn while a rung is over its share.
# `merge`: how many neighbouring panes of a storey's row on one wall share a
# quad (two read as a pair of windows from afar); 0, the whole row, a band.
LADDER = (
    dict(merge=1, dormers=True, long=True),
    dict(merge=2, dormers=True, long=True),
    dict(merge=3, dormers=True, long=True),
    dict(merge=0, dormers=True, long=True),
    dict(merge=0, dormers=False, long=True),
    dict(merge=0, dormers=False, long=False),
)


def _bb(shape):
    b = shape.BoundingBox()
    return (b.xmin, b.ymin, b.zmin, b.xmax, b.ymax, b.zmax)


def _dims(bb):
    return sorted((bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]))


def _union(boxes):
    return tuple(min(b[i] for b in boxes) for i in range(3)) + tuple(max(b[i] for b in boxes) for i in range(3, 6))


def _inside(shape, point):
    try:
        return shape.isInside(cq.Vector(*point), 1.0)
    except Exception:
        return False


def _box(k):
    return cq.Solid.makeBox(k[3] - k[0], k[4] - k[1], k[5] - k[2], cq.Vector(k[0], k[1], k[2]))


def _triangles(shape):
    try:
        return len(shape.tessellate(TESSELLATION_TOLERANCE, TESSELLATION_ANGULAR_TOLERANCE)[1])
    except Exception:
        return 12


# `strip-facade-panes.mjs` keeps two triangles of each facade pane box (this deep).
FACADE_PANE_MM = (220, 260)


def _lod0_triangles(shape, colour, bb):
    """What the part costs in the shipped LOD0."""
    if colour.upper() in _GLASS and FACADE_PANE_MM[0] <= _dims(bb)[0] <= FACADE_PANE_MM[1]:
        return 2
    return _triangles(shape)


def _quad(axis, sign, plane, u0, u1, z0, z1):
    """A pane on the plane `axis` = `plane`, facing `sign` along it."""
    if axis == "y":
        pts = [(u0, plane, z0), (u1, plane, z0), (u1, plane, z1), (u0, plane, z1)]
        flip = sign > 0
    else:
        pts = [(plane, u0, z0), (plane, u1, z0), (plane, u1, z1), (plane, u0, z1)]
        flip = sign < 0
    if flip:
        pts = pts[::-1]
    return cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in pts], close=True))


def _reduce(shapes, boxes, merge, dormers, long):
    full = _union(boxes)
    centre = ((full[0] + full[3]) / 2, (full[1] + full[4]) / 2)
    # A small model (the fire escape, 1.2 m deep) keeps its parts at its own scale.
    keep_mm = min(KEEP_MM, 0.25 * _dims(full)[1])
    kept, dropped, glass, chims = [], [], [], []
    for (s, c), bb in zip(shapes, boxes):
        colour = c.upper()
        dims = _dims(bb)
        if colour in _GLASS:
            glass.append(bb)
        elif colour == CHIM.upper():
            chims.append(bb)
        elif dims[1] >= keep_mm or (long and dims[2] >= LONG_MM and dims[1] >= LONG_MIN_MM):
            kept.append((s, c, bb))
        else:
            dropped.append((s, c, bb))

    # Chimneys: the stack and its cap, touching, as one box.
    clusters = []
    for bb in chims:
        hit = [k for k in clusters if all(bb[i] - 10 <= k[i + 3] and k[i] <= bb[i + 3] + 10 for i in range(3))]
        for k in hit:
            clusters.remove(k)
        clusters.append(_union(hit + [bb]))
    out = [(s, c) for s, c, _ in kept]
    out_boxes = [bb for _, _, bb in kept]
    for k in clusters:
        out.append((_box(k), CHIM))
        out_boxes.append(k)

    # The outline: whatever reaches past what is kept stays.
    def short(b):
        return (b[0] - full[0] > FOOTPRINT_MM or b[1] - full[1] > FOOTPRINT_MM
                or full[3] - b[3] > FOOTPRINT_MM or full[4] - b[4] > FOOTPRINT_MM
                or full[5] - b[5] > HEIGHT_MM or b[2] - full[2] > HEIGHT_MM)
    bodies = [s for s, _, _ in kept]
    for d in sorted(dropped, key=lambda d: -_dims(d[2])[2]):
        s, c, bb = d
        now = _union(out_boxes) if out_boxes else bb
        if not short(now):
            break
        if (bb[0] < now[0] - FOOTPRINT_MM or bb[1] < now[1] - FOOTPRINT_MM or bb[3] > now[3] + FOOTPRINT_MM
                or bb[4] > now[4] + FOOTPRINT_MM or bb[5] > now[5] + HEIGHT_MM or bb[2] < now[2] - HEIGHT_MM):
            out.append((s, c))
            out_boxes.append(bb)
            bodies.append(s)
            dropped.remove(d)

    # Panes: a quad on the outer face of each one whose wall stays.
    walls = {}
    for bb in glass:
        dx, dy, dz = bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]
        if dz <= min(dx, dy):
            continue   # a roof light: gone from afar
        axis = "y" if dy <= dx else "x"
        i = 1 if axis == "y" else 0
        sign = 1 if (bb[i] + bb[i + 3]) / 2 >= centre[i] else -1
        plane = bb[i + 3] if sign > 0 else bb[i]
        probe = [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2]
        probe[i] = plane - sign * (bb[i + 3] - bb[i] + HOST_PROBE_MM)
        if not any(_inside(b, probe) for b in bodies):
            # A dormer's pane keeps its dormer, as one box; a smaller one goes with it.
            host = dormers and next((d for d in dropped if _dims(d[2])[1] >= DORMER_MM and _inside(d[0], probe)), None)
            if not host:
                continue
            dropped.remove(host)
            body = _box(host[2])
            out.append((body, host[1]))
            bodies.append(body)
        u0, u1 = (bb[0], bb[3]) if axis == "y" else (bb[1], bb[4])
        walls.setdefault((axis, sign, round(plane / 100)), []).append((u0, u1, bb[2], bb[5], plane))
    for (axis, sign, _), panes in walls.items():
        rows = {}
        for p in panes:
            rows.setdefault((round(p[2] / 100), round(p[3] / 100)), []).append(p)
        groups = []
        for row in rows.values():
            row.sort(key=lambda p: p[0])
            n = merge or len(row)
            groups += [row[k:k + n] for k in range(0, len(row), n)]
        for row in groups:
            plane = max(p[4] for p in row) if sign > 0 else min(p[4] for p in row)
            out.append((_quad(axis, sign, plane, min(p[0] for p in row), max(p[1] for p in row),
                              min(p[2] for p in row), max(p[3] for p in row)), OSM_COM_GLAZE))
    return out


def reduce_lod1(parts):
    """The LOD1 parts of an OSM building from its LOD0 `parts`."""
    shapes = [(to_shape(o), c) for o, c in parts]
    boxes = [_bb(s) for s, _ in shapes]
    budget = max(MIN_BUDGET, TARGET_SHARE * sum(_lod0_triangles(s, c, bb) for (s, c), bb in zip(shapes, boxes)))
    for step in LADDER:
        out = _reduce(shapes, boxes, **step)
        if sum(_triangles(to_shape(s)) for s, _ in out) <= budget:
            break
    return out


def lod1_of(fn):
    """The builder of `fn`'s LOD1: its parts reduced, its label marked."""
    def build():
        kind, desc, parts = fn()
        return kind, desc.replace(")", ", LOD1)", 1) if ")" in desc else desc + " (LOD1)", reduce_lod1(parts)
    build.__name__ = f"{fn.__name__}_lod1"
    return build
