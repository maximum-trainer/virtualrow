"""Tier A: universal rowing furniture (buoys, docks, finish tower, launches).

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
    ALGAE,
    BLACK,
    BUOY_RED,
    BUOY_YEL,
    CLEAT,
    CONCRETE,
    DECK_PALE,
    DECK_TIMB,
    DIGITS,
    ENGINE,
    FLAG_RED,
    FLOAT_DK,
    FRAME_CREAM,
    GALV,
    GAZ_PLINTH,
    GAZ_POST,
    GAZ_ROOF,
    GLAZE,
    HULL_TRIM,
    HULL_WHITE,
    PILE,
    POST_GREY,
    POST_PALE,
    RAIL_DARK,
    RAIL_PALE,
    ROOF_SLATE,
    STEEL,
    TIMBER,
    WHITE,
)
from .core import (  # noqa: F401
    _bx,
    _fused,
    _hq_a01,
    _hq_a02,
    _hq_a03,
    _hq_a04,
    _hq_a05,
    _hq_a06,
    _hq_a07,
    _hq_a08,
    _hq_a09,
    _hq_a10,
    _hq_a11,
    _hq_a12,
    _rod,
    _slip_strip,
)

# ============================================================
# TIER A - universal rowing furniture (all 12)
# ============================================================
def a01():
    # Lane buoy: flattened sphere, red. (Albano: colour varies by distance;
    # red is the start/finish-zone colour, the most recognisable — see PR notes.)
    s = cq.Workplane("XY").sphere(150)
    from OCP.gp import gp_GTrsf
    from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
    gt = gp_GTrsf(); gt.SetValue(3, 3, 0.88)
    flat = cq.Shape(BRepBuilderAPI_GTransform(s.val().wrapped, gt, True).Shape())
    return "a", "dia 300mm", [(flat, BUOY_RED)] + (_hq_a01() if HQ else [])

def a02():
    parts = []
    body = cq.Workplane("XY").circle(300).extrude(900).translate((0, 0, -450))
    parts.append((body, BUOY_YEL))
    ribs = None
    for ang in range(0, 360, 45):
        r = cq.Workplane("XZ").rect(12, 900).extrude(305).translate((0, 0, -450)).rotate((0,0,0),(0,0,1),ang)
        ribs = r if ribs is None else ribs.union(r)
    parts.append((ribs, "#D89A1F"))
    band = cq.Workplane("XY").circle(302).extrude(120).translate((0,0,300))
    parts.append((band, BLACK))
    top = cq.Workplane("XY").circle(310).extrude(20).translate((0,0,450))
    parts.append((top, BLACK))
    eye = cq.Workplane("XY").circle(28).extrude(70).translate((0,0,470))
    parts.append((eye, "#5A5A55"))
    if HQ: parts += _hq_a02()
    return "a", "dia 600 x 900mm", parts

def a03():
    parts = []
    deck = cq.Workplane("XY").box(6000, 2400, 80).translate((0,0,40))
    if not HQ: parts.append((deck, DECK_TIMB))
    for yo in (-700, 700):
        parts.append((cq.Workplane("XY").box(5800,500,300).translate((0,yo,-150)), FLOAT_DK))
    edge = (cq.Workplane("XY").box(6000,2400,30)
            .cut(cq.Workplane("XY").box(5940,2340,30)).translate((0,0,80)))
    parts.append((edge, FLOAT_DK))
    cleats = None
    for xo in (-2000,0,2000):
        for yo in (-1000,1000):
            c = cq.Workplane("XY").box(120,60,70).translate((xo,yo,115))
            cleats = c if cleats is None else cleats.union(c)
    parts.append((cleats, CLEAT))
    if HQ: parts += _hq_a03()
    return "a", "6000 x 2400 x 450mm", parts

def a04():
    # Fixed timber landing stage on piles, 3 steps, handrail one side
    parts = []
    deck = cq.Workplane("XY").box(12000,3000,200).translate((0,0,1100))
    if not HQ: parts.append((deck, TIMBER))
    piles = None
    for xo in (-5000,-1600,1600,5000):
        for yo in (-1300,1300):
            p = cq.Workplane("XY").box(250,250,1300).translate((xo,yo,550))
            piles = p if piles is None else piles.union(p)
    parts.append((piles, PILE))
    steps = None
    for i in range(3):
        s = cq.Workplane("XY").box(2400,500,60).translate((0,1600+i*260,900-i*330))
        steps = s if steps is None else steps.union(s)
    parts.append((steps, TIMBER))
    railposts = None
    for xo in range(-5500,5501,1500):
        rp = cq.Workplane("XY").box(80,80,1000).translate((xo,-1450,1700))
        railposts = rp if railposts is None else railposts.union(rp)
    rail = cq.Workplane("XZ").box(11000,80,80).translate((0,-1450,2100))
    parts.append((railposts.union(rail), RAIL_PALE))
    if HQ: parts += _hq_a04()
    return "a", "12000 x 3000 x 1200mm", parts

def a05():
    parts=[]
    deck = cq.Workplane("XY").box(3500,1400,100)
    parts.append((deck, DECK_PALE))
    for yo in (-400,400):
        parts.append((cq.Workplane("XY").box(3200,400,300).translate((0,yo,-250)), FLOAT_DK))
    platform = cq.Workplane("XY").box(1200,1000,60).translate((-800,0,80))
    parts.append((platform, DECK_TIMB))
    post = cq.Workplane("XY").circle(35).extrude(750).translate((1500,0,50))
    parts.append((post, POST_PALE))
    if HQ: parts += _hq_a05()
    return "a", "3500 x 1400 x 800mm", parts

def a06():
    parts=[]
    posts=None
    for x in (-1300,1300):
        for y in (-1300,1300):
            p=cq.Workplane("XY").box(180,180,3200).translate((x,y,1600))
            posts=p if posts is None else posts.union(p)
    parts.append((posts, FRAME_CREAM))
    slab=cq.Workplane("XY").box(2900,2900,140).translate((0,0,3200))
    parts.append((slab, FRAME_CREAM))
    cabin=(cq.Workplane("XY").box(2900,2900,2600)
           .cut(cq.Workplane("XY").box(2640,2640,2600))
           .translate((0,0,4600)))
    window=cq.Workplane("XY").box(2500,220,1600).translate((0,1360,4900))
    cabin=cabin.cut(window)
    parts.append((cabin, FRAME_CREAM))
    parts.append((cq.Workplane("XY").box(2500,60,1600).translate((0,1360,4900)), GLAZE))
    roof=cq.Workplane("XY").box(3300,3300,120).translate((0,0,6000))
    parts.append((roof, ROOF_SLATE))
    stair=None
    for i in range(9):
        t=cq.Workplane("XY").box(600,280,50).translate((1500,0,i*380))
        stair=t if stair is None else stair.union(t)
    railp=cq.Workplane("XY").box(80,700,3400).translate((1620,0,1700))
    parts.append((stair.union(railp), FRAME_CREAM))
    if HQ: parts += _hq_a06()
    return "a", "3000 x 3000 x 6500mm", parts

def a07():
    parts=[]
    parts.append((cq.Workplane("XY").box(80,60,2400).translate((0,0,1200)), POST_GREY))
    parts.append((cq.Workplane("XY").box(900,50,500).translate((0,5,2050)), WHITE))
    # "500" style digit bars
    if not HQ: parts.append((cq.Workplane("XY").box(600,10,60).translate((0,-20,2050)), DIGITS))
    if HQ: parts += _hq_a07()
    return "a", "900 x 60 x 2400mm", parts

def a08():
    # Umpire launch: open motor launch, hull white, blue trim, dark engine
    parts=[]
    hull=(cq.Workplane("XY").box(5200,1800,900).edges("|Z").fillet(400)
          .edges(">Z").fillet(120).translate((0,0,450)))
    # carve open cockpit
    hull=hull.cut(cq.Workplane("XY").box(3800,1200,600).translate((0,0,750)))
    parts.append((hull, HULL_WHITE))
    trim=cq.Workplane("XY").box(5200,1800,120).edges("|Z").fillet(400).translate((0,0,830))
    trim=trim.cut(cq.Workplane("XY").box(3820,1220,200).translate((0,0,830)))
    parts.append((trim, HULL_TRIM))
    for yo in (-350,350):
        parts.append((cq.Workplane("XY").box(900,300,120).translate((-400,yo,760)), TIMBER))
    # Upright across the beam: box(1400,60,400) on the XZ plane lay flat, a
    # plank floating over the cockpit (silhouette, 2026-12-23).
    if not HQ: parts.append((cq.Workplane("XY").box(40,1100,380).translate((1100,0,1090)), GLAZE))
    engine=cq.Workplane("XY").box(500,500,700).translate((-2300,0,700))
    parts.append((engine, ENGINE))
    flag=cq.Workplane("XY").circle(20).extrude(900).translate((-2500,0,850))
    parts.append((flag, "#5A5A55"))
    if HQ: parts += _hq_a08()
    return "a", "5200 x 1800 x 1500mm", parts

def a09():
    # Hexagonal gazebo
    parts=[]
    plinth=cq.Workplane("XY").polygon(6,4400).extrude(300)
    parts.append((plinth, GAZ_PLINTH))
    posts=None
    for i in range(6):
        ang=math.radians(i*60)
        x=1900*math.cos(ang); y=1900*math.sin(ang)
        p=cq.Workplane("XY").circle(90).extrude(2600).translate((x,y,300))
        posts=p if posts is None else posts.union(p)
    parts.append((posts, GAZ_POST))
    # balustrade
    bal=None
    for i in range(6):
        a1=math.radians(i*60); a2=math.radians((i+1)*60)
        x1,y1=1900*math.cos(a1),1900*math.sin(a1)
        x2,y2=1900*math.cos(a2),1900*math.sin(a2)
        mx,my=(x1+x2)/2,(y1+y2)/2
        ang=math.degrees(math.atan2(y2-y1,x2-x1))
        seg=cq.Workplane("XY").box(1700,80,700).translate((mx,my,650)).rotate((mx,my,0),(mx,my,1),ang)
        bal=seg if bal is None else bal.union(seg)
    if not HQ: parts.append((bal, GAZ_POST))
    # shingle roof cone
    roof=cq.Workplane("XY").polygon(6,4600).workplane(offset=1400).polygon(6,200).loft(ruled=True).translate((0,0,2900))
    parts.append((roof, GAZ_ROOF))
    if HQ: parts += _hq_a09()
    return "a", "dia 4200 x 3600mm", parts

def a10():
    # Concrete slipway: 4 m wide, falling 1 m over 8 m from the bank (-Y) to
    # the waterline (+Y). It used to be an XZ wedge with a level top and a
    # sloping underside, which sloped along the bank and never met the water.
    parts=[]
    ramp=(cq.Workplane("YZ").polyline([(-4000,0),(-4000,1000),(4000,0)]).close()
          .extrude(4000).translate((-2000,0,0)))
    parts.append((ramp, CONCRETE))
    kerbs=None
    for xo in (-1925,1925):
        k=_slip_strip(-4000,4000,0,120,150,xo)
        kerbs=k if kerbs is None else kerbs.fuse(k)
    parts.append((kerbs, "#9A968C"))
    parts.append((_slip_strip(1800,4000,0,25,3700), ALGAE))
    if HQ: parts += _hq_a10()
    return "a", "4000 x 8000 x 1000mm", parts

def a11():
    parts=[]
    posts=None
    for xo in (-1200,1200):
        p=cq.Workplane("XY").circle(28).extrude(1100).translate((xo,0,0))
        posts=p if posts is None else posts.union(p)
    # Rails span between the posts, which stand at x = ±1200. Workplane("XZ")
    # extrudes along -Y, so these ran 2.4 m out from the bank instead of along
    # it — the model measured 2.4 m deep as well as 2.4 m wide (issue #232).
    top=cq.Workplane("YZ").circle(22).extrude(2400).translate((-1200,0,1100))
    mid=cq.Workplane("YZ").circle(18).extrude(2400).translate((-1200,0,600))
    parts.append((posts.union(top).union(mid), RAIL_DARK))
    if HQ: parts += _hq_a11()
    return "a", "2400 x 60 x 1100mm", parts

def a12():
    parts=[]
    pole=cq.Workplane("XY").circle(60).workplane(offset=8000).circle(20).loft()
    truck=cq.Workplane("XY").sphere(45).translate((0,0,8000))
    parts.append((pole.union(truck), WHITE))
    pennant=(cq.Workplane("XZ").moveTo(0,7900).lineTo(900,7650).lineTo(0,7400).close()
             .extrude(8).translate((0,60,0)))
    parts.append((pennant, FLAG_RED))
    if HQ: parts += _hq_a12()
    return "a", "dia 120 x 8000mm", parts

def a13():
    # #1183 D1 — finish gantry leg: a galvanised lattice tower standing on
    # the bank at each end of the gantry beam (a14), concrete footing,
    # a small service platform under the beam seat.
    parts = []
    parts.append((_bx(1100, 1100, 300, 0, 0, 150), CONCRETE))
    chords = []
    for px in (-250, 250):
        for py in (-250, 250):
            chords.append(_bx(90, 90, 6000, px, py, 3300))
    lacing = []
    for z0 in range(300, 6300, 2000):
        for py in (-250, 250):
            lacing.append(_rod((-250, py, z0), (250, py, z0 + 2000), 22))
        for px in (-250, 250):
            lacing.append(_rod((px, -250, z0 + 2000), (px, 250, z0), 22))
        lacing.append(_bx(560, 40, 40, 0, -250, z0)); lacing.append(_bx(560, 40, 40, 0, 250, z0))
        lacing.append(_bx(40, 560, 40, -250, 0, z0)); lacing.append(_bx(40, 560, 40, 250, 0, z0))
    parts.append((_fused(chords), GALV))
    parts.append((_fused(lacing), STEEL))
    parts.append((_bx(900, 900, 60, 0, 0, 6330), STEEL))
    return "a", "1100 x 1100 x 6360mm", parts

def a14():
    # #1183 D1/D2 — one 5 m module of the finish gantry beam: a box truss
    # carried on two a13 legs, with a red/white chequered fascia on both
    # faces (D2: red/white). Tiled across the river; the engine stretches
    # the tiles along X by at most a few per cent to fill the span.
    parts = []
    L = 5000; W = 700; H = 900; zc = 6360 + H / 2
    chords = [_bx(L, 70, 70, 0, sy * (W / 2), zc + sz * (H / 2)) for sy in (-1, 1) for sz in (-1, 1)]
    webs = []
    for i in range(5):
        x0 = -L / 2 + i * 1000
        y0, y1 = (-W / 2, W / 2) if i % 2 == 0 else (W / 2, -W / 2)
        webs.append(_rod((x0, y0, zc + H / 2), (x0 + 1000, y1, zc + H / 2), 20))
        webs.append(_bx(40, W, 40, x0, 0, zc - H / 2)); webs.append(_bx(40, W, 40, x0, 0, zc + H / 2))
    parts.append((_fused(chords), GALV))
    parts.append((_fused(webs), STEEL))
    # White fascia board on each face, red squares proud of it.
    red = []
    cols = 16; cw = L / cols; ch = 300
    white = [_bx(L, 30, 2 * ch, 0, sy * (W / 2 + 50), zc) for sy in (-1, 1)]
    for sy in (-1, 1):
        for c in range(cols):
            for r in range(2):
                if (c + r) % 2 == 0:
                    red.append(_bx(cw, 10, ch, -L / 2 + cw * (c + 0.5), sy * (W / 2 + 70), zc - ch / 2 + r * ch))
    # Squares meet only at their corners: kept as a compound, not fused.
    parts.append((cq.Compound.makeCompound(red), BUOY_RED))
    parts.append((_fused(white), WHITE))
    return "a", "5000 x 800 x 900mm", parts


# `kit-launch-hull` (docs/graphics-roadmap.md) — the umpire / coach launch was
# a 5.2 x 1.8 x 0.9 m box with rounded corners: upright sides, a flat bottom,
# no bow, a crate on the water beside the crew. With SCENERY_LAUNCH=1 it is a
# hull: a transom stern, a V bottom, sides that flare out to the gunwale, the
# sheer and forefoot rising to a raked stem, and a rubbing strake in the trim
# colour along the gunwale. The box stopped at the waterline; the hull goes
# on 0.28 m below it, as a launch draws, so it sits in the water, not on it.
# Cockpit, seats, windscreen, engine and flag stay where they were, the floor
# 0.45 m up where the coach stands (`LAUNCH_COCKPIT_M`), so `_hq_a08` still
# fits. Same footprint (5.2 x 1.8 m).
LAUNCH_NATURAL = os.environ.get("SCENERY_LAUNCH") == "1"

# Stations stern to bow (the strake's 30 mm brings the beam to the kit's
# 1.8 m): x, gunwale half-beam, sheer height, chine half-beam,
# chine height, keel height (mm).
_LAUNCH_STATIONS = (
    (-2600, 835, 900, 780, -20, -210),
    (-1400, 868, 900, 815, -50, -280),
    (300, 868, 915, 805, -40, -280),
    (1400, 795, 960, 640, 40, -240),
    (2150, 545, 1020, 350, 190, -90),
    (2600, 50, 1090, 30, 480, 320),
)


def _launch_hull(grow=0.0, lift=0.0):
    wp = None
    prev = 0.0
    for x, hb, sz, cb, cz, kz in _LAUNCH_STATIONS:
        hb2 = hb + grow if hb > 100 else hb
        pts = [(-hb2, sz + lift), (-(cb + grow * 0.6), cz), (0, kz), (cb + grow * 0.6, cz), (hb2, sz + lift)]
        wp = (cq.Workplane("YZ").workplane(offset=x) if wp is None else wp.workplane(offset=x - prev))
        wp = wp.polyline(pts).close()
        prev = x
    return wp.loft(ruled=False, combine=True)


def _a08_natural():
    parts = []
    cockpit = cq.Workplane("XY").box(3700, 1300, 900).translate((-250, 0, 900))  # floor at 450
    hull = _launch_hull().cut(cockpit)
    parts.append((hull, HULL_WHITE))
    strake = (_launch_hull(grow=30, lift=15)
              .cut(_launch_hull(grow=30, lift=15).translate((0, 0, -120)))
              .cut(_launch_hull(grow=-90, lift=300))
              .cut(cockpit))
    parts.append((strake, HULL_TRIM))
    for yo in (-350, 350):
        parts.append((cq.Workplane("XY").box(900, 300, 120).translate((-400, yo, 760)), TIMBER))
    # An upright screen across the beam on a helm console, as the HQ rung
    # has. box(1400, 60, 400) on the XZ plane lay flat: a plank floating
    # above the cockpit (silhouette, 2026-12-23).
    if not HQ:
        parts.append((cq.Workplane("XY").box(300, 800, 560).translate((1150, 0, 730)), HULL_WHITE))
        parts.append((cq.Workplane("XY").box(40, 1100, 380).translate((1310, 0, 1200)), GLAZE))
    engine = cq.Workplane("XY").box(500, 500, 700).translate((-2300, 0, 700))
    parts.append((engine, ENGINE))
    flag = cq.Workplane("XY").circle(20).extrude(900).translate((-2500, 0, 850))
    parts.append((flag, "#5A5A55"))
    if HQ:
        parts += _hq_a08()
    return "a", "5200 x 1800 x 1500mm", parts


if LAUNCH_NATURAL:
    a08 = _a08_natural
