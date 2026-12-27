"""Tier D-OSM: the generic OSM-building kit by profile and size band (#890 FR3).

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .palette import (  # noqa: F401
    CHIM,
    FRAME_STL,
    LOUVRE,
    MILL_BRK,
    OSM_APT_BALC,
    OSM_APT_JOINT,
    OSM_APT_WALL,
    OSM_CH_CROSS,
    OSM_CH_ROOF,
    OSM_CH_SPIRE,
    OSM_CH_WALL,
    OSM_COM_FASCIA,
    OSM_COM_GLAZE,
    OSM_COM_WALL,
    OSM_HOUSE_DOOR,
    OSM_HOUSE_ROOF,
    OSM_HOUSE_WALL,
    OSM_IND_ROOF,
    OSM_IND_ROOF_RIB,
    OSM_IND_WALL,
    OSM_RES_ROOF,
    OSM_RES_TRIM,
    OSM_RES_WALL,
    PUB_SIGN,
)
from .core import (  # noqa: F401
    box,
    cone,
    cyl,
    gable,
    pyramid,
)

# --- residential: brick block with a hip or gable roof ---
def d_osm_residential_small():  # 8 x 7 x 6
    p=[]
    p.append((box(8000,7000,3200,(0,0,1600)), OSM_RES_WALL))
    p.append((gable(8000,7000,3200,6000,0,0,0), OSM_RES_ROOF))
    p.append((box(900,200,2000,(0,3550,1000)), OSM_HOUSE_DOOR))        # front door
    for xo in (-2600, 2600):
        p.append((box(900,80,1200,(xo,3580,2000)), OSM_COM_GLAZE))     # window
    p.append((box(600,600,3800,(-3000,0,5100)), CHIM))                # chimney, from the wall top (it floated)
    return "d-osm","8000 x 7000 x 6000mm (OSM residential small)",p

def d_osm_residential_medium():  # 14 x 10 x 13
    p=[]
    p.append((box(14000,10000,10000,(0,0,5000)), OSM_RES_WALL))
    p.append((pyramid(14000,10000,10000,3000,0,0), OSM_RES_ROOF))      # hipped roof
    for z in (2200, 5400, 8600):
        for xo in (-5000, -1700, 1700, 5000):
            p.append((box(900,80,1400,(xo,5020,z)), OSM_COM_GLAZE))    # window strip
    p.append((box(1800,300,2600,(0,5100,1300)), OSM_RES_TRIM))         # entrance surround
    p.append((box(1400,200,2300,(0,5150,1150)), OSM_HOUSE_DOOR))
    return "d-osm","14000 x 10000 x 13000mm (OSM residential medium)",p

def d_osm_residential_large():  # 18 x 14 x 25
    p=[]
    p.append((box(18000,14000,24000,(0,0,12000)), OSM_RES_WALL))
    p.append((box(18400,14400,600,(0,0,24300)), OSM_RES_TRIM))         # parapet cornice
    for i in range(7):
        z = 1800 + i*3200
        p.append((box(18100,14100,200,(0,0,z+1500)), OSM_RES_ROOF))    # floor band
        for yo, yfront in ((7050,1), (-7050,-1)):
            for xo in range(-7000, 7001, 2300):
                p.append((box(1400,80,1600,(xo,yo,z)), OSM_COM_GLAZE))
    p.append((box(2400,300,2600,(0,7150,1300)), OSM_RES_TRIM))         # street entrance
    p.append((box(1800,200,2300,(0,7200,1150)), OSM_HOUSE_DOOR))
    return "d-osm","18000 x 14000 x 25000mm (OSM residential large)",p

# --- commercial: block + glazing bands + parapet, no visible pitched roof ---
def d_osm_commercial_small():  # 12 x 8 x 6
    p=[]
    p.append((box(12000,8000,5500,(0,0,2750)), OSM_COM_WALL))
    p.append((box(12200,8200,600,(0,0,5800)), OSM_COM_FASCIA))         # parapet
    p.append((box(11000,80,2600,(0,4040,1300)), OSM_COM_GLAZE))        # shopfront
    p.append((box(11200,150,400,(0,4100,2800)), OSM_COM_FASCIA))       # fascia band
    p.append((box(10600,140,220,(0,4120,3000)), PUB_SIGN))             # signage strip
    for xo in (-3600, 0, 3600):
        p.append((box(900,80,1200,(xo,4080,4400)), OSM_COM_GLAZE))     # upstairs windows
    return "d-osm","12000 x 8000 x 6000mm (OSM commercial small)",p

def d_osm_commercial_medium():  # 20 x 14 x 14
    p=[]
    p.append((box(20000,14000,13500,(0,0,6750)), OSM_COM_WALL))
    p.append((box(20400,14400,800,(0,0,13900)), OSM_COM_FASCIA))       # parapet cap
    for i in range(4):
        z = 1500 + i*3000
        p.append((box(20200,14200,1400,(0,0,z)), OSM_COM_GLAZE))       # glazing band
    for xo in range(-9000, 9001, 2400):
        p.append((box(200,14300,13500,(xo,0,6750)), FRAME_STL))        # mullions
    for xo in (-9800, 9800):
        for yo in (-6800, 6800):
            p.append((box(400,400,13500,(xo,yo,6750)), OSM_COM_FASCIA))# corner pier
    p.append((box(20000,2400,300,(0,7700,2700)), OSM_COM_FASCIA))      # entrance canopy
    return "d-osm","20000 x 14000 x 14000mm (OSM commercial medium)",p

def d_osm_commercial_large():  # 25 x 18 x 28
    p=[]
    p.append((box(25000,18000,27000,(0,0,13500)), OSM_COM_WALL))
    p.append((box(25400,18400,1000,(0,0,27700)), OSM_COM_FASCIA))      # parapet
    for i in range(8):
        z = 1800 + i*3200
        p.append((box(25200,18200,1800,(0,0,z)), OSM_COM_GLAZE))
    for xo in range(-11000, 11001, 2500):
        p.append((box(200,18300,27000,(xo,0,13500)), FRAME_STL))       # mullions
    for xo in (-12300, 12300):
        for yo in (-8800, 8800):
            p.append((box(500,500,27000,(xo,yo,13500)), OSM_COM_FASCIA))
    p.append((box(25000,3000,350,(0,9800,3000)), OSM_COM_FASCIA))      # lobby canopy
    p.append((box(16000,10000,2200,(0,0,28800)), FRAME_STL))           # roof plant
    return "d-osm","25000 x 18000 x 28000mm (OSM commercial large)",p

# --- industrial: sheds / warehouses with shallow gables and vents ---
def d_osm_industrial_small():  # 15 x 10 x 5
    p=[]
    p.append((box(15000,10000,3500,(0,0,1750)), OSM_IND_WALL))
    p.append((gable(15000,10000,3500,5000,0,0,0), OSM_IND_ROOF))
    for xo in (-5000, 0, 5000):
        p.append((box(200,10100,3500,(xo,0,1750)), OSM_IND_ROOF_RIB))  # wall rib
    p.append((box(3600,200,2600,(0,5060,1300)), OSM_IND_ROOF_RIB))     # roller door
    for xo in (-5500, 5500):
        p.append((box(1600,80,1200,(xo,5060,2600)), OSM_COM_GLAZE))
    return "d-osm","15000 x 10000 x 5000mm (OSM industrial small)",p

def d_osm_industrial_medium():  # 30 x 15 x 12
    p=[]
    p.append((box(30000,15000,8000,(0,0,4000)), OSM_IND_WALL))
    p.append((gable(30000,15000,8000,12000,0,0,0), OSM_IND_ROOF))
    for xo in range(-12000, 12001, 3000):
        p.append((box(200,15200,8000,(xo,0,4000)), OSM_IND_ROOF_RIB))
    # clerestory
    p.append((box(30000,2000,1200,(0,0,9200)), OSM_COM_GLAZE))
    p.append((box(4800,200,3200,(0,7560,1600)), OSM_IND_ROOF_RIB))     # roller door
    p.append((cyl(900,6000,(-12000,-5000,12000)), MILL_BRK))           # chimney
    return "d-osm","30000 x 15000 x 12000mm (OSM industrial medium)",p

def d_osm_industrial_large():  # 50 x 25 x 24
    p=[]
    p.append((box(50000,25000,18000,(0,0,9000)), OSM_IND_WALL))
    p.append((gable(50000,25000,18000,24000,0,0,0), OSM_IND_ROOF))
    for xo in range(-22000, 22001, 4000):
        p.append((box(240,25200,18000,(xo,0,9000)), OSM_IND_ROOF_RIB))
    # stair tower + lift headhouse
    p.append((box(5000,5000,22000,(-21000,-11000,11000)), OSM_IND_WALL))
    p.append((box(5000,5000,3200,(-21000,-11000,23600)), OSM_IND_ROOF))
    # roof-light monitors
    for xo in (-14000, 0, 14000):
        p.append((box(10000,3000,1600,(xo,0,19800)), OSM_COM_GLAZE))
    p.append((cyl(1200,9000,(20000,-10000,19500)), MILL_BRK))          # chimney
    p.append((box(7000,200,3800,(0,12560,1900)), OSM_IND_ROOF_RIB))    # roller door
    return "d-osm","50000 x 25000 x 24000mm (OSM industrial large)",p

# --- house: detached, pitched roofs, personalised silhouette ---
def d_osm_house_small():  # 7 x 6 x 5
    p=[]
    p.append((box(7000,6000,2800,(0,0,1400)), OSM_HOUSE_WALL))
    p.append((gable(7000,6000,2800,5000,0,0,0), OSM_HOUSE_ROOF))
    p.append((box(900,200,2000,(0,3050,1000)), OSM_HOUSE_DOOR))
    for xo in (-2200, 2200):
        p.append((box(900,80,1100,(xo,3080,2000)), OSM_COM_GLAZE))
    p.append((box(600,600,3100,(-2600,0,4350)), CHIM))                # chimney, from the wall top (it floated)
    return "d-osm","7000 x 6000 x 5000mm (OSM house small)",p

def d_osm_house_medium():  # 12 x 9 x 10
    p=[]
    p.append((box(12000,9000,5500,(0,0,2750)), OSM_HOUSE_WALL))
    p.append((gable(12000,9000,5500,10000,0,0,0), OSM_HOUSE_ROOF))
    p.append((box(2400,2400,2200,(0,-1200,6800)), OSM_HOUSE_WALL))     # dormer
    p.append((gable(2400,2400,6800,8600,0,-1200,0), OSM_HOUSE_ROOF))
    p.append((box(1000,200,2200,(0,4550,1100)), OSM_HOUSE_DOOR))
    for xo in (-3800, 3800):
        p.append((box(1200,80,1400,(xo,4580,3000)), OSM_COM_GLAZE))
    p.append((box(800,800,4800,(-4500,0,7900)), CHIM))                # chimney, from the wall top (it floated)
    return "d-osm","12000 x 9000 x 10000mm (OSM house medium)",p

def d_osm_house_large():  # 16 x 12 x 23 (manor / big detached villa)
    p=[]
    p.append((box(16000,12000,15000,(0,0,7500)), OSM_HOUSE_WALL))
    p.append((pyramid(16000,12000,15000,8000,0,0), OSM_HOUSE_ROOF))    # steep hip roof
    p.append((box(4500,4500,19000,(-5750,-6000,9500)), OSM_HOUSE_WALL))# corner turret
    p.append((cone(2600,100,4000,(-5750,-6000,19000)), OSM_HOUSE_ROOF))
    # bay window front
    p.append((box(3400,1400,4200,(0,7000,2100)), OSM_HOUSE_WALL))
    for xo in (-1200, 0, 1200):
        p.append((box(900,80,2400,(xo,7700,2000)), OSM_COM_GLAZE))
    # entrance porch
    p.append((box(2800,1200,3200,(0,6600,1600)), OSM_RES_TRIM))
    p.append((box(1600,200,2400,(0,7200,1200)), OSM_HOUSE_DOOR))
    # window grid
    for z in (6000, 10000):
        for xo in range(-6000, 6001, 3000):
            p.append((box(1100,80,1600,(xo,6080,z)), OSM_COM_GLAZE))
    p.append((box(900,900,2000,(5500,2000,16600)), CHIM))
    return "d-osm","16000 x 12000 x 23000mm (OSM house large)",p

# --- apartments: slab blocks with balconies ---
def d_osm_apartments_small():  # 14 x 9 x 7 (two-storey walk-up)
    p=[]
    p.append((box(14000,9000,6500,(0,0,3250)), OSM_APT_WALL))
    p.append((box(14200,9200,400,(0,0,6700)), OSM_APT_JOINT))          # parapet
    # entry stair + canopy
    p.append((box(2800,1600,2400,(0,5300,1200)), OSM_APT_JOINT))
    p.append((box(3400,2000,180,(0,5500,2600)), OSM_APT_BALC))
    for z in (2000, 5000):
        p.append((box(14000,600,500,(0,4600,z-200)), OSM_APT_BALC))    # balcony band
        for xo in range(-6000, 6001, 2400):
            p.append((box(1200,80,1400,(xo,4550,z)), OSM_COM_GLAZE))
    return "d-osm","14000 x 9000 x 7000mm (OSM apartments small)",p

def d_osm_apartments_medium():  # 22 x 12 x 14
    p=[]
    p.append((box(22000,12000,13500,(0,0,6750)), OSM_APT_WALL))
    p.append((box(22400,12400,500,(0,0,13800)), OSM_APT_JOINT))        # parapet
    for i in range(4):
        z = 2200 + i*3100
        p.append((box(22000,600,600,(0,6100,z)), OSM_APT_BALC))
        p.append((box(22200,12200,120,(0,0,z+1500)), OSM_APT_JOINT))   # floor band
        for xo in range(-9500, 9501, 2400):
            p.append((box(1300,80,1600,(xo,6050,z)), OSM_COM_GLAZE))
    for xo in range(-9500, 9501, 4800):
        p.append((box(200,12200,13500,(xo,0,6750)), OSM_APT_JOINT))    # party-wall joint
    return "d-osm","22000 x 12000 x 14000mm (OSM apartments medium)",p

def d_osm_apartments_large():  # 30 x 15 x 28
    p=[]
    p.append((box(30000,15000,27000,(0,0,13500)), OSM_APT_WALL))
    p.append((box(30400,15400,800,(0,0,27500)), OSM_APT_JOINT))        # parapet
    for i in range(9):
        z = 2000 + i*2900
        p.append((box(30000,600,700,(0,7600,z)), OSM_APT_BALC))
        p.append((box(30200,15200,200,(0,0,z+1500)), OSM_APT_JOINT))
        for xo in range(-13500, 13501, 2200):
            p.append((box(1300,80,1700,(xo,7550,z)), OSM_COM_GLAZE))
    for xo in range(-13000, 13001, 5000):
        p.append((box(240,15200,27000,(xo,0,13500)), OSM_APT_JOINT))
    p.append((box(12000,8000,1800,(0,0,28400)), OSM_APT_JOINT))        # roof plant
    return "d-osm","30000 x 15000 x 28000mm (OSM apartments large)",p

# --- church: nave + roof + tower + spire, scaled by band ---
def d_osm_church_small():  # 8 x 5 x 7 (chapel)
    p=[]
    p.append((box(8000,5000,3500,(0,0,1750)), OSM_CH_WALL))
    p.append((gable(8000,5000,3500,6000,0,0,0), OSM_CH_ROOF))
    # tiny belfry at the ridge
    p.append((box(1200,1200,900,(-3000,0,6000)), OSM_CH_WALL))
    p.append((pyramid(1400,1400,6900,2000,-3000,0), OSM_CH_SPIRE))
    p.append((box(80,600,200,(-3000,0,9000)), OSM_CH_CROSS))           # cross
    p.append((box(1000,200,2200,(0,2550,1100)), OSM_HOUSE_DOOR))
    for xo in (-1800, 1800):
        p.append((box(600,80,1400,(xo,2580,2000)), OSM_COM_GLAZE))     # lancet
    return "d-osm","8000 x 5000 x 7000mm (OSM church small)",p

def d_osm_church_medium():  # 12 x 7 x 15
    p=[]
    p.append((box(12000,7000,5000,(2000,0,2500)), OSM_CH_WALL))        # nave
    p.append((gable(12000,7000,5000,9000,2000,0,0), OSM_CH_ROOF))
    p.append((box(4500,4500,14000,(-5500,0,7000)), OSM_CH_WALL))       # tower
    p.append((box(4700,4700,1000,(-5500,0,14500)), LOUVRE))            # belfry louvres
    p.append((pyramid(4700,4700,15000,6000,-5500,0), OSM_CH_SPIRE))    # spire
    p.append((box(120,900,300,(-5500,0,21500)), OSM_CH_CROSS))
    # arched entrance
    p.append((box(1800,300,2600,(2000,3650,1300)), OSM_RES_TRIM))
    p.append((box(1400,200,2300,(2000,3700,1150)), OSM_HOUSE_DOOR))
    for xo in (-1500, 1500, 5500):
        p.append((box(700,80,2200,(xo,3580,3100)), OSM_COM_GLAZE))     # lancets along nave
    return "d-osm","12000 x 7000 x 15000mm (OSM church medium)",p

def d_osm_church_large():  # 20 x 10 x 32 (nave + aisles + west tower + spire)
    p=[]
    p.append((box(20000,10000,8000,(3000,0,4000)), OSM_CH_WALL))       # nave
    p.append((gable(20000,10000,8000,14000,3000,0,0), OSM_CH_ROOF))
    # aisles
    for yo in (-6500, 6500):
        p.append((box(20000,3000,4500,(3000,yo,2250)), OSM_CH_WALL))
        p.append((gable(20000,3000,4500,7200,3000,yo,0), OSM_CH_ROOF))
    # west tower + spire
    p.append((box(7000,7000,22000,(-7500,0,11000)), OSM_CH_WALL))
    p.append((box(7200,7200,1600,(-7500,0,22800)), LOUVRE))            # belfry
    p.append((pyramid(7200,7200,23600,8000,-7500,0), OSM_CH_SPIRE))
    p.append((box(180,1400,400,(-7500,0,32200)), OSM_CH_CROSS))
    # corner pinnacles on tower
    for xo in (-10500, -4500):
        for yo in (-3000, 3000):
            p.append((cone(600,80,2400,(xo,yo,22000)), OSM_CH_SPIRE))
    # clerestory windows + nave lancets
    for xo in range(-6000, 12001, 2400):
        p.append((box(900,80,2200,(xo,5080,10600)), OSM_COM_GLAZE))
        p.append((box(600,80,2400,(xo,5080,3000)), OSM_COM_GLAZE))
    # arched west entrance under tower
    p.append((box(2400,300,3400,(-7500,3700,1700)), OSM_RES_TRIM))
    p.append((box(1800,200,3000,(-7500,3750,1500)), OSM_HOUSE_DOOR))
    return "d-osm","20000 x 10000 x 32000mm (OSM church large)",p

# --- `kit-facades` (docs/graphics-roadmap.md) ---
# The recipes above glaze the street front only, so from the river (the
# side, the back) a house reads as a blank box. With SCENERY_FACADES=1 the
# build adds windows to the walls a rower sees as well; the default build
# is unchanged. The facade set ships beside the kit, in
# `public/assets/buildings/facades/`, and loads only while the flag is on.
FACADES = os.environ.get("SCENERY_FACADES") == "1"

def _spread(length, step, margin=1200):
    """Window centres along a wall: as many as fit `step` apart, centred."""
    n = max(1, int((length - 2 * margin) // step) + 1)
    return [(i - (n - 1) / 2) * step for i in range(n)]

# The pane stands GLASS_PROUD mm off the wall: with the 0.1 m near plane the
# depth buffer resolves about 5 cm at 300 m, and a pane any closer to its
# wall breaks up into it there.
GLASS_PROUD = 200

def facade_windows(w, d, zs, ww, wh, step, faces="bls", avoid=(), cx=0, xs=None):
    """Glazing on the back (b) and the two sides (s) of a w × d block centred
    on (cx, 0): a window `ww` wide and `wh` tall at every height in `zs`,
    `step` apart. A window whose centre falls inside an `avoid` rectangle
    (xmin, xmax, ymin, ymax) — a turret, a tower — is left out."""
    out = []
    def clear(x, y):
        return not any(a[0] <= x <= a[1] and a[2] <= y <= a[3] for a in avoid)
    for z in zs:
        if "b" in faces:
            for xo in (xs if xs is not None else _spread(w, step)):
                if clear(cx + xo, -d / 2):
                    out.append((box(ww, GLASS_PROUD + 40, wh, (cx + xo, -(d / 2 + GLASS_PROUD / 2 - 20), z)), OSM_COM_GLAZE))
        if "s" in faces:
            for yo in _spread(d, step):
                for sx in (-1, 1):
                    x = cx + sx * w / 2
                    if clear(x, yo):
                        out.append((box(GLASS_PROUD + 40, ww, wh, (x + sx * (GLASS_PROUD / 2 - 20), yo, z)), OSM_COM_GLAZE))
    return out

def _with_facades(fn, *extra):
    """The recipe, plus `extra` (a list of parts, or a function of none
    returning one) when the facade build is on."""
    def build():
        kind, desc, p = fn()
        if FACADES:
            for e in extra:
                p = p + (e() if callable(e) else e)
        return kind, desc, p
    build.__name__ = fn.__name__
    return build

def _church_large_glazing():
    # The nave lancets above sit inside the aisle and the clerestory floats
    # above the nave wall; the facade build glazes the walls themselves.
    p = []
    for xo in range(-3000, 12001, 2500):
        for ys in (-1, 1):
            p.append((box(800, GLASS_PROUD + 40, 2000, (xo, ys * (5000 + GLASS_PROUD / 2 - 20), 6200)), OSM_COM_GLAZE))   # clerestory
            p.append((box(600, GLASS_PROUD + 40, 2200, (xo, ys * (8000 + GLASS_PROUD / 2 - 20), 2100)), OSM_COM_GLAZE))   # aisle lancets
    return p

d_osm_residential_small = _with_facades(d_osm_residential_small,
    facade_windows(8000, 7000, (2000,), 900, 1200, 2600))
d_osm_residential_medium = _with_facades(d_osm_residential_medium,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_large = _with_facades(d_osm_residential_large,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1400, 1600, 2300, faces="s"))
d_osm_commercial_small = _with_facades(d_osm_commercial_small,
    facade_windows(12000, 8000, (1800, 4400), 900, 1200, 3600))
d_osm_industrial_small = _with_facades(d_osm_industrial_small,
    facade_windows(15000, 10000, (2600,), 1600, 1200, 5500, faces="s"),
    facade_windows(15000, 10000, (2600,), 1600, 1200, 0, faces="b", xs=(-2500, 2500)))
d_osm_industrial_medium = _with_facades(d_osm_industrial_medium,
    facade_windows(30000, 15000, (5600,), 1600, 1400, 3000, faces="b", xs=[x + 1500 for x in range(-15000, 13501, 3000)]))
d_osm_house_small = _with_facades(d_osm_house_small,
    facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_house_medium = _with_facades(d_osm_house_medium,
    facade_windows(12000, 9000, (1600, 4000), 1200, 1400, 3400),
    facade_windows(12000, 9000, (1600,), 1200, 1400, 0, faces="b", xs=(-3800, 3800)))
d_osm_house_large = _with_facades(d_osm_house_large,
    facade_windows(16000, 12000, (2200, 6000, 10000), 1100, 1600, 3000,
                   avoid=((-8400, -3100, -8600, -3400),)))
d_osm_apartments_small = _with_facades(d_osm_apartments_small,
    facade_windows(14000, 9000, (2000, 5000), 1200, 1400, 2400))
d_osm_apartments_medium = _with_facades(d_osm_apartments_medium,
    facade_windows(22000, 12000, [2200 + i * 3100 for i in range(4)], 1300, 1600, 2400,
                   xs=list(range(-9500, 9501, 2400))))
d_osm_apartments_large = _with_facades(d_osm_apartments_large,
    facade_windows(30000, 15000, [2000 + i * 2900 for i in range(9)], 1300, 1700, 2200,
                   xs=list(range(-13500, 13501, 2200))))
d_osm_church_small = _with_facades(d_osm_church_small,
    facade_windows(8000, 5000, (2000,), 600, 1400, 0, faces="b", xs=(-1800, 1800)))
d_osm_church_medium = _with_facades(d_osm_church_medium,
    facade_windows(12000, 7000, (3100,), 700, 2200, 0, faces="b", cx=2000, xs=(-3500, -500, 3500)))
d_osm_church_large = _with_facades(d_osm_church_large, _church_large_glazing)

# --- `osm-terraces` (docs/graphics-roadmap.md) ---
# An OSM building takes the kit model stretched to its footprint, width and
# depth apart from height (`buildingKit.ts`). On the Charles demo half the
# buildings come out at least 1.9 times wider than tall against the model,
# a quarter 3.3 times: a 0.9 m window drawn as a 3 m slot, the door a garage.
# Most long footprints are what the name says: a semi-detached pair, a
# terrace, a longer slab. With SCENERY_TERRACE=1 the build adds `-x2` and
# `-x3` models of the commonest kit buildings: two and three of the model
# side by side, windows and doors at their own spacing, and no glass on the
# party walls between them, where it would stand inside the next house.
TERRACE = os.environ.get("SCENERY_TERRACE") == "1"

def _shape(s):
    return s.val() if hasattr(s, "val") else s

def terrace(fn, w, n, roof=None, d=None, rows=1, form="gable"):
    """`n` of the `w`-wide model `fn` side by side along x, and `rows` such
    rows back to back along y (`d` deep), centred: a terrace, and a
    double-pile block where the footprint is deep too. A model whose gable
    runs front to back (`roof`: its colour, depth, eave and ridge height)
    would make a sawtooth of `n` gables: each row takes one roof instead, its
    ridge along the row and its eaves over the front and back. Glass on a
    wall shared with the next house or row is left out: it would stand inside
    that house. `form` (`regional-roofs`) gives the row's roof one of the
    single homes' forms (`_home_variant`); with any but the gable, each
    house gets its chimney on the ridge in place of the model's."""
    def build():
        kind, desc, p = fn()
        out = []
        for r in range(rows):
            dy = (r - (rows - 1) / 2) * (d or 0)
            if roof is not None:
                out.extend(_row_roof(roof, w, n, dy, form, rows, r))
            for k in range(n):
                dx = (k - (n - 1) / 2) * w
                for s, colour in p:
                    if roof is not None and colour == roof[0]:
                        continue
                    if form != "gable" and colour == CHIM:
                        continue
                    s = _shape(s)
                    if colour == OSM_COM_GLAZE:
                        c = s.BoundingBox().center
                        if (k > 0 and c.x < -w / 2 + 500) or (k < n - 1 and c.x > w / 2 - 500):
                            continue
                        if rows > 1 and ((r > 0 and c.y < -d / 2 + 500) or (r < rows - 1 and c.y > d / 2 - 500)):
                            continue
                    out.append((s.translate(cq.Vector(dx, dy, 0)), colour))
        first, second, rest = desc.split(" x ", 2)
        label = f"terrace of {n}" + (f", {rows} rows deep" if rows > 1 else "") + ("" if form == "gable" else f", {form} roof")
        return kind, f"{int(first) * n} x {int(second) * rows} x {rest.replace(')', f', {label})')}", out
    build.__name__ = f"{fn.__name__}_x{n}" + (f"_d{rows}" if rows > 1 else "") + ("" if form == "gable" else f"_{form}")
    return build

