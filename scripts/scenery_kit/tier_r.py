"""Tier R: hand-measured real-world venue landmarks.

Most tier-r kits come from the monthly llm-cad generation run (#449) and
have no recipe here. A landmark whose generated model is too far from the
real thing is rebuilt by hand in this module, under the same model id, so
the venue anchors in `route-placements.json` keep pointing at it.

Weeks Footbridge (Charles River, Harvard, 1926-27, McKim Mead & White).
Measured 12-13 for Dan:
- Plan from OpenStreetMap / Overture (way 33727088): 108.8 m between the
  inner obelisks, 8.2 m wide, 88.7 m of river at the crossing.
- Elevation from side-on photographs (Wikimedia Commons, Weeks Footbridge
  category), scaled by that 108.8 m: three segmental arches 24.5 / 27.1 /
  24.5 m clear on 5.0 m piers, springing 1.3 m (top of the limestone pier
  plinths), crown undersides 4.75 / 5.0 m; walking deck one continuous hump
  (vertical curve R ~ 490 m), 6.3 m at mid-river and ~4.4 m at the
  abutments; limestone archivolts, scrolled keystones, cornice, balustrade
  (1.1 m) and spandrel medallions on red-brown brick; granite obelisks at
  both ends; eight black lamp posts with white globes over the piers and
  abutments (since 2015).
- Width 25 ft between parapets (Harvard Crimson, 7 Oct 1926).

Dims in mm; X along the bridge (0 at mid-river), Y across, Z up from the
waterline, like every other kit model.
"""
import math

import cadquery as cq

from .config import HQ, LOD
from .palette import (
    WEEKS_BRICK,
    WEEKS_GLOBE,
    WEEKS_GRANITE,
    WEEKS_IRON,
    WEEKS_LIMESTONE,
    WEEKS_STAIN,
)
from .core import box

# ---- Weeks Footbridge measurements (mm) -----------------------------------
WEEKS_DECK_CROWN = 6300          # walking deck at mid-river
WEEKS_DECK_RADIUS = 490_000      # vertical curve of the deck hump
WEEKS_HALF_LENGTH = 55_000       # past the obelisks, so the deck ends carry the ramps
WEEKS_WING_END = 48_100          # end of the brick wing walls
WEEKS_ABUTMENT = 43_050          # abutment faces at the waterline
WEEKS_PIER_IN = 13_550           # pier faces either side of the centre arch
WEEKS_PIER_OUT = 18_550
WEEKS_SPRING = 1_300             # springing line = top of the pier plinths
WEEKS_CENTRE_CROWN = 5_000       # underside of the centre arch at its crown
WEEKS_SIDE_CROWN = 4_750
WEEKS_WIDTH = 8_200              # outside the spandrel faces
WEEKS_ARCHIVOLT = 650            # limestone arch ring, face depth
WEEKS_PROUD = 60                 # how far stone trim stands off the brick
WEEKS_CORNICE = 500
WEEKS_RAIL_TOP = 1_100           # balustrade height above the deck
WEEKS_OBELISK_X = 54_400
WEEKS_LAMP_ABOVE_RAIL = 3_400



def weeks_deck(x):
    """Walking-deck height at `x`: one continuous hump, no flat."""
    return WEEKS_DECK_CROWN - x * x / (2 * WEEKS_DECK_RADIUS)


def _along(x0, x1, step=None):
    # LOD1 is seen from beyond 120 m: a 7 m chord sags < 15 mm on the deck curve.
    step = step or (7_000 if LOD == "lod1" else 2_500)
    n = max(1, math.ceil((x1 - x0) / step))
    return [x0 + (x1 - x0) * i / n for i in range(n + 1)]


def _band(x0, x1, lo, hi, depth, y=0.0):
    """A strip following the deck curve from `lo` to `hi` above it, `depth` thick in Y."""
    xs = _along(x0, x1)
    top = [(x, weeks_deck(x) + hi) for x in xs]
    bottom = [(x, weeks_deck(x) + lo) for x in reversed(xs)]
    return (cq.Workplane("XZ").polyline(top + bottom).close()
            .extrude(depth).translate((0, depth / 2 + y, 0)))


def _segment(x0, x1, crown):
    """The segmental arch through (x0, spring), (mid, crown), (x1, spring): radius, centre z."""
    half = (x1 - x0) / 2
    rise = crown - WEEKS_SPRING
    radius = (half * half + rise * rise) / (2 * rise)
    return radius, crown - radius


def _arch_void(x0, x1, crown, depth):
    cx = (x0 + x1) / 2
    return (cq.Workplane("XZ").moveTo(x0, -10).lineTo(x0, WEEKS_SPRING)
            .threePointArc((cx, crown), (x1, WEEKS_SPRING)).lineTo(x1, -10).close()
            .extrude(depth).translate((0, depth / 2, 0)))


