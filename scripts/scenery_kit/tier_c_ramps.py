"""Tier C approach ramps (#1323): what joins a bridge deck to the land.

A real road bridge does not stop in mid-air over the bank: the road climbs to
it on an earth embankment or an approach viaduct, with an abutment where the
span lands. These are the pieces the engine lays along each approach
(`src/lib/scenery/bridgeRamps.ts`), stretched to the ramp's length and
tilted to its slope, so a span reads as something a car, a train or a
walker could cross.

Conventions shared by every piece here, which the engine relies on:
- X is along the ramp, Y across it, Z up; all dims in mm.
- A deck piece is 10 m long, centred on X, with its running surface at
  Z = 0 along its whole length: the engine shears it to the slope.
- The embankment, pier and abutment stand on a unit 6 m of height below
  Z = 0: the engine stretches them in Z to reach the ground.
- The embankment is a wedge: full height at -X (the bridge end), nothing at
  +X (the foot of the ramp), so one instance follows a whole ramp.
"""
import cadquery as cq  # noqa: F401
import os
import math

from .palette import (  # noqa: F401
    ALGAE,
    ABUT_STONE,
    ASPHALT,
    BR_CONC,
    BR_RAIL,
    COPING,
    GALV,
    PARAPET,
    STEEL,
)
from .core import box, strut

L = 10000          # deck piece length
UNIT_H = 6000      # unit height of the stretched pieces


def c20():  # road deck piece: carriageway, footways, parapet walls
    W = 10000
    p = []
    p.append((box(L, W, 600, (0, 0, -300)), BR_CONC))                 # deck slab
    p.append((box(L, 7000, 20, (0, 0, 10)), ASPHALT))                 # carriageway
    for s in (-1, 1):
        p.append((box(L, 1200, 150, (0, s * 4100, 75)), BR_CONC))     # footway
        p.append((box(L, 300, 1000, (0, s * 4850, 500)), PARAPET))    # parapet wall
        p.append((box(L, 400, 100, (0, s * 4850, 1050)), COPING))     # coping
    return "c", "10000 x 10000 x 1700mm", p


def c21():  # rail deck piece: ballast, one track, cess walls
    W = 8000
    p = []
    p.append((box(L, W, 600, (0, 0, -300)), BR_CONC))                 # deck slab
    p.append((box(L, 4200, 350, (0, 0, 175)), BR_RAIL))               # ballast
    for s in (-1, 1):
        p.append((box(L, 80, 160, (0, s * 717, 430)), STEEL))         # rails
        p.append((box(L, 250, 700, (0, s * 3875, 350)), BR_CONC))     # cess wall
    return "c", "10000 x 8000 x 1300mm", p


def c22():  # footpath deck piece: paving and balustrades
    W = 3500
    p = []
    p.append((box(L, W, 400, (0, 0, -200)), BR_CONC))                 # deck slab
    p.append((box(L, 3000, 20, (0, 0, 10)), ASPHALT))                 # path surface
    for s in (-1, 1):
        p.append((box(L, 80, 1000, (0, s * 1680, 500)), GALV))        # balustrade panel
        p.append((box(L, 120, 80, (0, s * 1680, 1040)), STEEL))       # handrail
    return "c", "10000 x 3500 x 1500mm", p


def c23():  # flight of steps: top at -X, Z = 0; foot at +X, Z = -6000
    W = 3500
    steps = 30
    run = 12000 / steps
    rise = UNIT_H / steps
    p = []
    flight = None
    for i in range(steps):
        x0 = -6000 + i * run
        top = -i * rise
        h = UNIT_H + top
        s = box(run, W, h, (x0 + run / 2, 0, top - h / 2))
        flight = s if flight is None else flight.fuse(s)
    p.append((flight, BR_CONC))
    for s in (-1, 1):
        y = s * 1650
        p.append((strut((-6000, y, 950), (6000, y, -UNIT_H + 950), 50), STEEL))   # handrail
        for i in range(0, steps + 1, 6):
            x = -6000 + i * run
            z = -i * rise
            p.append((strut((x, y, z), (x, y, z + 950), 40), STEEL))              # posts
    return "c", "12000 x 3500 x 6950mm", p


def c24():  # approach-viaduct pier: two columns and a crosshead
    p = []
    p.append((box(1500, 9000, 600, (0, 0, -300)), BR_CONC))           # crosshead
    for s in (-1, 1):
        p.append((box(900, 900, UNIT_H - 600, (0, s * 3000, -600 - (UNIT_H - 600) / 2)), BR_CONC))
    return "c", "1500 x 9000 x 6000mm", p