def _row_roof(roof, w, n, dy, form, rows, r):
    """One roof down a row of `n` houses `w` wide, its ridge along the row,
    centred at y = `dy`: the parts and their colours."""
    colour, rd, eave, ridge = roof
    rise, length = ridge - eave, w * n
    def profile(points):
        return (cq.Workplane("YZ").polyline(points).close().extrude(length)
                .val().translate((-length / 2, dy, 0)))
    out = []
    if form == "gable":
        return [(profile([(-rd / 2, eave), (0, ridge), (rd / 2, eave)]), colour)]
    if form == "hip":
        out.append((_hip(length + 300, rd + 300, eave, rise * 0.85, 0, dy), colour))
        top = eave + rise * 0.85
    elif form == "low":
        out.append((_hip(length + 1200, rd + 1200, eave, rise * 0.42, 0, dy), colour))
        top = None
    elif form == "gambrel":
        knee_y, knee_z = rd / 2 * 0.72, eave + rise * 0.72
        out.append((profile([(-rd / 2, eave), (-knee_y, knee_z), (0, eave + rise * 1.05), (knee_y, knee_z), (rd / 2, eave)]), colour))
        top = eave + rise * 1.05
    else:  # steep, a dormer a house on each slope that faces out of the block
        steep = rise * 1.55
        out.append((profile([(-rd / 2, eave), (0, eave + steep), (rd / 2, eave)]), colour))
        top = eave + steep
        roof_z = eave + steep * (900 / (rd / 2))
        for side in (-1, 1):
            if rows > 1 and ((side < 0 and r > 0) or (side > 0 and r < rows - 1)):
                continue
            yo = dy + side * (rd / 2 - 900)
            for k in range(n):
                dx = (k - (n - 1) / 2) * w + w / 4
                out.append((box(1300, 1100, 1300, (dx, yo, roof_z + 250)), OSM_HOUSE_WALL if colour == OSM_HOUSE_ROOF else OSM_RES_WALL))
                out.append((_hip(1500, 1300, roof_z + 900, 450, dx, yo), colour))
                out.append((box(800, 80, 650, (dx, yo + side * 560, roof_z + 350)), OSM_COM_GLAZE))
    if top is not None:
        for k in range(n):
            # On the ridge (or a hip's short ridge), one a house, 900 mm above it.
            dx = (k - (n - 1) / 2) * w - w / 4
            if form == "hip":   # a hip's ridge stops (length - depth) / 2 from the middle
                dx = max(-(length - rd) / 2, min((length - rd) / 2, dx))
            out.append((box(600, 600, top + 900 - eave, (dx, dy, (top + 900 + eave) / 2)), CHIM))
    return out

