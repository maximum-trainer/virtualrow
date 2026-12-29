"""Tier R: hand-measured real-world venue landmarks.

Most tier-r kits come from the monthly llm-cad generation run (#449) and
have no recipe here. A landmark whose generated model is too far from the
real thing is rebuilt by hand in this module, under the same model id, so
the venue anchors in `route-placements.json` keep pointing at it.

Weeks Footbridge (Charles River, Harvard, 1926-27, McKim Mead & White).
Measured 12-13 for the maintainer:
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
    DUN_BRICK,
    DUN_DARK,
    DUN_GLASS,
    DUN_GOLD,
    DUN_SLATE,
    DUN_STONE,
    DUN_WHITE,
    WEEKS_BRICK,
    WEEKS_GLOBE,
    WEEKS_GRANITE,
    WEEKS_IRON,
    WEEKS_LIMESTONE,
    WEEKS_STAIN,
)
from .core import _ball, _frustum, box, gable, pyramid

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


# ---- Dunster House (Charles River, Harvard, 1930, Shepley Rutan & Coolidge) --
# The generated model was a windowless brick box. Georgian Revival: red brick
# on a limestone base, four storeys of white-framed sash windows, a slate
# roof with dormers, and over the gate on the river front the clock tower
# after Tom Tower (Christ Church, Oxford): brick shaft, clock, an octagonal
# white lantern and a red ogee dome. The kit's envelope is kept (40 m along
# the river, 14 m deep, 40.5 m to the vane) so the venue anchor still fits.
# X along the front, +Y toward the river, Z up; mm.
DUN_HALF = 20_000
DUN_DEPTH = 14_000
DUN_EAVES = 15_600
DUN_TOWER = 7_200            # tower shaft, square
DUN_TOWER_FRONT = 8_250      # tower face, proud of the river front
DUN_TOWER_TOP = 28_000


def _dun_window(glass, frame, w, h, x, y, z, axis):
    """A sash window on a wall facing +/-`axis`: glass, white frame, a sill and a
    meeting rail, standing off the brick at (x, y, z)."""
    s = 1 if (y if axis == "y" else x) >= 0 else -1

    def b(wd, dp, ht, along, out, up):
        if axis == "y":
            return box(wd, dp, ht, (x + along, y + s * out, z + up))
        return box(dp, wd, ht, (x + s * out, y + along, z + up))

    glass.append(b(w, 40, h, 0, 30, 0))
    frame.extend([
        b(w + 220, 70, 110, 0, 35, h / 2 + 55),
        b(w + 300, 160, 100, 0, 80, -h / 2 - 50),
        b(110, 70, h, -w / 2 - 55, 35, 0),
        b(110, 70, h, w / 2 + 55, 35, 0),
        b(w, 60, 60, 0, 50, 0),
    ])


def _harvard_house(half, tower_centre, tower_top, cap):
    """A Neo-Georgian Harvard house: brick block with sash windows on every
    face, hipped slate roof with dormers, and a clock tower whose centre is
    `tower_centre` across (proud of the river front, or rising from the roof)."""
    p = []
    glass, frame, stone, brick, dark, white = [], [], [], [], [], []
    H, D = half, DUN_DEPTH / 2
    tc = tower_centre
    tower_front = tc + DUN_TOWER / 2
    proud = tower_front > D

    brick.append(box(2 * H, 2 * D, DUN_EAVES, (0, 0, DUN_EAVES / 2)))
    stone.append(box(2 * H + 200, 2 * D + 200, 1_200, (0, 0, 600)))         # base
    stone.append(box(2 * H + 100, 2 * D + 100, 250, (0, 0, 4_400)))         # string course
    white.append(box(2 * H + 500, 2 * D + 500, 500, (0, 0, DUN_EAVES + 250)))  # cornice

    # Hipped slate roof with a dormer every 5 m on both slopes.
    roof = (cq.Workplane("XY").workplane(offset=DUN_EAVES + 500).rect(2 * H + 400, 2 * D + 400)
            .workplane(offset=5_000).rect(2 * H - 13_000, 400).loft().val())
    p.append((roof, DUN_SLATE))
    slate = []
    for x in range(-(H - 5_000), H - 5_000 + 1, 5_000):
        if abs(x) < 4_000:
            continue
        for sy in (-1, 1):
            white.append(box(1_700, 1_800, 1_900, (x, sy * 5_300, 17_300)))
            slate.append(box(2_000, 2_100, 250, (x, sy * 5_300, 18_350)))
            _dun_window(glass, frame, 1_000, 1_200, x, sy * 6_200, 17_200, "y")
    p.append((_compound(slate), DUN_SLATE))

    # Sash windows: four storeys, a bay every 3 m; a proud tower stands in the middle of the river front.
    rows = ((2_850, 2_200), (6_550, 2_100), (10_150, 2_100), (13_550, 1_700))
    bays = int((2 * H - 4_000) / 3_000) + 1
    for z, h in rows:
        for i in range(bays):
            x = -(bays - 1) * 1_500 + 3_000 * i
            _dun_window(glass, frame, 1_250, h, x, -D, z, "y")
            if not proud or abs(x) > 4_600:
                _dun_window(glass, frame, 1_250, h, x, D, z, "y")
        for y in (-4_000, 0, 4_000):
            for sx in (-1, 1):
                _dun_window(glass, frame, 1_250, h, sx * H, y, z, "x")

    # The tower: brick shaft, stone quoins and bands.
    brick.append(box(DUN_TOWER, DUN_TOWER, tower_top, (0, tc, tower_top / 2)))
    for sx in (-1, 1):
        for y in (tower_front - 250, tc - DUN_TOWER / 2 + 250):
            stone.append(box(560, 560, tower_top - 1_200, (sx * (DUN_TOWER / 2 - 250), y, (tower_top + 1_200) / 2)))
    for z in (DUN_EAVES + 250, 20_600, tower_top - 300):
        stone.append(box(DUN_TOWER + 300, DUN_TOWER + 300, 400, (0, tc, z)))
    if proud:
        # Gate: a dark opening in a stone surround; one window to each storey above.
        stone.append(box(4_300, 160, 5_500, (0, tower_front + 40, 2_750)))
        dark.append(box(3_100, 200, 4_600, (0, tower_front + 70, 2_300)))
        for z, h in rows[1:]:
            _dun_window(glass, frame, 1_400, h, 0, tower_front, z, "y")
    _dun_window(glass, frame, 1_400, 2_800, 0, tower_front, 18_200 + (tower_top - DUN_TOWER_TOP) / 2, "y")
    # Clock faces on the three sides seen from the water.
    clock_z = tower_top - 3_800
    for axis, x, y in (("y", 0, tower_front), ("x", -DUN_TOWER / 2, tc), ("x", DUN_TOWER / 2, tc)):
        d = (0, 1, 0) if axis == "y" else ((1, 0, 0) if x > 0 else (-1, 0, 0))
        white.append(_frustum(1_500, 1_500, 120, (x, y, clock_z), d, n=24))
        cx, cy = x + d[0] * 140, y + d[1] * 140
        if axis == "y":
            dark.extend([box(130, 60, 1_100, (cx, cy, clock_z + 400)), box(800, 60, 130, (cx + 350, cy, clock_z))])
        else:
            dark.extend([box(60, 130, 1_100, (cx, cy, clock_z + 400)), box(60, 800, 130, (cx, cy + 350, clock_z))])
    white.append(box(DUN_TOWER + 500, DUN_TOWER + 500, 700, (0, tc, tower_top + 350)))   # balustrade

    # Octagonal lantern with dark openings and a cornice, then the cap.
    z = tower_top + 700
    white.append(_frustum(3_000, 3_000, 4_800, (0, tc, z), n=8))
    for k in range(8):
        a = math.pi / 8 + k * math.pi / 4
        r = 3_000 * math.cos(math.pi / 8) + 40
        op = box(1_300, 160, 3_000, (0, 0, 0)).rotate((0, 0, 0), (0, 0, 1), math.degrees(a) - 90)
        dark.append(op.translate((r * math.cos(a), tc + r * math.sin(a), z + 2_300)))
    z += 4_800
    white.append(_frustum(3_350, 3_350, 350, (0, tc, z), n=8))
    z += 350
    dome = []
    if cap == "ogee":   # Dunster: a red ogee dome after Tom Tower
        steps, dome_colour, sides = ((3_150, 2_950, 700), (2_950, 2_200, 1_100), (2_200, 1_050, 1_200), (1_050, 420, 900)), DUN_BRICK, 8
    else:               # a blue cupola, as on Lowell House: a round dome on a drum
        steps, dome_colour, sides = ((2_600, 2_600, 900), (2_600, 2_250, 900), (2_250, 1_300, 1_000), (1_300, 420, 700)), DUN_GLASS, 16
    for r0, r1, h in steps:
        dome.append(_frustum(r0, r1, h, (0, tc, z), n=sides))
        z += h
    p.append((_compound(dome), dome_colour))
    white.append(_frustum(450, 450, 1_000, (0, tc, z), n=8))
    z += 1_000
    gold = [_frustum(520, 80, 700, (0, tc, z), n=8), _ball(260, 0, tc, z + 950), _frustum(45, 45, 650, (0, tc, z + 1_100), n=6)]
    p.append((_compound(gold), DUN_GOLD))

    p.append((_compound(brick), DUN_BRICK))
    p.append((_compound(stone), DUN_STONE))
    p.append((_compound(white), DUN_WHITE))
    p.append((_compound(frame), DUN_WHITE))
    p.append((_compound(glass), DUN_GLASS))
    p.append((_compound(dark), DUN_DARK))
    return p


def dunster_house():
    p = _harvard_house(DUN_HALF, DUN_TOWER_FRONT - DUN_TOWER / 2, DUN_TOWER_TOP, "ogee")
    return "r/142", "40000 x 16250 x 40500mm (Dunster House, river front)", p


# The venue's generic "Harvard house tower" (course 153, not snapped to one
# building): the same Neo-Georgian house, 30 m long, its tower rising from
# the roof with a blue cupola, so it does not read as a second Dunster.
def harvard_house_153():
    p = _harvard_house(15_000, 0, 28_600, "cupola")
    return "r/153", "30000 x 14000 x 41100mm (Harvard house, tower over the roof)", p


# ---- Newell Boat House (Charles River, Harvard, 1900, Peabody & Stearns) ----
# The generated model was a pale box under a beige roof. Red brick on a
# stone base, a steep slate roof with two cross-gables toward the river,
# wide boat-bay doors at water level, two tall chimneys, and the dock the
# shells go out from. The kit's envelope is kept (36 x 16 m, ridge 15.6 m,
# chimneys 16.5 m, the dock 5 m out). X along the river, +Y toward it, Z up.
NEWELL_SLATE = "#696056"
NEWELL_DOCK = "#C3B39C"


def newell_boathouse():
    p = []
    glass, frame, stone, brick, dark, white, dock = [], [], [], [], [], [], []
    H, D, EAVES = 18_000, 8_000, 7_000
    brick.append(box(2 * H, 2 * D, EAVES, (0, 0, EAVES / 2)))
    stone.append(box(2 * H + 200, 2 * D + 200, 700, (0, 0, 350)))
    stone.append(box(2 * H + 100, 2 * D + 100, 200, (0, 0, 3_700)))          # band over the bays
    white.append(box(2 * H + 400, 2 * D + 400, 300, (0, 0, EAVES + 150)))    # eaves board

    roof = [(cq.Workplane("XY").workplane(offset=EAVES + 300).rect(2 * H + 600, 2 * D + 600)
             .workplane(offset=8_300).rect(2 * H - 12_000, 400).loft().val())]
    # Two cross-gables on the river front, brick faces with a wide window each.
    for x in (-9_000, 9_000):
        brick.append(gable(7_000, 3_600, EAVES, 12_600, x, D - 1_800 + 600, 0))
        brick.append(box(7_000, 3_600, EAVES, (x, D - 1_200, EAVES / 2)))      # the bay under it, 0.6 m proud
        roof.append(gable(7_800, 4_400, EAVES + 200, 13_200, x, D - 1_800 + 600 + 400, 0).cut(
            gable(7_000, 4_600, EAVES, 12_600, x, D - 1_800 + 600 + 400, 0)))
        _dun_window(glass, frame, 3_000, 2_200, x, D + 600, 9_300, "y")
        white.append(box(3_600, 160, 250, (x, D + 680, 10_550)))
    p.append((_compound(roof), NEWELL_SLATE))
    # Boat bays at water level on the river front, white-framed.
    for x in (-13_500, -4_500, 4_500, 13_500):
        dark.append(box(3_600, 200, 3_000, (x, D + 50, 1_900)))
        frame.extend([box(3_900, 160, 180, (x, D + 90, 3_490)), box(180, 160, 3_000, (x - 1_890, D + 90, 1_900)),
                      box(180, 160, 3_000, (x + 1_890, D + 90, 1_900))])
    # The upper storey: windows on every face between the gables.
    for x in (-15_000, -3_000, 0, 3_000, 15_000):
        _dun_window(glass, frame, 1_200, 1_800, x, D, 5_400, "y")
    for x in range(-15_000, 15_001, 3_000):
        _dun_window(glass, frame, 1_200, 1_800, x, -D, 5_400, "y")
        _dun_window(glass, frame, 1_200, 1_800, x, -D, 2_100, "y")
    for y in (-4_500, 0, 4_500):
        for sx in (-1, 1):
            _dun_window(glass, frame, 1_200, 1_800, sx * H, y, 5_400, "x")
            _dun_window(glass, frame, 1_200, 1_800, sx * H, y, 2_100, "x")
    # Dormers on the back slope.
    for x in (-10_000, 0, 10_000):
        white.append(box(1_700, 1_800, 1_800, (x, -5_000, 10_200)))
        roof_cap = box(2_000, 2_100, 250, (x, -5_000, 11_200))
        p.append((roof_cap, NEWELL_SLATE))
        _dun_window(glass, frame, 1_000, 1_100, x, -5_900, 10_100, "y")
    # Two tall chimneys.
    for x in (-11_000, 11_000):
        brick.append(box(1_200, 1_800, 6_500, (x, -2_500, 13_250)))
        stone.append(box(1_500, 2_100, 300, (x, -2_500, 16_350)))
    # The dock: a timber deck on posts, out over the water.
    dock.append(box(32_000, 5_000, 300, (0, D + 2_500, 150)))
    for x in range(-15_000, 15_001, 5_000):
        for y in (D + 300, D + 4_700):
            dock.append(box(300, 300, 1_100, (x, y, -400)))
    p.append((_compound(dock), NEWELL_DOCK))

    p.append((_compound(brick), DUN_BRICK))
    p.append((_compound(stone), DUN_STONE))
    p.append((_compound(white), DUN_WHITE))
    p.append((_compound(frame), DUN_WHITE))
    p.append((_compound(glass), DUN_GLASS))
    p.append((_compound(dark), DUN_DARK))
    return "r/153", "36000 x 21000 x 16500mm (Newell Boat House)", p


# The club boathouses of the 2026-11 generated run were plain boxes under a
# roof (120-1,200 triangles). `_club_boathouse` builds one from its old
# envelope and colours: a body of one or two storeys, white-framed boat bays
# toward the water (+Y), windows round it, a hipped roof, and the dock on
# posts (finger piers where it runs long). X along the bank, Z up.
CLUB_CREAM = "#E6E0D4"
CLUB_PINK = "#C39383"
CLUB_ROOF = "#93887E"
CLUB_FLAG = "#E54776"


def _club_boathouse(width, ymin, ymax, top, wall, flag=False):
    span = ymax - ymin
    body_d = min(span - 3_000, max(8_000, 0.6 * span), 16_000)
    front = ymin + body_d
    roof_top = top - 2_500 if flag else top
    roof_h = min(0.42 * roof_top, 0.45 * body_d)
    eaves = roof_top - roof_h
    bw, cy = width - 800, ymin + 400 + (body_d - 800) / 2
    bd = body_d - 800
    two = eaves >= 6_000
    walls, frame, glass, dark, roof, dock, base = [], [], [], [], [], [], []
    walls.append(box(bw, bd, eaves, (0, cy, eaves / 2)))
    base.append(box(bw + 160, bd + 160, 500, (0, cy, 250)))
    frame.append(box(bw + 300, bd + 300, 250, (0, cy, eaves - 125)))
    if two:
        frame.append(box(bw + 100, bd + 100, 160, (0, cy, eaves / 2)))
    roof.append(cq.Workplane("XY").workplane(offset=eaves).rect(width, body_d)
                .workplane(offset=roof_h).rect(max(800, width - body_d), 400).loft().val())
    yf, yb = cy + bd / 2, cy - bd / 2
    # Boat bays on the water front.
    door_h = min(3_200, (eaves / 2 if two else eaves) - 700)
    bays = max(2, int(bw // 6_500))
    pitch = bw / bays
    for k in range(bays):
        x = -bw / 2 + pitch * (k + 0.5)
        dw = min(3_600, pitch - 1_400)
        dark.append(box(dw, 200, door_h, (x, yf + 50, door_h / 2 + 100)))
        frame.extend([box(dw + 300, 160, 180, (x, yf + 90, door_h + 190)),
                      box(180, 160, door_h, (x - dw / 2 - 90, yf + 90, door_h / 2 + 100)),
                      box(180, 160, door_h, (x + dw / 2 + 90, yf + 90, door_h / 2 + 100))])
    # Windows: the upper storey all round, the ground floor behind and at the ends.
    win_z = [eaves * 0.72] if two else []
    low_z = eaves * 0.25 if two else eaves * 0.5
    wn = max(2, int(bw // 2_800))
    for z in win_z:
        for k in range(wn):
            x = -bw / 2 + bw / wn * (k + 0.5)
            _dun_window(glass, frame, 1_100, 1_500, x, yf, z, "y")
    for z in win_z + [low_z]:
        for k in range(wn):
            x = -bw / 2 + bw / wn * (k + 0.5)
            _dun_window(glass, frame, 1_100, 1_500 if two else min(1_500, eaves * 0.45), x, yb, z, "y")
        en = max(1, int(bd // 3_000))
        for k in range(en):
            y = yb + bd / en * (k + 0.5)
            for sx in (-1, 1):
                _dun_window(glass, frame, 1_100, 1_500 if two else min(1_500, eaves * 0.45), sx * bw / 2, y, z, "x")
    # The dock: a deck along the front, finger piers out where it runs long.
    reach = ymax - front
    if reach > 1_000:
        deck = min(reach, 4_000)
        dock.append(box(width - 1_000, deck, 300, (0, front + deck / 2, 150)))
        if reach > deck + 1_000:
            for x in (-width / 3, 0, width / 3):
                dock.append(box(1_800, reach - deck, 300, (x, front + deck + (reach - deck) / 2, 150)))
                for y in range(int(front + deck + 2_000), int(ymax), 4_000):
                    dock.append(box(250, 250, 900, (x, y, -300)))
        for x in range(int(-width / 2 + 1_500), int(width / 2 - 1_000), 4_000):
            dock.append(box(250, 250, 900, (x, front + deck - 200, -300)))
    if flag:
        frame.append(box(150, 150, top - roof_top + 600, (0, cy, roof_top + (top - roof_top) / 2 - 300)))
    parts = [(_compound(walls), wall), (_compound(base), CLUB_ROOF), (_compound(roof), CLUB_ROOF),
             (_compound(frame), DUN_WHITE), (_compound(glass), DUN_GLASS), (_compound(dark), NEWELL_SLATE)]
    if dock:
        parts.append((_compound(dock), NEWELL_DOCK))
    if flag:
        parts.append((box(1_400, 60, 900, (700, cy, top - 500)), CLUB_FLAG))
    return parts


def _club(course, name, width, zmin, zmax, top, wall, flag=False):
    """A club boathouse from its old glTF envelope: glTF z runs against CAD y."""
    p = _club_boathouse(width, -zmax, -zmin, top, wall, flag)
    return f"r/{course}", f"{width:.0f} x {zmax - zmin:.0f} x {top:.0f}mm ({name})", p


def fish_creek_rowing_boathouse():
    return _club(102, "Fish Creek rowing boathouse", 31_000, -11_000, 7_600, 10_800, CLUB_CREAM)


def seekonk_boat_club_boathouse():
    return _club(104, "Seekonk Boat Club boathouse", 25_000, -11_000, 7_600, 16_000, CLUB_CREAM, flag=True)


def narragansett_boat_club_106():
    return _club(106, "Narragansett Boat Club", 25_000, -13_000, 7_800, 13_000, CLUB_CREAM)


def narragansett_boat_club_109():
    return _club(109, "Narragansett Boat Club", 31_000, -13_000, 7_800, 13_000, CLUB_CREAM)


def donahue_rowing_center_115():
    return _club(115, "Donahue Rowing Center", 41_000, -29_500, 9_800, 13_500, CLUB_PINK)


def donahue_rowing_center_117():
    return _club(117, "Donahue Rowing Center", 31_000, -8_800, 7_600, 11_500, CLUB_PINK)


def thyro_boathouse_146():
    return _club(146, "Thyro boathouse", 24_800, -11_000, 6_400, 7_400, CLUB_PINK)


def thyro_boathouse_149():
    return _club(149, "Thyro boathouse", 20_800, -9_100, 6_400, 6_900, CLUB_PINK)


def thyro_boathouse_vlot_150():
    return _club(150, "Thyro boathouse and vlot", 24_000, -11_600, 6_600, 9_200, CLUB_PINK)


def sra_fish_creek_boathouse():
    return _club(168, "SRA Fish Creek boathouse", 25_200, -11_500, 7_500, 10_800, CLUB_CREAM)


# The Harvard house towers of the other Charles courses (125, 166) were
# 500-600-triangle blocks; the same Neo-Georgian house, sized to each old
# envelope (the cupola adds 12.1 m over the tower's top).
def harvard_house_bell_tower_125():
    p = _harvard_house(19_750, 0, 26_900, "cupola")
    return "r/125", "40000 x 14000 x 39000mm (Harvard house, bell tower over the roof)", p


def harvard_house_tower_166():
    p = _harvard_house(12_450, 0, 27_900, "cupola")
    return "r/166", "25400 x 14000 x 40000mm (Harvard house, tower over the roof)", p


# ---- Landmarks of the 2026-11 generated run that were a few boxes each ----
# Each keeps its old envelope and colours. X along the bank, +Y toward the
# water (glTF -Z), Z up.
MILL_BRICK = "#C39383"
MILL_THATCH = "#D4CCAF"
MILL_CAP = "#93887E"
MILL_SAIL = "#C3B39C"
ROCK_GREY = "#BBB8B2"


def _sail(hub, angle):
    """One windmill sail: the stock and a lattice frame on its trailing side."""
    hx, hy, hz = hub
    parts = [box(450, 300, 12_400, (hx, hy, hz + 6_200))]                 # the stock
    x0 = hx + 1_150
    parts.append(box(120, 150, 9_800, (x0 + 900, hy, hz + 7_500)))            # outer rail
    for k in range(9):
        parts.append(box(1_900, 150, 120, (x0, hy, hz + 2_800 + k * 1_200)))  # cross bars
    return [s.rotate((hx, hy, hz), (hx, hy + 1, hz), angle) for s in parts]


def aarlanderveen_polder_mill():
    p = []
    base = [_frustum(5_000, 4_800, 3_000, (0, 0, 0), n=8)]
    body = [_frustum(4_500, 2_700, 16_000, (0, 0, 3_000), n=8)]
    dark = [box(1_200, 300, 2_200, (0, 4_750, 1_100)), box(1_100, 300, 1_900, (0, -4_750, 1_000))]
    glass, frame = [], []
    for z, r in ((8_000, 3_950), (13_000, 3_350)):
        for a in (90, 210, 330):
            w = box(700, 300, 900, (0, r, z)).rotate((0, 0, 0), (0, 0, 1), a - 90)
            glass.append(w)
    # The reefing stage round the body, on posts.
    stage = [_frustum(6_200, 6_200, 200, (0, 0, 6_800), n=8).cut(_frustum(4_000, 4_000, 400, (0, 0, 6_700), n=8))]
    for k in range(8):
        stage.append(box(200, 200, 6_800, (0, 6_000, 3_400)).rotate((0, 0, 0), (0, 0, 1), k * 45))
    # The cap: a boat-shaped hood turned to the wind, the axle out toward +Y.
    cap = [box(4_600, 5_600, 900, (0, 200, 19_350)),
           cq.Workplane("YZ").polyline([(-2_600, 19_800), (3_000, 19_800), (2_400, 21_500), (-2_000, 21_500)]).close()
           .extrude(4_000).val().translate((-2_000, 0, 0))]
    axle = [_frustum(350, 300, 1_600, (0, 2_800, 20_000), (0, 1, 0), n=8)]
    hub = (0, 4_300, 20_000)
    sails = []
    for a in (0, 90, 180, 270):
        sails.extend(_sail(hub, a))
    p.append((_compound(base), MILL_BRICK))
    p.append((_compound(body), MILL_THATCH))
    p.append((_compound(cap), MILL_CAP))
    p.append((_compound(axle + sails + stage), MILL_SAIL))
    p.append((_compound(dark), NEWELL_SLATE))
    p.append((_compound(glass), DUN_GLASS))
    return "r/140", "25000 x 10000 x 32500mm (Aarlanderveen polder mill)", p


def _alster_villa(course):
    p = []
    W, D, EAVES = 8_000, 6_000, 9_000
    walls = [box(2 * W, 2 * D, EAVES, (0, 0, EAVES / 2))]
    stone = [box(2 * W + 200, 2 * D + 200, 900, (0, 0, 450)),
             box(2 * W + 100, 2 * D + 100, 180, (0, 0, 4_600))]               # band between the storeys
    roof = [cq.Workplane("XY").workplane(offset=EAVES).rect(2 * W + 800, 2 * D + 800)
            .workplane(offset=4_500).rect(2 * W - 7_000, 600).loft().val()]
    glass, frame, dark, brick = [], [], [], []
    for z in (2_300, 6_400):
        for x in (-5_700, -2_900, 2_900, 5_700):
            _dun_window(glass, frame, 1_100, 1_900, x, D, z, "y")
        for x in (-5_700, -2_900, 0, 2_900, 5_700):
            _dun_window(glass, frame, 1_100, 1_900, x, -D, z, "y")
        for y in (-3_000, 0, 3_000):
            for sx in (-1, 1):
                _dun_window(glass, frame, 1_100, 1_900, sx * W, y, z, "x")
    _dun_window(glass, frame, 1_100, 1_900, 0, D, 6_400, "y")
    # The portico on the water front: four columns, an entablature, a pediment.
    for x in (-2_100, -700, 700, 2_100):
        stone.append(_frustum(220, 220, 3_800, (x, D + 1_600, 900), n=12))
    stone.append(box(5_000, 2_000, 500, (0, D + 1_000, 4_950)))
    stone.append(box(5_000, 2_200, 400, (0, D + 1_000, 700)))
    roof.append(cq.Workplane("XZ").polyline([(-2_700, 5_200), (2_700, 5_200), (0, 6_400)]).close()
                .extrude(-2_200).val().translate((0, D, 0)))
    dark.append(box(1_400, 200, 2_600, (0, D + 50, 2_200)))
    # Dormers and two chimneys.
    for x in (-3_500, 3_500):
        walls.append(box(1_500, 1_400, 1_500, (x, 3_000, EAVES + 1_200)))
        roof.append(box(1_800, 1_700, 250, (x, 3_000, EAVES + 2_050)))
        _dun_window(glass, frame, 800, 900, x, 3_700, EAVES + 1_100, "y")
    for x in (-5_200, 5_200):
        brick.append(box(900, 1_200, 4_100, (x, -1_000, EAVES + 2_450)))   # tops at the old 13.5 m
    p.append((_compound(walls), DUN_WHITE))
    p.append((_compound(stone), DUN_STONE))
    p.append((_compound(roof), MILL_CAP))
    p.append((_compound(brick), MILL_BRICK))
    p.append((_compound(frame), DUN_STONE))
    p.append((_compound(glass), DUN_GLASS))
    p.append((_compound(dark), NEWELL_SLATE))
    return f"r/{course}", "17000 x 13200 x 13500mm (white Alster villa)", p


def white_alster_villa_123():
    return _alster_villa(123)


def white_alster_villa_124():
    return _alster_villa(124)


def saratoga_monument():
    p = []
    stone = [box(16_000, 16_000, 1_200, (0, 0, 600)), box(14_400, 14_400, 1_300, (0, 0, 1_850))]
    stone.append(box(12_000, 12_000, 14_000, (0, 0, 9_500)))
    stone.append(box(12_600, 12_600, 600, (0, 0, 16_800)))
    stone.append(cq.Workplane("XY").workplane(offset=17_100).rect(9_400, 9_400)
                 .workplane(offset=24_400).rect(6_200, 6_200).loft().val())
    stone.append(box(7_000, 7_000, 700, (0, 0, 41_850)))
    stone.append(pyramid(6_600, 6_600, 42_200, 4_700))
    dark = []
    # An arched niche on each face of the base, the statues' places, and slit
    # windows up the shaft.
    for a in (0, 90, 180, 270):
        n = [box(3_600, 600, 7_000, (0, 6_000, 7_000)), _frustum(1_800, 1_800, 600, (0, 5_700, 10_500), (0, 1, 0), n=16)]
        for k, z in enumerate((21_000, 27_000, 33_000)):
            n.append(box(700, 400, 2_600, (0, 4_550 - k * 380, z)))
        dark.extend(s.rotate((0, 0, 0), (0, 0, 1), a) for s in n)
    p.append((_compound(stone), DUN_STONE))
    p.append((_compound(dark), DUN_GLASS))
    return "r/143", "16000 x 16000 x 46900mm (Saratoga monument)", p


def vysehrad_basilica_on_rock():
    p = []
    # The rock falls to the water (+Y), the church stands back on it: an
    # irregular crag lofted through three outlines that narrow as they rise,
    # cliff buttresses on the water side and boulders at its foot.
    def outline(scale, dy):
        pts = [(-25_000, -19_000), (-9_000, -19_500), (12_000, -18_500), (25_000, -15_000), (24_000, 4_000),
               (19_000, 13_000), (6_000, 15_500), (-8_000, 13_500), (-20_000, 9_000), (-25_000, -2_000)]
        return [(x * scale, (y + dy) * scale) for x, y in pts]
    crag = (cq.Workplane("XY").polyline(outline(1.0, 0)).close()
            .workplane(offset=6_000).polyline(outline(0.88, -1_500)).close()
            .workplane(offset=6_000).polyline(outline(0.7, -3_500)).close().loft(ruled=True).val())
    rock = [crag]
    for x, y, w, h in ((-16_000, 12_000, 7_000, 9_500), (-3_000, 14_000, 6_000, 8_000), (9_000, 13_500, 8_000, 10_500),
                       (19_000, 10_000, 6_000, 7_500)):
        rock.append(cq.Workplane("XY").rect(w, 4_000).workplane(offset=h).rect(w * 0.6, 1_500).loft(ruled=True).val()
                    .translate((x, y, 0)))
    for k, (x, y, r) in enumerate(((-21_000, 15_500, 1_800), (-11_000, 16_800, 1_300), (2_500, 17_200, 1_600),
                                   (14_000, 16_500, 1_200), (22_500, 13_500, 1_700), (-6_500, 17_500, 900))):
        rock.append(_frustum(r, r * 0.55, r * 1.1, (x, y, 0), n=7 + k % 3))
    G = 12_000
    walls = [box(13_000, 22_000, 11_000, (0, -4_000, G + 5_500)),                  # nave
             _frustum(6_500, 6_500, 9_000, (0, -15_000, G), n=16)]                 # apse
    roof = [cq.Workplane("XZ").polyline([(-7_000, G + 11_000), (7_000, G + 11_000), (0, G + 17_500)]).close()
            .extrude(22_000).val().translate((0, 7_000, 0)),
            _frustum(6_900, 600, 5_000, (0, -15_000, G + 9_000), n=16)]
    glass, frame = [], []
    for y in (-12_000, -7_000, -2_000, 3_000):
        for sx in (-1, 1):
            glass.append(box(300, 1_400, 4_500, (sx * 6_550, y, G + 6_000)))
    # The twin towers on the front, their spires.
    for x in (-4_500, 4_500):
        walls.append(box(4_000, 4_000, 20_000, (x, 8_500, G + 10_000)))
        roof.append(cq.Workplane("XY").workplane(offset=G + 20_000).polygon(8, 4_600)
                    .workplane(offset=11_000).polygon(8, 300).loft(ruled=True).val().translate((x, 8_500, 0)))
        for z in (G + 9_000, G + 15_500):
            glass.append(box(1_100, 300, 2_600, (x, 10_550, z)))
    walls.append(box(5_000, 2_000, 13_000, (0, 9_500, G + 6_500)))                     # the gable front between them
    glass.append(_frustum(1_500, 1_500, 300, (0, 10_520, G + 9_000), (0, 1, 0), n=16))  # rose window
    glass.append(box(2_000, 300, 4_000, (0, 10_520, G + 2_000)))                        # portal
    p.append((_compound(rock), ROCK_GREY))
    p.append((_compound(walls), DUN_STONE))
    p.append((_compound(roof), MILL_CAP))
    p.append((_compound(glass), DUN_GLASS))
    return "r/14", "50000 x 40000 x 43000mm (Vysehrad basilica on its rock)", p


# ---- Bank strips of the generated run that were three boxes each ----
# Same envelopes and colours; the water face (+Y, glTF -Z) gets its courses
# or boulders, the coping its joints. X along the bank, Z up.
BANK_LAWN = "#A3C28F"
BANK_COPING = "#D8D6D2"


def _rand(seed):
    x = seed

    def nxt():
        nonlocal x
        x = (x * 1103515245 + 12345) & 0x7FFFFFFF
        return x / 0x7FFFFFFF
    return nxt


def _bank_wall(half, face_y, back_y, base_z, top_z, coping, lawn, wall, course_h, block_l, seed,
               batter=0.0):
    """A coursed wall: its core set back, the courses' blocks proud of it
    with a joint between, a coping of jointed slabs, the lawn behind. A
    batter leans the face back by that much over its height."""
    r = _rand(seed)
    parts = {wall: [], BANK_COPING: [], BANK_LAWN: []}
    h = top_z - base_z
    parts[wall].append(box(2 * half, face_y - back_y - 60, h, (0, (face_y - 60 + back_y) / 2, base_z + h / 2)))
    rows = max(1, int(h // course_h))
    for k in range(rows):
        z0 = base_z + k * h / rows
        inset = batter * (k + 0.5) / rows
        x = -half + (r() * block_l if k % 2 else 0)
        while x < half - 200:
            length = min(half - x, block_l * (0.7 + 0.6 * r()))
            proud = 40 + 50 * r()
            parts[wall].append(box(length - 30, 120, h / rows - 30,
                                   (x + length / 2, face_y - inset - 120 / 2 + proud - 60, z0 + h / rows / 2)))
            x += length
    cz0, cz1, cy0, cy1 = coping
    x = -half
    while x < half - 10:
        length = min(half - x, 1_500)
        parts[BANK_COPING].append(box(length - 25, cy1 - cy0, cz1 - cz0, (x + length / 2, (cy0 + cy1) / 2, (cz0 + cz1) / 2)))
        x += length
    lz0, lz1, ly0, ly1 = lawn
    parts[BANK_LAWN].append(box(2 * half, ly1 - ly0, lz1 - lz0, (0, (ly0 + ly1) / 2, (lz0 + lz1) / 2)))
    return [(_compound(v), k) for k, v in parts.items() if v]


def charles_granite_seawall_125():
    # Old: stone y(CAD) -0.75..0.75, z -0.6..1.2; coping z 1.2..1.4; lawn y -8.75..-0.75.
    p = _bank_wall(10_000, 750, -750, -600, 1_200, (1_200, 1_400, -850, 850), (0, 1_200, -8_750, -750),
                   DUN_STONE, 450, 1_600, 125)
    return "r/125", "20000 x 9600 x 2000mm (Charles granite seawall)", p


def alster_brick_quay_lawn():
    p = _bank_wall(15_000, 0, -1_200, -500, 1_000, (1_000, 1_200, -1_300, 100), (0, 900, -10_200, -1_200),
                   MILL_BRICK, 250, 900, 123)
    return "r/123", "30000 x 10300 x 1700mm (Alster brick quay and lawn)", p


def vah_stone_revetment():
    # A battered stone face, 2 m of lean over its 3.3 m.
    p = _bank_wall(15_000, 2_000, -3_000, -800, 2_500, (2_500, 2_800, -3_800, -3_000), (2_300, 2_500, -9_800, -3_800),
                   DUN_STONE, 550, 1_400, 17, batter=0)
    return "r/17", "30000 x 11800 x 3600mm (Vah stone revetment)", p


def canal_riprap_revetment():
    """Rip-rap: a slope of grey rock with boulders laid on it to the water."""
    r = _rand(149)
    rock = [cq.Workplane("YZ").polyline([(2_500, -900), (2_500, -300), (-1_500, 700), (-1_500, -900)]).close()
            .extrude(40_000).val().translate((-20_000, 0, 0))]
    for k in range(150):
        x = -19_500 + 39_000 * r()
        t = r()
        y = 2_300 - 3_700 * t
        z = -300 + 1_000 * t
        rad = 250 + 350 * r()
        rock.append(_frustum(rad, rad * (0.45 + 0.2 * r()), rad * 0.9, (x, y, z - rad * 0.35), n=5 + k % 3)
                    .rotate((x, y, z), (x, y, z + 1), 360 * r()))
    coping = [box(40_000, 600, 300, (0, -1_800, 850))]
    lawn = [box(40_000, 4_000, 900, (0, -4_100, 450))]
    return "r/149", "40000 x 8600 x 1900mm (canal rip-rap revetment)", [
        (_compound(rock), ROCK_GREY), (_compound(coping), BANK_COPING), (_compound(lawn), BANK_LAWN)]


def _riprap(half, y_front, y_back, z_lo, z_top, rock_colour, lawn, seed, density=0.2):
    """A rip-rap bank: a slope from the water's edge (y_front, z_lo) up to
    (y_back, z_top), laid with boulders; the lawn behind."""
    r = _rand(seed)
    slope = [cq.Workplane("YZ").polyline([(y_front, z_lo), (y_front, z_lo + 300), (y_back, z_top), (y_back, z_lo)]).close()
             .extrude(2 * half).val().translate((-half, 0, 0))]
    n = int(2 * half / 1_000 * abs(y_front - y_back) / 1_000 * density * 4)
    for k in range(n):
        x = -half + 400 + (2 * half - 800) * r()
        t = r()
        y = y_front - 200 + (y_back - y_front + 400) * t
        z = z_lo + 300 + (z_top - z_lo - 300) * t
        rad = 250 + 350 * r()
        slope.append(_frustum(rad, rad * (0.45 + 0.2 * r()), rad * 0.9, (x, y, z - rad * 0.35), n=5 + k % 3)
                     .rotate((x, y, z), (x, y, z + 1), 360 * r()))
    ly0, ly1, lz0, lz1 = lawn
    return [(_compound(slope), rock_colour),
            (box(2 * half, ly1 - ly0, lz1 - lz0, (0, (ly0 + ly1) / 2, (lz0 + lz1) / 2)), BANK_LAWN)]


def seekonk_riprap_bank():
    return "r/109", "20000 x 8500 x 1600mm (Seekonk rip-rap bank)", _riprap(
        10_000, 2_500, -2_000, 0, 1_600, DUN_STONE, (-6_000, -2_000, 1_300, 1_600), 109)


def basalt_riprap_canal_bank():
    return "r/170", "20000 x 10500 x 2400mm (basalt rip-rap canal bank)", _riprap(
        10_000, 2_500, -3_000, -900, 1_500, ROCK_GREY, (-8_000, -3_000, -200, 1_500), 170)


def canal_towpath_stone_wall():
    p = _bank_wall(20_000, 1_100, -750, 0, 2_500, (2_500, 2_750, -850, 850), (0, 2_700, -7_750, -4_750),
                   DUN_STONE, 500, 1_500, 15)
    p.append((box(40_000, 4_000, 2_400, (0, -2_750, 1_200)), DUN_STONE))      # the towpath behind
    return "r/15", "40000 x 8850 x 2750mm (canal towpath stone wall)", p


def kelly_drive_stone_wall():
    p = _bank_wall(20_000, 250, -1_000, 0, 1_500, (1_500, 1_700, -1_100, 100), (0, 1_400, -9_000, -1_000),
                   DUN_STONE, 500, 1_300, 107)
    return "r/107", "40000 x 10100 x 1700mm (Kelly Drive stone wall)", p


FT_WHITE = "#F8F7F3"
FT_GLASS = "#71838D"


def regatta_point_finish_tower():
    """The Lake Quinsigamond finish tower: a concrete shaft with a switchback
    stair up its landward face (-Y), a railed balcony on a cantilevered slab
    and a glazed judges' cabin under an overhanging roof. Old envelope
    (6.8 m square, 14.1 m to the roof, flag to 17.5 m) and colours."""
    concrete, white, glass = [], [], []
    concrete.append(box(3_600, 3_600, 9_950, (0, 0, 4_975)))
    for z in (3_300, 6_600):
        white.append(box(3_700, 3_700, 150, (0, 0, z)))
    for z in (2_300, 5_000, 8_000):
        glass.append(box(450, 80, 1_300, (0, 1_820, z)))
        for sx in (-1, 1):
            glass.append(box(80, 450, 1_300, (sx * 1_820, 0, z)))
    door = [box(1_000, 100, 2_100, (0, -1_830, 1_650))]
    concrete.append(box(1_600, 500, 300, (0, -2_050, 150)))
    # Switchback stair on the landward face: four flights of 14 steps, each
    # on a concrete stringer, landings at the turns.
    rise = 9_950 / 4
    for f in range(4):
        y = -2_650
        direction = 1 if f % 2 == 0 else -1
        x0 = -1_600 * direction
        z0 = f * rise
        for k in range(14):
            x = x0 + direction * (k + 0.5) * 3_200 / 14
            z = z0 + (k + 1) * rise / 14
            concrete.append(box(3_200 / 14, 1_000, 160, (x, y, z - 80)))
        ang = math.degrees(math.atan2(rise, 3_200)) * direction
        concrete.append(box(3_500, 900, 220, (0, y, z0 + rise / 2 - 260)).rotate((0, y, z0 + rise / 2 - 260),
                                                                               (0, y + 1, z0 + rise / 2 - 260), -ang))
        white.append(box(3_500, 50, 50, (0, y - 520, z0 + rise / 2 + 900)).rotate((0, y - 520, z0 + rise / 2 + 900),
                                                                               (0, y - 519, z0 + rise / 2 + 900), -ang))
        concrete.append(box(800, 1_200, 200, (x0 + direction * 3_600, y, z0 + rise - 100)))  # the landing
    # Cantilevered slab, balcony rail with balusters.
    concrete.append(box(6_000, 6_000, 350, (0, 0, 10_125)))
    for s in (-1, 1):
        white.append(box(6_000, 60, 60, (0, s * 2_970, 11_270)))
        white.append(box(60, 6_000, 60, (s * 2_970, 0, 11_270)))
        for k in range(9):
            t = -2_970 + k * 5_940 / 8
            white.append(box(50, 50, 1_000, (t, s * 2_970, 10_800)))
            white.append(box(50, 50, 1_000, (s * 2_970, t, 10_800)))
    # The cabin: a white sill band, the glazing, mullions proud of it.
    white.append(box(5_000, 5_000, 1_000, (0, 0, 10_800)))
    glass.append(box(4_900, 4_900, 1_800, (0, 0, 12_200)))
    for k in range(5):
        t = -2_450 + k * 1_225
        for s in (-1, 1):
            white.append(box(120, 120, 1_800, (t, s * 2_470, 12_200)))
            white.append(box(120, 120, 1_800, (s * 2_470, t, 12_200)))
    roof = [box(6_800, 6_800, 300, (0, 0, 13_250)), box(5_400, 5_400, 700, (0, 0, 13_750))]
    white.append(_frustum(60, 50, 3_400, (2_800, 2_800, 14_100), n=6))
    flag = [box(1_500, 40, 900, (3_600, 2_800, 17_000))]
    return "r/116", "6800 x 6800 x 17500mm (Regatta Point finish tower)", [
        (_compound(concrete), BANK_COPING), (_compound(white), FT_WHITE), (_compound(glass), FT_GLASS),
        (_compound(door), NEWELL_SLATE), (_compound(roof), CLUB_ROOF), (_compound(flag), CLUB_FLAG)]


def _segmental(span, rise):
    """Radius and centre height (from the springing) of a segmental arch."""
    r = (span * span / 4 + rise * rise) / (2 * rise)
    return r, rise - r


def charles_brick_arch_bridge():
    """A Charles River bridge of the Eliot / Anderson kind: three segmental
    brick arches on granite-footed piers with pointed cutwaters, granite
    rings on the arch faces, a granite string course, a brick parapet with
    a granite coping and lamp standards over the piers. X across the river,
    Y the roadway's width, Z up; old envelope and colours."""
    spring = 500
    arches = ((-17_000, 13_000, 4_200), (0, 18_000, 5_400), (17_000, 13_000, 4_200))
    body = cq.Workplane("XY").box(60_000, 12_000, 7_800).translate((0, 0, 2_900))
    stone = []
    for x, span, rise in arches:
        r, dz = _segmental(span, rise)
        cyl = cq.Workplane("XZ").center(x, spring + dz).circle(r).extrude(7_000, both=True)
        body = body.cut(cyl)
        ring = (cq.Workplane("XZ").center(x, spring + dz).circle(r + 700).circle(r).extrude(150, both=True)
                .intersect(cq.Workplane("XY").box(span + 2_000, 400, rise + 1_000).translate((x, 0, spring + (rise + 1_000) / 2))))
        for s in (-1, 1):
            stone.append(ring.val().translate((0, s * 6_100, 0)))
    for x in (-8_500 - 500, 8_500 + 500):
        stone.append(box(3_400, 12_600, 1_500, (x, 0, -250)))                 # pier footing at the water
        for s in (-1, 1):                                                     # the cutwater, a pointed prism
            stone.append(box(1_800, 1_800, 3_200, (x, s * 5_700, 1_100)).rotate((x, s * 5_700, 0), (x, s * 5_700, 1), 45))
            stone.append(_frustum(1_270, 150, 900, (x, s * 5_700, 2_700), n=4).rotate((x, s * 5_700, 0), (x, s * 5_700, 1), 45))
    stone.append(box(60_600, 12_600, 400, (0, 0, 7_000)))                      # string course
    brick = [body.val()]
    for s in (-1, 1):
        brick.append(box(60_000, 500, 900, (0, s * 5_750, 7_650)))            # parapet
        stone.append(box(60_600, 700, 300, (0, s * 5_750, 8_250)))             # coping
    lamps = []
    for x in (-30_000 + 600, -9_000, 9_000, 30_000 - 600):
        for s in (-1, 1):
            stone.append(box(900, 900, 1_300, (x, s * 5_750, 7_850)))         # pier block in the parapet
            lamps.append(_frustum(90, 70, 2_600, (x, s * 5_750, 8_500), n=6))
            lamps.append(box(420, 420, 600, (x, s * 5_750, 11_350)))
    return "r/125", "60600 x 12600 x 11650mm (Charles brick arch bridge)", [
        (_compound(brick), CLUB_PINK), (_compound(stone), DUN_STONE), (_compound(lamps), NEWELL_SLATE)]