def _archivolt(x0, x1, crown, depth):
    """The limestone ring round an arch: `WEEKS_ARCHIVOLT` deep, radial ends."""
    cx = (x0 + x1) / 2
    radius, cz = _segment(x0, x1, crown)
    half = (x1 - x0) / 2
    s, c = half / radius, math.sqrt(max(0.0, 1 - (half / radius) ** 2))
    outer = radius + WEEKS_ARCHIVOLT
    ax, az = cx - outer * s, cz + outer * c
    bx = cx + outer * s
    return (cq.Workplane("XZ").moveTo(x0, WEEKS_SPRING)
            .threePointArc((cx, crown), (x1, WEEKS_SPRING))
            .lineTo(bx, az)
            .threePointArc((cx, crown + WEEKS_ARCHIVOLT), (ax, az))
            .close()
            .extrude(depth).translate((0, depth / 2, 0)))


def _medallion(x, z, r, depth):
    return (cq.Workplane("XZ").center(x, z).polygon(12 if LOD == "lod1" else 24, 2 * r)
            .extrude(depth).translate((0, depth / 2, 0)))


def _compound(solids):
    return cq.Workplane("XY").add(cq.Compound.makeCompound(solids))


def weeks_footbridge():
    p = []
    W = WEEKS_WIDTH
    trim = W + 2 * WEEKS_PROUD
    arches = (
        (-WEEKS_ABUTMENT, -WEEKS_PIER_OUT, WEEKS_SIDE_CROWN),
        (-WEEKS_PIER_IN, WEEKS_PIER_IN, WEEKS_CENTRE_CROWN),
        (WEEKS_PIER_OUT, WEEKS_ABUTMENT, WEEKS_SIDE_CROWN),
    )

    # Brick body: spandrels, piers and wing walls up to the walking deck,
    # running on past the wing walls as the paved approaches.
    xs = _along(-WEEKS_HALF_LENGTH, WEEKS_HALF_LENGTH)
    outline = ([(-WEEKS_HALF_LENGTH, 0)] + [(x, weeks_deck(x)) for x in xs]
               + [(WEEKS_HALF_LENGTH, 0)])
    body = cq.Workplane("XZ").polyline(outline).close().extrude(W).translate((0, W / 2, 0))
    for x0, x1, crown in arches:
        body = body.cut(_arch_void(x0, x1, crown, W + 400))
    p.append((body, WEEKS_BRICK))

    # Limestone: archivolts, keystones, cornice, plinths, medallion rims.
    stone = []
    seals = []
    for x0, x1, crown in arches:
        stone.append(_archivolt(x0, x1, crown, trim).val())
        cx = (x0 + x1) / 2
        stone.append(box(900, trim + 40, 1_000, (cx, 0, crown + 420)))       # scrolled keystone
    stone.append(_band(-WEEKS_WING_END, WEEKS_WING_END, -WEEKS_CORNICE, 0, trim).val())
    for a, b in ((WEEKS_PIER_IN, WEEKS_PIER_OUT), (WEEKS_ABUTMENT, WEEKS_ABUTMENT + 1_500)):
        for s in (-1, 1):
            lo, hi = sorted((s * a, s * b))
            stone.append(box(hi - lo + 2 * WEEKS_PROUD, trim, WEEKS_SPRING, ((lo + hi) / 2, 0, WEEKS_SPRING / 2)))
    for s in (-1, 1):
        pier = s * (WEEKS_PIER_IN + WEEKS_PIER_OUT) / 2
        for x, z, r in ((pier, 3_400, 1_350), (s * 45_600, 2_350, 900)):   # state seal / VERITAS; plain roundel
            if LOD == "lod1":     # rim and face merge at range: one roundel
                seals.append(_medallion(x, z, r, trim + 80).val())
                continue
            rim = _medallion(x, z, r, trim + 160).cut(_medallion(x, z, r - 220, trim + 200))
            stone.append(rim.val())
            seals.append(_medallion(x, z, r - 220, trim + 80).val())
    p.append((_compound(stone), WEEKS_LIMESTONE))
    p.append((_compound(seals), WEEKS_GRANITE))     # the carved faces read darker than the rims

    # Water stain on the plinths.
    stain = []
    for a, b in () if LOD == "lod1" else ((WEEKS_PIER_IN, WEEKS_PIER_OUT), (WEEKS_ABUTMENT, WEEKS_ABUTMENT + 1_500)):
        for s in (-1, 1):
            lo, hi = sorted((s * a, s * b))
            stain.append(box(hi - lo + 2 * WEEKS_PROUD + 40, trim + 40, 400, ((lo + hi) / 2, 0, 200)))
    if stain:
        p.append((_compound(stain), WEEKS_STAIN))

    # Paving on the walk.
    p.append((_band(-WEEKS_HALF_LENGTH, WEEKS_HALF_LENGTH, 0, 40, W - 800), WEEKS_GRANITE))

    # Balustrades: plinth, top rail, balusters between solid pedestals over
    # each pier, abutment and wing end, and the long inscribed panel over the
    # centre crown ("JOHN W. WEEKS BRIDGE").
    pedestal_x = [s * x for s in (-1, 1) for x in ((WEEKS_PIER_IN + WEEKS_PIER_OUT) / 2, WEEKS_ABUTMENT, WEEKS_WING_END)]
    panel = 7_000
    rail_y = W / 2 - 200
    balustrade = []
    balusters = []
    screens = []
    for y in (-rail_y, rail_y):
        balustrade.append(_band(-WEEKS_OBELISK_X, WEEKS_OBELISK_X, 0, 200, 400, y).val())
        balustrade.append(_band(-WEEKS_OBELISK_X, WEEKS_OBELISK_X, WEEKS_RAIL_TOP - 150, WEEKS_RAIL_TOP, 420, y).val())
        for x in pedestal_x:
            balustrade.append(box(1_300, 460, 1_350, (x, y, weeks_deck(x) + 675)))
        balustrade.append(_band(-panel, panel, 0, WEEKS_RAIL_TOP, 380, y).val())
        if LOD == "lod1":
            # Past 120 m single balusters break into a crawling dotted line:
            # the authored LOD1 draws the run as a shadowed screen.
            screens.append(_band(-WEEKS_OBELISK_X, WEEKS_OBELISK_X, 200, WEEKS_RAIL_TOP - 150, 200, y).val())
            continue
        # Balusters on 420 mm centres: octagons in HQ, square in LOD0, which is
        # the rung seen from the water (the chase camera has the parapet in
        # frame only from ~40 m out, where HQ hands over).
        x = -WEEKS_OBELISK_X + 210
        while x < WEEKS_OBELISK_X:
            if abs(x) > panel and all(abs(x - px) > 800 for px in pedestal_x):
                z = weeks_deck(x) + 200
                if HQ:
                    balusters.append(cq.Workplane("XY").workplane(offset=z).center(x, y)
                                     .polygon(8, 180).extrude(750).val())
                else:
                    balusters.append(box(170, 170, 750, (x, y, z + 375)))
            x += 420
    p.append((_compound(balustrade + balusters), WEEKS_LIMESTONE))
    if screens:
        p.append((_compound(screens), WEEKS_GRANITE))

    # Lamps (2015 on): a black post and white globe on each pier and abutment pedestal.
    posts, globes = [], []
    for y in (-rail_y, rail_y):
        for x in pedestal_x:
            if abs(abs(x) - WEEKS_WING_END) < 1:
                continue
            base = weeks_deck(x) + 1_350
            top = weeks_deck(x) + WEEKS_RAIL_TOP + WEEKS_LAMP_ABOVE_RAIL - 300
            posts.append(box(160, 160, top - base, (x, y, (base + top) / 2)))
            if LOD == "lod1":
                globes.append(box(500, 500, 500, (x, y, top + 250)))
            else:
                globes.append(cq.Workplane("XY").workplane(offset=top).center(x, y)
                              .polygon(12, 560).extrude(500).val())
    p.append((_compound(posts), WEEKS_IRON))
    p.append((_compound(globes), WEEKS_GLOBE))

    # Granite obelisks, a pair at each end either side of the walk.
    obelisks = []
    for sx in (-1, 1):
        x = sx * WEEKS_OBELISK_X
        z0 = weeks_deck(x)
        for y in (-rail_y, rail_y):
            obelisks.append(box(1_300, 1_300, 1_900, (x, y, z0 + 950)))
            shaft = (cq.Workplane("XY").workplane(offset=z0 + 1_900).center(x, y).rect(900, 900)
                     .workplane(offset=4_000).rect(560, 560).loft())
            obelisks.append(shaft.val())
            tip = (cq.Workplane("XY").workplane(offset=z0 + 5_900).center(x, y).rect(560, 560)
                   .workplane(offset=400).rect(20, 20).loft())
            obelisks.append(tip.val())
    p.append((_compound(obelisks), WEEKS_GRANITE))

    return "r/142", "108800 x 8200 x 7400mm (Weeks Footbridge, measured)", p


def weeks_footbridge_166():
    """The same bridge in the venue kit of rownative course 166."""
    _, dims, parts = weeks_footbridge()
    return "r/166", dims, parts