# The kit buildings a terrace stands in for, with the model's width (mm).
# The kit buildings a terrace stands in for, with the model's width and
# depth (mm) and, for a gabled one, its roof.
TERRACE_KITS = {
    "d-osm-residential-small": (lambda: d_osm_residential_small(), 8000, 7000, (OSM_RES_ROOF, 7000, 3200, 6000)),
    "d-osm-house-small": (lambda: d_osm_house_small(), 7000, 6000, (OSM_HOUSE_ROOF, 6000, 2800, 5000)),
    "d-osm-apartments-small": (lambda: d_osm_apartments_small(), 14000, 9000, None),
    "d-osm-apartments-medium": (lambda: d_osm_apartments_medium(), 22000, 12000, None),
}
# `-x2`, `-x3`: a row; `-x1-d2` .. `-x3-d2`: two rows back to back.
TERRACE_MODELS = {
    f"{kit}-x{n}" + ("-d2" if rows == 2 else ""): terrace(fn, w, n, roof, d, rows)
    for kit, (fn, w, d, roof) in TERRACE_KITS.items()
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
} if TERRACE else {}
# `regional-roofs`: the gabled rows under the single homes' other roof forms.
TERRACE_MODELS.update({
    f"{kit}-x{n}" + ("-d2" if rows == 2 else "") + f"-{form}": terrace(fn, w, n, roof, d, rows, form)
    for kit, (fn, w, d, roof) in TERRACE_KITS.items() if roof is not None
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
    for form in ("hip", "low", "steep", "gambrel")
} if TERRACE else {})