I290_STEEL = "#838991"


def i290_lake_bridge():
    """The I-290 viaduct over Lake Quinsigamond at its own length: twin
    decks on steel plate girders, round concrete columns under cap beams,
    a 48 m navigation span over the racing line and 40 m spans out to the
    abutments. 260 m, so it reaches the lake's banks (114 m and 78 m from
    the line) without the scaling that declined the 60 m model. X along
    the bridge, Y across, Z up; old section and colours."""
    half = 130_000
    concrete, steel = [], []
    decks = (-7_750, 7_750)                     # carriageway centres, 12.5 m each, a 3 m gap
    for x in (-104_000, -64_000, -24_000, 24_000, 64_000, 104_000):
        for yc in decks:
            concrete.append(box(3_000, 12_000, 600, (x, yc, 300)))                     # footing at the water
            for dy in (-3_600, 3_600):
                concrete.append(_frustum(800, 800, 7_600, (x, yc + dy, 600), n=12))    # column
            concrete.append(box(2_000, 12_500, 1_000, (x, yc, 8_700)))                 # cap beam
    for yc in decks:
        for dy in (-4_500, -1_500, 1_500, 4_500):
            steel.append(box(2 * half, 400, 2_000, (0, yc + dy, 10_200)))              # plate girder
            for x in range(-half + 10_000, half, 10_000):                              # stiffeners
                steel.append(box(150, 500, 1_800, (x, yc + dy, 10_200)))
        concrete.append(box(2 * half, 12_500, 1_200, (0, yc, 11_800)))                 # deck slab
        for s in (-1, 1):
            concrete.append(box(2 * half, 500, 1_000, (0, yc + s * 6_000, 12_900)))   # barrier
    for s in (-1, 1):
        concrete.append(box(4_000, 28_000, 12_400, (s * (half - 2_000), 0, 6_200)))    # abutment
    return "r/116", "260000 x 28000 x 13400mm (I-290 Lake Quinsigamond viaduct)", [
        (_compound(concrete), BANK_COPING), (_compound(steel), I290_STEEL)]