def c25():  # abutment: dressed stone block where the span lands
    p = []
    p.append((box(L, L, UNIT_H - 300, (0, 0, -300 - (UNIT_H - 300) / 2)), ABUT_STONE))
    p.append((box(L, L + 200, 300, (0, 0, -150)), COPING))
    return "c", "10000 x 10200 x 6000mm", p



# `kit-bridge-detail` — with SCENERY_BRIDGE=1 the abutment, where a mapped
# span lands on the bank, is masonry and not one stone box: a plinth course,
# pale dressed quoins at the corners, four projecting courses that throw
# shadow lines across the face, a string course and an overhanging coping.
# Same envelope; stretched in height like the plain block.
def _c25_natural():
    p = []
    top = -300
    h = UNIT_H - 300
    p.append((box(L - 300, L - 300, h, (0, 0, top - h / 2)), ABUT_STONE))             # wall core
    plinth = h * 0.12
    p.append((box(L + 200, L + 200, plinth, (0, 0, -UNIT_H + plinth / 2)), COPING))     # plinth course
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.append((box(700, 700, h, (sx * (L / 2 - 350), sy * (L / 2 - 350), top - h / 2)), COPING))  # quoins
    for k in range(1, 5):
        z = -UNIT_H + plinth + k * (h - plinth) / 5.6
        p.append((box(L - 100, L - 100, 50, (0, 0, z)), COPING))                      # projecting courses, dressed
    p.append((box(L + 100, L + 100, 220, (0, 0, top - 520)), COPING))                 # string course
    p.append((box(L + 300, L + 300, 300, (0, 0, -150)), COPING))                      # coping
    return "c", "10000 x 10200 x 6000mm", p




def _polyface(points):
    return cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in points], close=True))


def c26():  # earth embankment wedge with 1:1.5 batters
    top, base = 5000, 5000 + int(UNIT_H * 1.5)
    a_p, a_m = (-L / 2, top, 0), (-L / 2, -top, 0)                    # top edge, bridge end
    b_p, b_m = (L / 2, top, -UNIT_H), (L / 2, -top, -UNIT_H)          # foot of the ramp
    c_p, c_m = (-L / 2, base, -UNIT_H), (-L / 2, -base, -UNIT_H)      # batter toes, bridge end
    faces = [
        _polyface([a_p, a_m, b_m, b_p]),        # running surface
        _polyface([a_p, b_p, c_p]),             # batter +Y
        _polyface([a_m, c_m, b_m]),             # batter -Y
        _polyface([a_p, c_p, c_m, a_m]),        # bridge-end face
        _polyface([c_p, b_p, b_m, c_m]),        # base
    ]
    solid = cq.Solid.makeSolid(cq.Shell.makeShell(faces)).fix()
    return "c", "10000 x 28000 x 6000mm", [(solid, ALGAE)]


# `kit-bridge-detail` — with SCENERY_BRIDGE=1 the embankment's end, beside
# the abutment, is held by stone wing walls: from the water it was a bare
# green trapezoid either side of the abutment. A slab over the bridge-end
# face, 150 mm proud of it, in the abutment's stone under a pale coping
# along its sloping top edges.
def _c26_natural():
    _, _, parts = _c26_plain()
    top, base = 5000, 5000 + int(UNIT_H * 1.5)
    x0, depth = -L / 2 - 150, 400
    face = [(-base, -UNIT_H), (base, -UNIT_H), (top, 0), (-top, 0)]
    wall = cq.Workplane("YZ").polyline(face).close().extrude(depth).translate((x0, 0, 0))
    parts.append((wall.val(), ABUT_STONE))
    for s in (-1, 1):   # coping along each sloping edge, 250 mm wide
        a, b = (s * top, 0), (s * base, -UNIT_H)
        band = [a, b, (b[0] - s * 250, b[1]), (a[0] - s * 250, a[1])]
        cap = cq.Workplane("YZ").polyline(band).close().extrude(depth + 100).translate((x0 - 50, 0, 0))
        parts.append((cap.val(), COPING))
    return "c", "10000 x 28000 x 6000mm", parts


_c26_plain = c26
if os.environ.get("SCENERY_BRIDGE") == "1":
    c25 = _c25_natural
    c26 = _c26_natural