# --- roof-form variants of the two commonest homes (`regional-roofs`) ---
# The OSM kit had one shape per size: every small home in the world stood
# under the same 45-degree gable. These keep each model's footprint, walls,
# door and windows, and change the roof: a hip, a low-pitched hip with wide
# eaves (Mediterranean, the tropics, the American west), a steep gable with
# dormers (central Europe, Scandinavia) and a gambrel (the Low Countries,
# New England). `src/lib/scenery/regionalRoofs.ts` picks one by region.
def _hip(w, d, base_z, rise, cx=0, cy=0):
    """A hipped roof: the eaves rectangle lofted to a ridge along the long side."""
    ridge_w, ridge_d = (max(w - d, 200), 200) if w >= d else (200, max(d - w, 200))
    return (cq.Workplane("XY").rect(w, d).workplane(offset=rise).rect(ridge_w, ridge_d)
            .loft(ruled=True).val().translate((cx, cy, base_z)))


def _gambrel(w, d, wall_h, rise):
    """A barn roof: a steep lower slope to a knee, a shallow upper one to the ridge."""
    knee_x, knee_z = w / 2 * 0.72, wall_h + rise * 0.72
    prof = (cq.Workplane("XZ").polyline([(-w / 2, wall_h), (-knee_x, knee_z), (0, wall_h + rise * 1.05),
                                         (knee_x, knee_z), (w / 2, wall_h)]).close().extrude(d))
    return prof.val().translate((0, d / 2, 0))