def _rib(x0, x1, z0, rise, y, segments=12, w=600, h=800):
    """A steel arch rib over x0..x1, springing at z0: straight pieces along a parabola."""
    parts = []
    half = (x1 - x0) / 2
    mid = (x0 + x1) / 2

    def z_at(x):
        return z0 + rise * (1 - ((x - mid) / half) ** 2)
    for k in range(segments):
        a = x0 + (x1 - x0) * k / segments
        b = x0 + (x1 - x0) * (k + 1) / segments
        za, zb = z_at(a), z_at(b)
        length = math.hypot(b - a, zb - za) + 60
        ang = math.degrees(math.atan2(zb - za, b - a))
        c = ((a + b) / 2, y, (za + zb) / 2)
        parts.append(box(length, w, h, c).rotate(c, (c[0], c[1] + 1, c[2]), -ang))
    return parts, z_at


def route_9_arch_bridge():
    """The Kenneth F. Burns Memorial Bridge (Route 9 over Lake Quinsigamond)
    at its own length: three 50 m spans under paired steel through-arches
    with hangers, 25 m girder approaches to the abutments, rounded wall
    piers, parapets and lamp posts. 250 m, so it reaches the lake's banks
    (116 m and 103 m from the line); the 60 m model was declined. X along
    the bridge, Y across, Z up; old colours."""
    half = 125_000
    deck_under, deck_top = 6_000, 7_500
    concrete, steel = [], []
    for x in (-100_000, -75_000, -25_000, 25_000, 75_000, 100_000):
        concrete.append(box(4_000, 15_000, 800, (x, 0, 400)))                         # footing
        concrete.append(box(2_400, 11_000, deck_under - 800, (x, 0, (deck_under + 800) / 2)))
        for s in (-1, 1):                                                            # rounded pier noses
            concrete.append(_frustum(1_200, 1_200, deck_under - 800, (x, s * 5_500, 800), n=12))
    concrete.append(box(2 * half, 14_000, deck_top - deck_under, (0, 0, (deck_under + deck_top) / 2)))
    for s in (-1, 1):
        concrete.append(box(2 * half, 400, 1_100, (0, s * 6_800, deck_top + 550)))   # parapet
        concrete.append(box(4_000, 16_000, deck_top, (s * (half - 2_000), 0, deck_top / 2)))  # abutment
    for cx in (-50_000, 0, 50_000):
        x0, x1 = cx - 24_000, cx + 24_000
        for y in (-6_400, 6_400):
            rib, z_at = _rib(x0, x1, deck_top, 6_000, y)
            steel += rib
            for k in range(1, 12):                                                   # hangers
                hx = x0 + (x1 - x0) * k / 12
                top = z_at(hx)
                steel.append(box(120, 120, top - deck_top, (hx, y, (top + deck_top) / 2)))
        steel.append(box(800, 12_800, 500, (cx, 0, deck_top + 6_000 + 200)))         # crown brace
    for x in range(-half + 12_500, half, 25_000):
        for s in (-1, 1):
            steel.append(_frustum(110, 90, 5_500, (x, s * 6_800, deck_top + 1_100), n=6))
            steel.append(box(900, 250, 200, (x, s * 6_500, deck_top + 6_600)))
    return "r/1", "250000 x 16000 x 14000mm (Route 9 Burns bridge)", [
        (_compound(concrete), BANK_COPING), (_compound(steel), I290_STEEL)]


