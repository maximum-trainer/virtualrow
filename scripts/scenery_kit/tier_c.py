"""Tier C: crossings (arches, beams, truss, bascule, suspension, lift bridges).

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .config import (  # noqa: F401
    HQ,
)
from .palette import (  # noqa: F401
    ABUT_STONE,
    BASC_HOUSE,
    BASC_STEEL,
    BR_CONC,
    BR_RAIL,
    CANT_STEEL,
    GIRDER,
    LIFT_RED,
    LIFT_WHITE,
    PARAPET,
    STONE_ARCH,
    SUSP_CABLE,
    SUSP_DECK,
    SUSP_TOWER,
    TRUSS_GRN,
    VOUSS,
)
from .core import (  # noqa: F401
    _hq_c01,
    _hq_c02,
    box,
    ellipsoid,
    strut,
)

# ============================================================
# TIER C - crossings (c01 masonry arch, c02 concrete beam)
# ============================================================
def c01():
    parts=[]
    L=60000; D=9000; deckZ=9000
    # three semicircular arches on piers
    body=cq.Workplane("XY").box(L,D,10000).translate((0,0,5000))
    for cx in (-20000,0,20000):
        arch=(cq.Workplane("XZ").moveTo(cx-7000,0).lineTo(cx-7000,4000).threePointArc((cx,11000),(cx+7000,4000)).lineTo(cx+7000,0).close()
              .extrude(D+200).translate((0,(D+200)/2,0)))
        body=body.cut(arch)
    parts.append((body, STONE_ARCH))
    # voussoir ring accents
    rings=None
    for cx in (-20000,0,20000):
        ring=(cq.Workplane("XZ").moveTo(cx-7300,3800).threePointArc((cx,11300),(cx+7300,3800))
              .threePointArc((cx,10700),(cx-6700,3800)).close().extrude(D+260).translate((0,(D+260)/2,0)))
        rings=ring if rings is None else rings.union(ring)
    parts.append((rings, VOUSS))
    # parapet
    parts.append((cq.Workplane("XY").box(L,D,1200).cut(cq.Workplane("XY").box(L,D-1600,1200)).translate((0,0,10600)), PARAPET))
    if HQ: parts += _hq_c01(L, D)
    return "c", "60000 x 9000 x 12000mm", parts

def c02():
    parts=[]
    deck=cq.Workplane("XY").box(80000,14000,1500).translate((0,0,9250))
    parts.append((deck, BR_CONC))
    for xo in (-20000,20000):
        parts.append((cq.Workplane("XY").box(2200,14000,8500).edges("|Z").fillet(300).translate((xo,0,4250)), BR_CONC))
    for yo in (-6800,6800):
        parts.append((cq.Workplane("XY").box(80000,200,1100).translate((0,yo,10550)), BR_RAIL))
    railposts=None
    for xo in range(-38000,38001,4000):
        rp=cq.Workplane("XY").box(200,13600,250).translate((xo,0,10000))
        railposts=rp if railposts is None else railposts.union(rp)
    if HQ: parts += _hq_c02()
    return "c", "80000 x 14000 x 10000mm", parts

# --- Tier C ---
def c03():  # steel through-truss 70x8x12 (rower passes inside)
    p=[]; L=70000; ys=(-4000,4000); panels=10; step=L/panels
    p.append((box(L,8000,400,(0,0,2000)), CANT_STEEL))              # deck
    for y in ys:
        p.append((strut((-L/2,y,2000),(L/2,y,2000),250), TRUSS_GRN))     # bottom chord
        p.append((strut((-L/2,y,10000),(L/2,y,10000),250), TRUSS_GRN))   # top chord
        for i in range(panels+1):
            x=-L/2+i*step
            p.append((strut((x,y,2000),(x,y,10000),180), TRUSS_GRN))     # verticals
        for i in range(panels):
            x=-L/2+i*step
            p.append((strut((x,y,2000),(x+step,y,10000),150), TRUSS_GRN)) # diagonals
    for x in (-L/2,L/2):                                             # portal bracing
        p.append((strut((x,-4000,10000),(x,4000,10000),250), TRUSS_GRN))
    return "c","70000 x 8000 x 12000mm",p

def c04():  # twin plate-girder rail bridge 45x9x8
    p=[]; L=45000
    for x in (-L/2+2500,L/2-2500):
        p.append((box(5000,10000,6000,(x,0,3000)), ABUT_STONE))     # stone abutments
    for y in (-4000,4000):
        p.append((box(L,700,3000,(0,y,5000)), GIRDER))              # plate girders
    p.append((box(L,8000,700,(0,0,6500)), GIRDER))                  # ballasted deck
    p.append((box(L,600,500,(0,4600,6000)), GIRDER))               # cable trough
    return "c","45000 x 9000 x 8000mm",p

def c05():  # single-leaf bascule 30x10x14
    p=[]
    p.append((box(13000,9000,600,(-8500,0,7000)), BASC_STEEL))     # fixed approach deck
    p.append((box(2500,9000,7000,(-2000,0,3500)), BASC_HOUSE))     # pivot pier
    leaf=box(14000,8000,500,(7000,0,0))
    leaf=leaf.rotate((0,0,0),(0,1,0),44).translate((-1500,0,7000)) # raised leaf
    p.append((leaf, BASC_STEEL))
    p.append((box(3000,8000,3000,(-3500,0,4500)), BASC_STEEL))     # counterweight
    p.append((box(4000,3000,4500,(-1500,6000,9500)), BASC_HOUSE))  # machinery house
    p.append((ellipsoid(300,300,300,(8000,0,14000)), LIFT_RED))    # warning light
    return "c","30000 x 10000 x 14000mm",p

def c06():  # foot suspension 55x3x9
    p=[]; L=55000
    p.append((box(L,3000,300,(0,0,6000)), SUSP_DECK))              # deck
    for x in (-18000,18000):                                       # A-frame towers
        for y in (-1400,1400):
            p.append((strut((x,y,6000),(x,0,12000),300), SUSP_TOWER))
    # catenary main cable (sagging polyline)
    for y in (-1400,1400):
        pts=[];
        for i in range(13):
            t=i/12.0; x=-27500+t*L
            sag=1.0-abs(2*t-1); z=12000-4600*sag if abs(x)<18000 else 12000-4600*(1-abs(abs(x)-18000)/9500)
            pts.append((x,y,max(6300,z)))
        for a,b in zip(pts,pts[1:]):
            p.append((strut(a,b,90), SUSP_CABLE))
    p.append((box(L,120,900,(0,1450,6600)), SUSP_TOWER))           # mesh balustrade
    p.append((box(L,120,900,(0,-1450,6600)), SUSP_TOWER))
    return "c","55000 x 3000 x 9000mm",p

def c07():  # dutch lift bridge (ophaalbrug) 12x5x9
    p=[]
    for y in (-2000,2000):                                         # tall A-frame
        p.append((strut((-3000,y,0),(-1000,y,9000),250), LIFT_WHITE))
        p.append((strut((1000,y,0),(-1000,y,9000),250), LIFT_WHITE))
    p.append((strut((-1000,-2000,9000),(-1000,2000,9000),250), LIFT_WHITE)) # apex beam
    for y in (-2100,2100):                                         # balance beams
        p.append((box(9000,300,300,(2500,y,8600)), LIFT_WHITE))
    p.append((box(7000,4600,400,(3000,0,4000)), LIFT_WHITE))       # deck leaf
    for x in (500,6000):                                           # hanging rods
        for y in (-2100,2100):
            p.append((strut((x,y,8600),(x,y,4200),60), LIFT_RED))
    p.append((box(300,4600,700,(-1000,0,4400)), LIFT_RED))         # red trim counterweight box
    return "c","12000 x 5000 x 9000mm",p

def c08():  # steel cantilever 120x12x25
    p=[]; L=120000
    p.append((box(L,12000,1200,(0,0,10000)), CANT_STEEL))          # deck
    for x in (-30000,30000):                                       # towers
        for y in (-5000,5000):
            p.append((strut((x,y,10000),(x,y,25000),600), CANT_STEEL))
        p.append((strut((x,-5000,25000),(x,5000,25000),600), CANT_STEEL))
    for y in (-5000,5000):                                         # tapering top chords
        p.append((strut((-60000,y,11000),(-30000,y,25000),500), CANT_STEEL))
        p.append((strut((-30000,y,25000),(0,y,16000),500), CANT_STEEL))
        p.append((strut((0,y,16000),(30000,y,25000),500), CANT_STEEL))
        p.append((strut((30000,y,25000),(60000,y,11000),500), CANT_STEEL))
    return "c","120000 x 12000 x 25000mm",p

def c09():  # road suspension 140x14x32 (#1194 FR2): towers on the banks, deck 10 m up
    p=[]; L=140000; deckZ=10000; topZ=32000; tx=50000
    p.append((box(L,14000,1200,(0,0,deckZ)), BR_CONC))                 # deck
    for x in (-tx,tx):                                                  # portal towers
        for y in (-6500,6500):
            p.append((box(2200,1800,topZ,(x,y,topZ/2)), SUSP_TOWER))
        for z in (deckZ+6000,topZ-1500):
            p.append((box(2000,13000,1600,(x,0,z)), SUSP_TOWER))
    for y in (-6500,6500):                                              # main cables + hangers
        def cz(x):
            if abs(x)<=tx:
                return deckZ+2000+(topZ-deckZ-2000)*(x/tx)**2
            return topZ-(topZ-deckZ-600)*(abs(x)-tx)/(L/2-tx)
        xs=[-L/2+i*(L/28) for i in range(29)]
        for a,b in zip(xs,xs[1:]):
            p.append((strut((a,y,cz(a)),(b,y,cz(b)),220), SUSP_CABLE))
        for i in range(1,20):
            x=-tx+i*(2*tx/20)
            p.append((strut((x,y,deckZ+600),(x,y,cz(x)),70), SUSP_CABLE))
    for y in (-6900,6900):
        p.append((box(L,200,1100,(0,y,deckZ+1150)), BR_RAIL))           # parapet rails
    return "c","140000 x 14000 x 32000mm",p

def c10():  # cable-stayed 120x12x34 (#1194 FR2): one pylon per bank, fan stays
    p=[]; L=120000; deckZ=10000; topZ=34000; px=42000
    p.append((box(L,12000,1400,(0,0,deckZ)), BR_CONC))                 # deck
    for x in (-px,px):                                                  # H pylons
        for y in (-5600,5600):
            p.append((box(2000,1600,topZ,(x,y,topZ/2)), BR_CONC))
        p.append((box(1800,11200,1400,(x,0,deckZ-1500)), BR_CONC))
    for x0 in (-px,px):                                                 # fan stays both ways
        for y in (-5600,5600):
            for k in range(1,7):
                for d in (-1,1):
                    xa=x0+d*k*5800
                    if abs(xa)>L/2-500: continue
                    p.append((strut((x0,y,topZ-600-k*700),(xa,y,deckZ+700),60), SUSP_CABLE))
    for y in (-6000,6000):
        p.append((box(L,200,1100,(0,y,deckZ+1250)), BR_RAIL))
    return "c","120000 x 12000 x 34000mm",p


# `kit-bridge-detail` (docs/graphics-roadmap.md) — the concrete road bridge's
# LOD0 was 360 triangles: a bare slab on two wall piers, the rail a hairline
# (its 'railposts' were never added). From the boat it is the frame's biggest
# object. With SCENERY_BRIDGE=1 the rung gains what reads at that distance:
# a cornice along each deck edge casting a shadow line, girders in the shade
# under the deck, rounded piers under a cap with a waterline stain, and a
# parapet of upstand, posts and rail. Same envelope (80 x 14 x ~11 m).
BRIDGE_NATURAL = os.environ.get("SCENERY_BRIDGE") == "1"


def _c02_natural():
    from .palette import ALGAE2, CONC_DK, STEEL
    parts = []
    parts.append((box(80000, 13000, 1300, (0, 0, 9350)), BR_CONC))             # deck slab
    for yo in (-6750, 6750):
        parts.append((box(80000, 500, 1200, (0, yo, 9500)), BR_CONC))          # edge beam
        parts.append((box(80000, 700, 250, (0, yo * 1.01, 10125)), BR_CONC))    # cornice, overhangs the beam
        parts.append((box(80000, 280, 450, (0, yo, 10475)), CONC_DK))           # parapet upstand
        parts.append((box(80000, 140, 140, (0, yo, 11400)), STEEL))             # top rail
        parts.append((box(80000, 70, 70, (0, yo, 10950)), STEEL))               # mid rail
        for xo in range(-38000, 38001, 2500):
            parts.append((box(110, 110, 750, (xo, yo, 11025)), STEEL))          # posts
    for yo in (-4200, -1400, 1400, 4200):
        parts.append((box(80000, 550, 900, (0, yo, 8250)), CONC_DK))            # girders
    for xo in (-20000, 20000):
        pier = cq.Workplane("XY").box(2000, 12000, 7400).edges("|Z").fillet(950).translate((xo, 0, 3700))
        parts.append((pier, BR_CONC))
        parts.append((box(2800, 13600, 600, (xo, 0, 7700)), CONC_DK))           # pier cap
        stain = cq.Workplane("XY").box(2060, 12060, 700).edges("|Z").fillet(970).translate((xo, 0, 350))
        parts.append((stain, ALGAE2))                                         # waterline stain
    if HQ:
        parts += _hq_c02()
    return "c", "80000 x 14000 x 11500mm", parts


# `kit-bridge-detail` — the steel cantilever's deck was one 1.2 m box of
# the near-black painted steel, so from the boat underneath it read as a
# black slab. With SCENERY_BRIDGE=1 it is built as such bridges are: a
# concrete deck slab on four steel girders, the soffit light between dark
# girder strips. Towers and chords as before.
def _c08_natural():
    _, size, parts = _c08_plain()
    deck = [q for q in parts if q[1] == CANT_STEEL][0]
    parts = [q for q in parts if q is not deck]
    L = 120000
    parts.append((box(L, 12000, 450, (0, 0, 10375)), BR_CONC))                 # deck slab
    for y in (-5400, -1800, 1800, 5400):
        parts.append((box(L, 600, 750, (0, y, 9775)), CANT_STEEL))              # girders
    return "c", size, parts


_c08_plain = c08
if BRIDGE_NATURAL:
    c02 = _c02_natural
    c08 = _c08_natural