def _home_variant(w, d, wall_h, ridge_h, wall, roof, form, door_w, win_x, chimney_x):
    rise = ridge_h - wall_h
    p = []
    if form == "low":
        wall_h += 400
        rise *= 0.42
    p.append((box(w, d, wall_h, (0, 0, wall_h / 2)), wall))
    if form == "hip":
        p.append((_hip(w + 300, d + 300, wall_h, rise * 0.85), roof))
    elif form == "low":
        p.append((_hip(w + 1200, d + 1200, wall_h, rise), roof))
    elif form == "steep":
        steep = rise * 1.55
        p.append((gable(w, d, wall_h, wall_h + steep, 0, 0, 0), roof))
        dx = w / 2 - 900
        roof_z = wall_h + steep * (900 / (w / 2))           # the slope's height above the dormer's face
        for yo in (-d / 4, d / 4):
            # A hipped dormer near the eaves, standing a metre out of the slope.
            p.append((box(1100, 1300, 1300, (dx, yo, roof_z + 250)), wall))
            p.append((_hip(1300, 1500, roof_z + 900, 450, dx, yo), roof))
            p.append((box(80, 800, 650, (dx + 560, yo, roof_z + 350)), OSM_COM_GLAZE))
    elif form == "gambrel":
        p.append((_gambrel(w, d, wall_h, rise), roof))
    elif form == "veranda":
        # The hip, and a veranda across the front: a lean-to roof on posts
        # over a deck, as in the American South and Australia.
        p.append((_hip(w + 300, d + 300, wall_h, rise * 0.85), roof))
        deep, eave = 2200, 2300
        p.append((cq.Workplane("YZ").polyline([(d / 2, wall_h - 100), (d / 2 + deep, eave), (d / 2 + deep, eave - 120), (d / 2, wall_h - 220)])
                  .close().extrude(w + 200).val().translate((-(w + 200) / 2, 0, 0)), roof))
        p.append((box(w, deep, 150, (0, d / 2 + deep / 2, 75)), OSM_RES_TRIM))
        for xo in (-(w / 2 - 150), -w / 6, w / 6, w / 2 - 150):
            p.append((box(150, 150, eave - 150, (xo, d / 2 + deep - 120, 150 + (eave - 150) / 2)), OSM_RES_TRIM))
    p.append((box(door_w, 200, 2000, (0, d / 2 + 50, 1000)), OSM_HOUSE_DOOR))
    for xo in (-win_x, win_x):
        p.append((box(900, 80, 1100, (xo, d / 2 + 80, min(2000, wall_h - 800))), OSM_COM_GLAZE))
    if form != "low":
        # On the ridge (it runs along y), standing 900 mm above it, and from
        # the wall top up through the roof so it never floats. Out at
        # `chimney_x`, as on the base gable, a steep slope sits so far below
        # the ridge that a ridge-high stack stood 3.5 m out of it.
        top = wall_h + rise * {"steep": 1.55, "hip": 0.85, "veranda": 0.85}.get(form, 1.0) + 900
        p.append((box(600, 600, top - wall_h, (0, 0 if form in ("hip", "veranda") else -d / 4, (top + wall_h) / 2)), CHIM))
    return p