KK_CLINKER = "#956256"
KK_SANDSTONE = "#E6E0D4"


def krugkoppel_bridge():
    """The Krugkoppelbrücke (Hamburg, Schumacher, 1920s): one wide segmental
    arch over the Alster and a small arch for the riverside path at each
    end, red clinker spandrels, sandstone arch rings, string course and
    coping, a clinker parapet with sandstone posts, clinker pylons at the
    four corners and lamps. X across the river, Y the roadway, Z up; the
    old 60 m envelope, so the span fit is unchanged."""
    spring = 0
    width = 18_000
    deck = 7_200
    arches = ((0, 30_000, 5_600), (-23_500, 8_000, 3_400), (23_500, 8_000, 3_400))
    body = cq.Workplane("XY").box(60_000, width, deck + 600).translate((0, 0, (deck - 600) / 2))
    stone = []
    for x, span, rise in arches:
        r, dz = _segmental(span, rise)
        cyl = cq.Workplane("XZ").center(x, spring + dz).circle(r).extrude(width, both=True)
        body = body.cut(cyl)
        ring = (cq.Workplane("XZ").center(x, spring + dz).circle(r + 800).circle(r).extrude(150, both=True)
                .intersect(cq.Workplane("XY").box(span + 2_000, 400, rise + 1_000).translate((x, 0, spring + (rise + 1_000) / 2))))
        for s in (-1, 1):
            stone.append(ring.val().translate((0, s * (width / 2 + 100), 0)))
    for x in (-16_200, 16_200):                                                 # pier footings at the water
        stone.append(box(3_000, width + 800, 1_200, (x, 0, 0)))
    stone.append(box(60_400, width + 400, 350, (0, 0, deck - 300)))            # string course
    brick = [body.val()]
    lamps = []
    for s in (-1, 1):
        y = s * (width / 2 - 300)
        brick.append(box(60_000, 500, 1_000, (0, y, deck + 500)))              # parapet
        stone.append(box(60_200, 700, 250, (0, y, deck + 1_125)))              # coping
        for x in range(-24_000, 24_001, 6_000):                                # sandstone posts in the parapet
            stone.append(box(700, 700, 1_400, (x, y, deck + 700)))
        for e in (-1, 1):                                                       # corner pylons
            xc = e * 28_500
            brick.append(box(3_000, 3_000, 4_200, (xc, y + s * 900, deck + 2_100)))
            stone.append(box(3_400, 3_400, 400, (xc, y + s * 900, deck + 4_400)))
            stone.append(_frustum(1_500, 200, 1_200, (xc, y + s * 900, deck + 4_600), n=4).rotate((xc, y + s * 900, 0), (xc, y + s * 900, 1), 45))
        for x in (-12_000, 12_000):                                             # lamps over the main arch
            lamps.append(_frustum(100, 70, 3_600, (x, y, deck + 1_250), n=6))
            lamps.append(box(500, 500, 700, (x, y, deck + 5_100)))
    return "r/123", "60400 x 21800 x 13000mm (Krugkoppelbrücke)", [
        (_compound(brick), KK_CLINKER), (_compound(stone), KK_SANDSTONE), (_compound(lamps), NEWELL_SLATE)]