def d_osm_house_small_hip():
    return "d-osm","7300 x 6300 x 5900mm (OSM house small, hip roof)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "hip", 900, 2200, -2600)

def d_osm_house_small_low():
    return "d-osm","8200 x 7200 x 4100mm (OSM house small, low roof)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "low", 900, 2200, -2600)

def d_osm_house_small_steep():
    return "d-osm","7000 x 6150 x 7100mm (OSM house small, steep roof)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "steep", 900, 2200, -2600)

def d_osm_house_small_gambrel():
    return "d-osm","7000 x 6150 x 5900mm (OSM house small, gambrel roof)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "gambrel", 900, 2200, -2600)

def d_osm_residential_small_hip():
    return "d-osm","8300 x 7300 x 6900mm (OSM residential small, hip roof)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "hip", 900, 2600, -3000)

def d_osm_residential_small_low():
    return "d-osm","9200 x 8200 x 4800mm (OSM residential small, low roof)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "low", 900, 2600, -3000)

def d_osm_residential_small_steep():
    return "d-osm","8000 x 7150 x 8400mm (OSM residential small, steep roof)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "steep", 900, 2600, -3000)

def d_osm_residential_small_gambrel():
    return "d-osm","8000 x 7150 x 6900mm (OSM residential small, gambrel roof)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "gambrel", 900, 2600, -3000)

# The facade build glazes their back and sides like the base model's.
d_osm_house_small_hip = _with_facades(d_osm_house_small_hip, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_residential_small_hip = _with_facades(d_osm_residential_small_hip, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))
d_osm_house_small_low = _with_facades(d_osm_house_small_low, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_residential_small_low = _with_facades(d_osm_residential_small_low, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))
d_osm_house_small_steep = _with_facades(d_osm_house_small_steep, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_residential_small_steep = _with_facades(d_osm_residential_small_steep, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))
d_osm_house_small_gambrel = _with_facades(d_osm_house_small_gambrel, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_residential_small_gambrel = _with_facades(d_osm_residential_small_gambrel, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))

def d_osm_house_small_veranda():
    return "d-osm","7300 x 8350 x 5600mm (OSM house small, veranda)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "veranda", 900, 2200, -2600)

d_osm_house_small_veranda = _with_facades(d_osm_house_small_veranda, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))

def d_osm_residential_small_veranda():
    return "d-osm","8300 x 9350 x 6500mm (OSM residential small, veranda)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "veranda", 900, 2600, -3000)

d_osm_residential_small_veranda = _with_facades(d_osm_residential_small_veranda, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))

HOME_ROOF_VARIANTS = {
    "d-osm-house-small-veranda": d_osm_house_small_veranda,
    "d-osm-residential-small-veranda": d_osm_residential_small_veranda,
    "d-osm-house-small-hip": d_osm_house_small_hip,
    "d-osm-house-small-low": d_osm_house_small_low,
    "d-osm-house-small-steep": d_osm_house_small_steep,
    "d-osm-house-small-gambrel": d_osm_house_small_gambrel,
    "d-osm-residential-small-hip": d_osm_residential_small_hip,
    "d-osm-residential-small-low": d_osm_residential_small_low,
    "d-osm-residential-small-steep": d_osm_residential_small_steep,
    "d-osm-residential-small-gambrel": d_osm_residential_small_gambrel,
}