def alster_brick_arch_bridge():
    """A Hamburg Alster road bridge of the Schumacher years at the river's
    own width: three segmental arches (14, 22, 14 m) on sandstone-footed
    piers, clinker spandrels, sandstone arch rings and string course, a low
    sandstone plinth carrying an iron railing between sandstone posts, and
    lamps over the piers. 70 m, so it reaches banks 22 m and 51 m from the
    line; the 44 m kit needed 2.39x and was swapped. X across, Z up."""
    width = 14_000
    deck = 6_400
    arches = ((-20_500, 14_000, 3_600), (0, 22_000, 4_800), (20_500, 14_000, 3_600))
    body = cq.Workplane("XY").box(70_000, width, deck + 600).translate((0, 0, (deck - 600) / 2))
    stone, iron = [], []
    for x, span, rise in arches:
        r, dz = _segmental(span, rise)
        body = body.cut(cq.Workplane("XZ").center(x, dz).circle(r).extrude(width, both=True))
        ring = (cq.Workplane("XZ").center(x, dz).circle(r + 700).circle(r).extrude(150, both=True)
                .intersect(cq.Workplane("XY").box(span + 2_000, 400, rise + 1_000).translate((x, 0, (rise + 1_000) / 2))))
        for s in (-1, 1):
            stone.append(ring.val().translate((0, s * (width / 2 + 100), 0)))
    for x in (-13_250, 13_250):
        stone.append(box(3_000, width + 800, 1_400, (x, 0, 0)))                   # pier footing
        for s in (-1, 1):                                                         # rounded cutwater
            stone.append(_frustum(1_300, 1_300, 2_600, (x, s * (width / 2 + 400), -600), n=10))
            stone.append(_frustum(1_300, 200, 800, (x, s * (width / 2 + 400), 2_000), n=10))
    stone.append(box(70_400, width + 400, 350, (0, 0, deck - 300)))              # string course
    brick = [body.val()]
    for s in (-1, 1):
        y = s * (width / 2 - 250)
        stone.append(box(70_000, 500, 450, (0, y, deck + 225)))                  # plinth
        iron.append(box(70_000, 80, 80, (0, y, deck + 1_300)))                   # handrail
        iron.append(box(70_000, 60, 60, (0, y, deck + 700)))                     # lower rail
        for x in range(-34_000, 34_001, 1_000):                                   # balusters
            iron.append(box(40, 40, 900, (x, y, deck + 900)))
        for x in range(-35_000 + 600, 35_000, 7_700):                             # sandstone posts
            stone.append(box(700, 700, 1_300, (x, y, deck + 650)))
        for x in (-13_250, 13_250):                                               # lamps over the piers
            iron.append(_frustum(100, 70, 3_400, (x, y, deck + 1_300), n=6))
            iron.append(box(450, 450, 650, (x, y, deck + 4_950)))
    return "r/124", "70400 x 16600 x 12000mm (Alster brick arch bridge)", [
        (_compound(brick), KK_CLINKER), (_compound(stone), KK_SANDSTONE), (_compound(iron), NEWELL_SLATE)]