# --- regional roofs for the three-storey block (`regional-roofs`) ---
# `d-osm-residential-medium` is the commonest block, and like the small homes
# it stood under one roof everywhere: a hip. The region picks from these too
# (src/lib/scenery/regionalRoofs.ts maps the homes' forms onto them: low →
# flat, steep and gambrel → mansard).

def _block_profile(points, length, cy=0):
    return (cq.Workplane("YZ").polyline(points).close().extrude(length)
            .val().translate((-length / 2, cy, 0)))

def _residential_medium(form):
    w, d, wall = 14000, 10000, 10000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    for z in (2200, 5400, 8600):
        for xo in (-5000, -1700, 1700, 5000):
            p.append((box(900, 80, 1400, (xo, 5020, z)), OSM_COM_GLAZE))
    p.append((box(1800, 300, 2600, (0, 5100, 1300)), OSM_RES_TRIM))
    p.append((box(1400, 200, 2300, (0, 5150, 1150)), OSM_HOUSE_DOOR))
    if form == "gable":
        # The ridge along the block, 4 m up, with 300 mm eaves at the ends.
        p.append((_block_profile([(-d / 2 - 300, wall - 240), (0, wall + 4000), (d / 2 + 300, wall - 240)], w + 600), OSM_RES_ROOF))
        for xo in (-4500, 4500):
            p.append((box(800, 800, 4900, (xo, 0, wall + 2450)), CHIM))
    elif form == "flat":
        # A roof terrace behind a parapet, a stair head, and balconies on
        # the upper floors: the Mediterranean and desert block.
        for sy in (-1, 1):   # the parapet, a ring 300 mm thick and 700 high
            p.append((box(w + 400, 300, 700, (0, sy * (d / 2 + 50), wall + 350)), OSM_RES_TRIM))
        for sx in (-1, 1):
            p.append((box(300, d - 200, 700, (sx * (w / 2 + 50), 0, wall + 350)), OSM_RES_TRIM))
        p.append((box(w - 400, d - 400, 120, (0, 0, wall + 60)), OSM_RES_ROOF))
        p.append((box(2600, 2400, 2400, (3600, -1800, wall + 1200)), OSM_RES_WALL))
        p.append((box(2800, 2600, 200, (3600, -1800, wall + 2500)), OSM_RES_TRIM))
        for z in (5400, 8600):
            for xo in (-3350, 3350):
                p.append((box(2600, 1200, 180, (xo, 5600, z - 900)), OSM_RES_TRIM))   # slab
                p.append((box(2600, 60, 950, (xo, 6170, z - 330)), OSM_RES_TRIM))     # parapet rail
            for xo in (-3350, 3350):
                p.append((box(900, 120, 2200, (xo, 5040, z - 250)), OSM_COM_GLAZE))   # balcony door
    else:  # mansard: a steep lower slope, a shallow top, lucarnes front and back
        p.append((cq.Workplane("XY").rect(w + 200, d + 200).workplane(offset=2800).rect(w - 2000, d - 2000)
                  .loft(ruled=True).val().translate((0, 0, wall)), OSM_RES_ROOF))
        p.append((_hip(w - 2000, d - 2000, wall + 2800, 700), OSM_RES_ROOF))
        for side in (-1, 1):
            for xo in (-5000, -1700, 1700, 5000):
                p.append((box(1300, 1300, 1900, (xo, side * (d / 2 - 550), wall + 1150)), OSM_RES_TRIM))
                p.append((_hip(1500, 1500, wall + 2100, 500, xo, side * (d / 2 - 550)), OSM_RES_ROOF))
                p.append((box(800, 80, 1100, (xo, side * (d / 2 + 120), wall + 1050)), OSM_COM_GLAZE))
        for xo in (-5200, 5200):
            p.append((box(800, 800, 4300, (xo, 0, wall + 2150)), CHIM))
    return p

def d_osm_residential_medium_gable():
    return "d-osm","14600 x 10600 x 14900mm (OSM residential medium, gable roof)",_residential_medium("gable")

def d_osm_residential_medium_flat():
    return "d-osm","14400 x 11400 x 12600mm (OSM residential medium, flat roof)",_residential_medium("flat")

def d_osm_residential_medium_mansard():
    return "d-osm","14200 x 10450 x 14300mm (OSM residential medium, mansard roof)",_residential_medium("mansard")

d_osm_residential_medium_gable = _with_facades(d_osm_residential_medium_gable,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_flat = _with_facades(d_osm_residential_medium_flat,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard = _with_facades(d_osm_residential_medium_mansard,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