def _bar(p, q, y, w=300, h=300):
    """A straight member from p to q (x, z) in the XZ plane at y."""
    (ax, az), (bx, bz) = p, q
    length = math.hypot(bx - ax, bz - az) + w
    ang = math.degrees(math.atan2(bz - az, bx - ax))
    c = ((ax + bx) / 2, y, (az + bz) / 2)
    return box(length, w, h, c).rotate(c, (c[0], c[1] + 1, c[2]), -ang)


VY_STONE = "#CCC7BE"


def vysehrad_railway_bridge():
    """The Vysehrad railway bridge (Prague, 1901) at the Vltava's width:
    three 62 m steel bowstring trusses over the river, parabolic top chords
    with verticals, diagonals and overhead bracing, on stone piers with
    cutwaters; plate-girder approach spans to stone abutments. 230 m, so it
    reaches banks 97 m and 95 m from the line; the 60 m kit was declined.
    X across the river, Y along the track, Z up; old colours."""
    span, rise, panels = 62_000, 9_000, 10
    deck = 8_000                                   # rail level 9 m, girders below
    half_w = 3_600
    steel, stone = [], []
    centres = (-span, 0, span)
    piers = (-1.5 * span, -0.5 * span, 0.5 * span, 1.5 * span)
    for cx in centres:
        x0, x1 = cx - span / 2 + 1_500, cx + span / 2 - 1_500
        for y in (-half_w, half_w):
            rib, z_at = _rib(x0, x1, deck, rise, y, segments=panels, w=500, h=700)
            steel += rib
            steel.append(box(x1 - x0, 500, 900, ((x0 + x1) / 2, y, deck + 450)))        # bottom chord
            for k in range(1, panels):
                xk = x0 + (x1 - x0) * k / panels
                steel.append(_bar((xk, deck + 900), (xk, z_at(xk)), y, 250, 250))     # vertical
                xn = x0 + (x1 - x0) * (k + (1 if k < panels / 2 else -1)) / panels
                steel.append(_bar((xk, z_at(xk)), (xn, deck + 900), y, 180, 180))     # diagonal
        for k in range(2, panels - 1, 2):                                             # overhead bracing
            xk = x0 + (x1 - x0) * k / panels
            steel.append(box(300, 2 * half_w, 300, (xk, 0, z_at(xk) - 200)))
        steel.append(box(x1 - x0, 2 * half_w, 500, ((x0 + x1) / 2, 0, deck + 250)))   # deck
    for x in piers:
        stone.append(box(5_000, 2 * half_w + 2_000, deck + 1_500, (x, 0, (deck - 1_500) / 2)))
        for s in (-1, 1):                                                             # cutwaters
            stone.append(_frustum(2_500, 2_500, deck - 2_500, (x, s * (half_w + 1_000), -1_500), n=12))
            stone.append(_frustum(2_500, 300, 1_800, (x, s * (half_w + 1_000), deck - 4_000), n=12))
        stone.append(box(5_600, 2 * half_w + 2_600, 400, (x, 0, deck + 200)))        # pier cap
    for s in (-1, 1):                                                                 # approaches
        xa = s * (1.5 * span + 12_000)
        for y in (-half_w + 600, half_w - 600):
            steel.append(box(19_000, 400, 1_600, (xa, y, deck)))
        steel.append(box(19_000, 2 * half_w, 500, (xa, 0, deck + 250)))
        stone.append(box(4_000, 2 * half_w + 2_000, deck + 2_000, (s * (1.5 * span + 23_500), 0, (deck - 2_000) / 2 + 500)))
    for s in (-1, 1):                                                                 # railings
        steel.append(box(2 * (1.5 * span + 21_500), 80, 80, (0, s * (half_w + 400), deck + 1_500)))
    return "r/14", "230000 x 11200 x 17000mm (Vysehrad railway bridge)", [
        (_compound(stone), VY_STONE), (_compound(steel), I290_STEEL)]
