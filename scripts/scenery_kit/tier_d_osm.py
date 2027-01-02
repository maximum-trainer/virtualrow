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
    OSM_PLANT,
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

# --- chimneys ---
# A stack the size of a real one (2027-01-01): 450 x 550 mm, 550 x 700 for a
# big masonry stack, its long side along the ridge (`along`), standing
# `above` (about a metre) out of the roof where it leaves it at `roof_z`, and
# from `base` (the wall top, or inside the roof) up, so it never floats. A
# 70 mm cap 60 mm proud all round makes it read as a chimney, not a box.
# They were 600-900 mm square and stood up to 3 m out of a slope; stretched
# across with the house, a block on the roof from the water.
CHIM_STACK = (450, 550)
CHIM_STACK_LARGE = (550, 700)
# A party-wall stack: a row of flues along the wall between two houses.
CHIM_PARTY = (500, 1400)
CHIM_CAP_H, CHIM_CAP_LIP = 70, 60

def _chimney(x, y, base, roof_z, size=CHIM_STACK, along="y", above=1000):
    across, length = size
    sx, sy = (across, length) if along == "y" else (length, across)
    top = roof_z + above
    h = top - CHIM_CAP_H - base
    return [(box(sx, sy, h, (x, y, base + h / 2)), CHIM),
            (box(sx + 2 * CHIM_CAP_LIP, sy + 2 * CHIM_CAP_LIP, CHIM_CAP_H, (x, y, top - CHIM_CAP_H / 2)), CHIM)]

def _slope_z(half, eave, ridge, off):
    """A gable's height `off` from its ridge, `half` from ridge to eave."""
    return eave + (ridge - eave) * (1 - abs(off) / half)

# --- residential: brick block with a hip or gable roof ---
def d_osm_residential_small():  # 8 x 7 x 6
    p=[]
    p.append((box(8000,7000,3200,(0,0,1600)), OSM_RES_WALL))
    p.append((gable(8000,7000,3200,6000,0,0,0), OSM_RES_ROOF))
    p += _gable_skin(8000, 7000, 3200, 2800, OSM_RES_WALL) + _gable_attic(7000, 3200, 2800)
    p.append((box(900,200,2000,(0,3550,1000)), OSM_HOUSE_DOOR))        # front door
    for xo in (-2600, 2600):
        p.append((box(900,80,1200,(xo,3580,2000)), OSM_COM_GLAZE))     # window
    p += _chimney(0, -1750, 3200, 6000, above=900)                    # on the ridge, as on the rows and variants
    return "d-osm","8000 x 7000 x 6000mm (OSM residential small)",p

def d_osm_residential_medium():  # 14 x 10 x 13
    p=[]
    p.append((box(14000,10000,10000,(0,0,5000)), OSM_RES_WALL))
    p.append((_hip(14800,10800,9850,3300), OSM_RES_ROOF))               # hipped roof, 400 mm eaves
    for z in (2200, 5400, 8600):
        # Five bays on the upper floors (the entrance holds the middle below).
        for xo in (-5000, -1700, 1700, 5000) + ((0,) if z > 2200 else ()):
            p.append((box(900,80,1400,(xo,5020,z)), OSM_COM_GLAZE))    # window strip
    p.append((box(1800,300,2600,(0,5100,1300)), OSM_RES_TRIM))         # entrance surround
    p.append((box(1400,200,2300,(0,5190,1150)), OSM_HOUSE_DOOR))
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
    p.append((box(1800,200,2300,(0,7240,1150)), OSM_HOUSE_DOOR))
    return "d-osm","18000 x 14000 x 25000mm (OSM residential large)",p

# --- commercial: block + glazing bands + parapet, no visible pitched roof ---
def d_osm_commercial_small():  # 12 x 8 x 6
    p=[]
    p.append((box(12000,8000,5500,(0,0,2750)), OSM_COM_WALL))
    p.append((box(12200,8200,600,(0,0,5800)), OSM_COM_FASCIA))         # parapet
    p.append((box(11000,80,2600,(0,4040,1300)), OSM_COM_GLAZE))        # shopfront
    p.append((box(11200,150,400,(0,4100,2800)), OSM_COM_FASCIA))       # fascia band
    p.append((box(10600,140,220,(0,4120,3000)), PUB_SIGN))             # signage strip
    for xo in (-4800, -2400, 0, 2400, 4800):
        p.append((box(900,80,1200,(xo,4080,4400)), OSM_COM_GLAZE))     # upstairs windows, one every 2.4 m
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
    p += _gable_skin(15000, 10000, 3500, 1500, OSM_IND_WALL)                   # the gable ends clad like the walls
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
    p += _gable_skin(30000, 15000, 8000, 4000, OSM_IND_WALL)                   # the gable ends clad like the walls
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
    p += _gable_skin(50000, 25000, 18000, 6000, OSM_IND_WALL)                   # the gable ends clad like the walls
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
    p += _gable_skin(7000, 6000, 2800, 2200, OSM_HOUSE_WALL) + _gable_attic(6000, 2800, 2200, 700, 800)
    p.append((box(900,200,2000,(0,3050,1000)), OSM_HOUSE_DOOR))
    for xo in (-2200, 2200):
        p.append((box(900,80,1100,(xo,3080,2000)), OSM_COM_GLAZE))
    p += _chimney(0, -1500, 2800, 5000, above=900)                    # on the ridge, as on the rows and variants
    return "d-osm","7000 x 6000 x 5000mm (OSM house small)",p

def d_osm_house_medium():  # 12 x 9 x 10
    p=[]
    p.append((box(12000,9000,5500,(0,0,2750)), OSM_HOUSE_WALL))
    p.append((gable(12000,9000,5500,10000,0,0,0), OSM_HOUSE_ROOF))
    p += _gable_skin(12000, 9000, 5500, 4500, OSM_HOUSE_WALL) + _gable_attic(9000, 5500, 4500, 1000, 1200)
    p.append((box(2400,2400,2200,(0,-1200,6800)), OSM_HOUSE_WALL))     # dormer
    p.append((gable(2400,2400,6800,8600,0,-1200,0), OSM_HOUSE_ROOF))
    p.append((box(1000,200,2200,(0,4550,1100)), OSM_HOUSE_DOOR))
    for xo in (-4200, -2000, 2000, 4200):                              # four bays beside the door (it had two)
        p.append((box(1200,80,1400,(xo,4580,3000)), OSM_COM_GLAZE))
    p += _chimney(0, 2250, 5500, 10000, CHIM_STACK_LARGE, above=900)   # on the ridge, clear of the dormer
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
    # Out of the pyramid's side slope, 17.5 m up there (it stood 0.1 m out of it, its foot in the air).
    p += _chimney(5500, 2000, 15000, 15000 + 8000 * (1 - 5500 / 8000), CHIM_STACK_LARGE)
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
def _nave_roof(w, d, wall, ridge, cx, colour, wall_colour, west=True):
    """A nave's roof with its ridge down the nave (`gable` runs it across,
    and a church read squat), its east gable (and its west one, where no
    tower stands against it) clad in the wall's stone with a lancet."""
    p = [(_block_profile([(-d / 2, wall), (0, ridge), (d / 2, wall)], w).translate((cx, 0, 0)), colour)]
    hy = d / 2 - 250
    skin = cq.Workplane("YZ").polyline([(-hy, wall), (0, wall + hy * (ridge - wall) / (d / 2)), (hy, wall)]).close().extrude(15).val()
    lh = (ridge - wall) * 0.45
    for sx in ((-1, 1) if west else (1,)):
        xe = cx + sx * w / 2
        p.append((skin.translate((xe if sx > 0 else xe - 15, 0, 0)), wall_colour))
        p.append((box(40, d * 0.12, lh, (xe + sx * 40, 0, wall + lh / 2 + 300)), OSM_COM_GLAZE))
    return p


def d_osm_church_small():  # 8 x 5 x 7 (chapel)
    p=[]
    p.append((box(8000,5000,3500,(0,0,1750)), OSM_CH_WALL))
    p += _nave_roof(8000, 5000, 3500, 6000, 0, OSM_CH_ROOF, OSM_CH_WALL)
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
    p += _nave_roof(12000, 7000, 5000, 9000, 2000, OSM_CH_ROOF, OSM_CH_WALL, west=False)
    p.append((box(4500,4500,14000,(-5500,0,7000)), OSM_CH_WALL))       # tower
    p.append((box(4700,4700,1000,(-5500,0,14500)), LOUVRE))            # belfry louvres
    p.append((pyramid(4700,4700,15000,6000,-5500,0), OSM_CH_SPIRE))    # spire
    p.append((box(120,900,300,(-5500,0,21500)), OSM_CH_CROSS))
    # arched entrance
    p.append((box(1800,300,2600,(2000,3650,1300)), OSM_RES_TRIM))
    p.append((box(1400,200,2300,(2000,3740,1150)), OSM_HOUSE_DOOR))
    for xo in (-1500, 1500, 5500):
        p.append((box(700,80,2200,(xo,3580,3100)), OSM_COM_GLAZE))     # lancets along nave
    return "d-osm","12000 x 7000 x 15000mm (OSM church medium)",p

def d_osm_church_large():  # 20 x 10 x 32 (nave + aisles + west tower + spire)
    p=[]
    p.append((box(20000,10000,8000,(3000,0,4000)), OSM_CH_WALL))       # nave
    p += _nave_roof(20000, 10000, 8000, 14000, 3000, OSM_CH_ROOF, OSM_CH_WALL, west=False)
    # aisles under lean-to roofs against the nave
    for sy in (-1, 1):
        p.append((box(20000,3000,4500,(3000,sy*6500,2250)), OSM_CH_WALL))
        p.append((_block_profile([(sy * 5000, 4500), (sy * 5000, 7200), (sy * 8000, 4500)][::sy], 20000).translate((3000, 0, 0)), OSM_CH_ROOF))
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
    p.append((box(1800,200,3000,(-7500,3790,1500)), OSM_HOUSE_DOOR))
    return "d-osm","20000 x 10000 x 32000mm (OSM church large)",p

# --- `kit-facades` (docs/graphics-roadmap.md) ---
# The recipes above glaze the street front only, so from the river (the
# side, the back) a house reads as a blank box. With SCENERY_FACADES=1 the
# build adds windows to the walls a rower sees as well; the default build
# is unchanged. The facade set ships beside the kit, in
# `public/assets/buildings/facades/`, and loads only while the flag is on.
FACADES = os.environ.get("SCENERY_FACADES") == "1"

# Real facades carry a window about every 2.5-3.5 m a storey; backs and sides
# spaced 3.3-5.5 m apart read as blank walls with a few holes, worse once the
# game stretches a model to its footprint (2027-01-01).
WINDOW_PITCH_MAX = 2600

def _spread(length, step, margin=1200):
    """Window centres along a wall: as many as fit `step` apart (at most
    WINDOW_PITCH_MAX), centred."""
    step = min(step, WINDOW_PITCH_MAX)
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
    facade_windows(12000, 9000, (1600, 4000), 1200, 1400, 3400))   # a second back row overlapped this one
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

def terrace(fn, w, n, roof=None, d=None, rows=1, form="gable", porch=False, shutters=False, dormers=False):
    """`n` of the `w`-wide model `fn` side by side along x, and `rows` such
    rows back to back along y (`d` deep), centred: a terrace, and a
    double-pile block where the footprint is deep too. A model whose gable
    runs front to back (`roof`: its colour, depth, eave and ridge height)
    would make a sawtooth of `n` gables: each row takes one roof instead, its
    ridge along the row and its eaves over the front and back. Glass on a
    wall shared with the next house or row is left out: it would stand inside
    that house. `form` (`regional-roofs`) gives the row's roof one of the
    single homes' forms (`_home_variant`); under the row's roof each house
    gets its chimney on the ridge in place of the model's (the model's
    stands out of its own gable, a slope the row's roof turns away). `porch`
    (`house-porches`) sets a portico before each door of the front row;
    `shutters` (`house-shutters`) a pair of boards beside each of its front
    windows. Two rows back to back turn the back one round: each faces its
    own street with its doors, porches, shutters and dormers, as a double
    row does, not the back of the house to the world."""
    def build():
        kind, desc, p = fn()
        out = []
        for r in range(rows):
            dy = (r - (rows - 1) / 2) * (d or 0)
            # The back row of two faces -y: its houses turned round about their own centre.
            turned = rows == 2 and r == 0
            def place(s):
                s = _shape(s)
                return s.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 0, 1), 180) if turned else s
            fronts = r == rows - 1 or turned
            if roof is not None:
                out.extend(_row_roof(roof, w, n, dy, form, rows, r))
            for k in range(n):
                dx = (k - (n - 1) / 2) * w
                for s, colour in p:
                    if roof is not None and colour == roof[0]:
                        continue
                    if roof is not None and colour == CHIM:
                        continue
                    s = place(s)
                    # The single home's attic windows sit in gables the row's roof turns away.
                    if roof is not None and colour in (OSM_COM_GLAZE, OSM_RES_TRIM, OSM_RES_WALL, OSM_HOUSE_WALL) and s.BoundingBox().center.z > roof[2]:
                        continue
                    if colour == OSM_COM_GLAZE:
                        c = s.BoundingBox().center
                        if (k > 0 and c.x < -w / 2 + 500) or (k < n - 1 and c.x > w / 2 - 500):
                            continue
                        if rows > 1 and ((r > 0 and c.y < -d / 2 + 500) or (r < rows - 1 and c.y > d / 2 - 500)):
                            continue
                    out.append((s.translate(cq.Vector(dx, dy, 0)), colour))
                if porch and fronts:
                    for s, colour in _porch(d, roof[0]):
                        out.append((place(s).translate(cq.Vector(dx, dy, 0)), colour))
                if shutters and fronts:
                    for s, colour in _shutters(d, 2600):
                        out.append((place(s).translate(cq.Vector(dx, dy, 0)), colour))
                if dormers and fronts and roof is not None:
                    for s, colour in (_row_shed_dormer(roof) if dormers == "shed" else _row_dormer(roof)):
                        out.append((place(s).translate(cq.Vector(dx, dy, 0)), colour))
        first, second, rest = desc.split(" x ", 2)
        label = f"terrace of {n}" + (f", {rows} rows deep" if rows > 1 else "") + ("" if form == "gable" else f", {form} roof") + (", porches" if porch else "") + (", shutters" if shutters else "") + (", shed dormers" if dormers == "shed" else ", dormers" if dormers else "")
        return kind, f"{int(first) * n} x {int(second) * rows} x {rest.replace(')', f', {label})')}", out
    build.__name__ = f"{fn.__name__}_x{n}" + (f"_d{rows}" if rows > 1 else "") + ("" if form == "gable" else f"_{form}") + ("_porch" if porch else "") + ("_shutters" if shutters else "") + ("_sheds" if dormers == "shed" else "_dormers" if dormers else "")
    return build

def _row_dormer(roof):
    """`row-dormers` — a gabled dormer on a row house's front slope, its
    window to the street, its cheeks in the trim, its back sunk in the roof."""
    colour, rd, eave, ridge = roof
    t = 0.4
    yf = rd / 2 * (1 - t)
    zs = eave + (ridge - eave) * t
    top = zs + 1000
    return [
        (box(1600, 1600, top - zs + 150, (0, yf - 800, (zs - 150 + top) / 2)), OSM_RES_TRIM),
        (gable(1900, 1800, top, top + 600, 0, yf - 800, 0), colour),
        (box(800, 80, 700, (0, yf + 40, zs + 480)), OSM_COM_GLAZE),
    ]

def _row_shed_dormer(roof):
    """`more-dormers` — a shed dormer on a row house's front slope: wide, two
    windows to the street under a roof of shallower pitch than the house's,
    its cheeks in the trim, its back running up into the slope."""
    colour, rd, eave, ridge = roof
    t = 0.35
    yf = rd / 2 * (1 - t)
    zs = eave + (ridge - eave) * t
    top = zs + 1150
    out = [
        (box(3200, 1800, top - zs + 150, (0, yf - 900, (zs - 150 + top) / 2)), OSM_RES_TRIM),
        (box(3400, 2300, 160, (0, yf - 950, top + 80)), colour),
    ]
    for xo in (-750, 750):
        out.append((box(800, 80, 750, (xo, yf + 40, zs + 520)), OSM_COM_GLAZE))
    return out

def _row_roof(roof, w, n, dy, form, rows, r):
    """One roof down a row of `n` houses `w` wide, its ridge along the row,
    centred at y = `dy`: the parts and their colours."""
    colour, rd, eave, ridge = roof
    rise, length = ridge - eave, w * n
    def profile(points):
        return (cq.Workplane("YZ").polyline(points).close().extrude(length)
                .val().translate((-length / 2, dy, 0)))
    out = []
    def attic(gable_rise, gambrel=False):
        # Wall cladding and an attic window in the row's two gable ends (they face +-x).
        z = eave + gable_rise * 0.3 + 450
        wall = OSM_HOUSE_WALL if colour == OSM_HOUSE_ROOF else OSM_RES_WALL
        f = 1 - 500 / rd
        if gambrel:
            pts = [(-rd / 2, 0), (-rd / 2 * 0.72, rise * 0.72), (0, rise * 1.05), (rd / 2 * 0.72, rise * 0.72), (rd / 2, 0)]
        else:
            pts = [(-rd / 2, 0), (0, gable_rise), (rd / 2, 0)]
        skin = cq.Workplane("YZ").polyline([(dy + y * f, eave + zz * f) for y, zz in pts]).close().extrude(15).val()
        return [(skin.translate((length / 2, 0, 0)), wall), (skin.translate((-length / 2 - 15, 0, 0)), wall)] + [part for sx in (-1, 1) for part in (
            (box(40, 1000, 1100, (sx * (length / 2 + 20), dy, z)), OSM_RES_TRIM),
            (box(40, 800, 900, (sx * (length / 2 + 50), dy, z)), OSM_COM_GLAZE))]
    if form == "gable":
        out.append((profile([(-rd / 2, eave), (0, ridge), (rd / 2, eave)]), colour))
        out += attic(rise)
        top = ridge
    elif form == "hip":
        out.append((_hip(length + 300, rd + 300, eave, rise * 0.85, 0, dy), colour))
        top = eave + rise * 0.85
    elif form == "low":
        out.append((_hip(length + 1200, rd + 1200, eave, rise * 0.42, 0, dy), colour))
        top = None
    elif form == "gambrel":
        knee_y, knee_z = rd / 2 * 0.72, eave + rise * 0.72
        out.append((profile([(-rd / 2, eave), (-knee_y, knee_z), (0, eave + rise * 1.05), (knee_y, knee_z), (rd / 2, eave)]), colour))
        out += attic(rise, gambrel=True)
        top = eave + rise * 1.05
    else:  # steep, a dormer a house on each slope that faces out of the block
        steep = rise * 1.55
        out.append((profile([(-rd / 2, eave), (0, eave + steep), (rd / 2, eave)]), colour))
        out += attic(steep)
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
            out += _chimney(dx, dy, eave, top, along="x", above=900)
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
# `house-porches`: the gabled homes' rows, a portico before each front door.
TERRACE_MODELS.update({
    f"{kit}-x{n}" + ("-d2" if rows == 2 else "") + ("" if form == "gable" else f"-{form}") + "-porch": terrace(fn, w, n, roof, d, rows, form, porch=True)
    for kit, (fn, w, d, roof) in TERRACE_KITS.items() if roof is not None
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
    for form in ("gable", "hip", "steep", "gambrel")
} if TERRACE else {})
# `row-dormers`: the gabled rows of the small home, a dormer on each house's front slope.
TERRACE_MODELS.update({
    f"d-osm-residential-small-x{n}" + ("-d2" if rows == 2 else "") + "-dormers":
        terrace(*(lambda fn, w, d, roof: (fn, w, n, roof, d, rows, "gable"))(*TERRACE_KITS["d-osm-residential-small"]), dormers=True)
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
} if TERRACE else {})
# `more-dormers`: the same rows with a shed dormer on each house.
TERRACE_MODELS.update({
    f"d-osm-residential-small-x{n}" + ("-d2" if rows == 2 else "") + "-sheds":
        terrace(*(lambda fn, w, d, roof: (fn, w, n, roof, d, rows, "gable"))(*TERRACE_KITS["d-osm-residential-small"]), dormers="shed")
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
} if TERRACE else {})
# `house-shutters`: the New England home's rows, shutters beside each front window.
TERRACE_MODELS.update({
    f"d-osm-residential-small-x{n}" + ("-d2" if rows == 2 else "") + ("" if form == "gable" else f"-{form}") + "-shutters":
        terrace(*(lambda fn, w, d, roof: (fn, w, n, roof, d, rows, form))(*TERRACE_KITS["d-osm-residential-small"]), shutters=True)
    for rows in (1, 2) for n in (1, 2, 3) if n * rows > 1
    for form in ("gable", "hip", "steep", "gambrel")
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


def _gable_skin(w, d, wall_h, rise, colour, form="gable"):
    """The wall's cladding over each gable triangle (they face +-y), inset
    from the slopes so the roof's verge still frames it: the triangle was the
    roof's own end face, so a house wore roof tiles down to its front eaves."""
    if form == "gambrel":
        pts = [(-w / 2, 0), (-w / 2 * 0.72, rise * 0.72), (0, rise * 1.05), (w / 2 * 0.72, rise * 0.72), (w / 2, 0)]
    else:
        pts = [(-w / 2, 0), (0, rise), (w / 2, 0)]
    f = 1 - 500 / w
    pts = [(x * f, wall_h + z * f) for x, z in pts]
    t = 15
    prof = cq.Workplane("XZ").polyline(pts).close().extrude(t).val()
    return [(prof.translate((0, d / 2 + t, 0)), colour), (prof.translate((0, -d / 2, 0)), colour)]


def _gable_attic(d, wall_h, rise, ww=800, wh=900):
    """An attic window in each gable end (they face +-y): a trimmed pane low
    in the triangle, where it is still wide. The ends stood blank."""
    z = wall_h + rise * 0.3 + wh / 2
    p = []
    for sy in (-1, 1):
        p.append((box(ww + 200, 40, wh + 200, (0, sy * (d / 2 + 20), z)), OSM_RES_TRIM))
        p.append((box(ww, 40, wh, (0, sy * (d / 2 + 50), z)), OSM_COM_GLAZE))
    return p


def _flat_roof(w, d, wall_h, wall, stair=False):
    """`flat-homes` — an azotea: a roof deck behind a parapet ring 0.5 m high
    and 250 mm thick, in the wall's colour (it is the wall, carried up, and
    takes the region's), under a thin stone coping; optionally a stair head
    in a back corner. The deck is the flat blocks' roof (`OSM_APT_JOINT`)."""
    t, ph, co, lip = 250, 500, 60, 40
    top = wall_h + ph
    p = [(box(w - 2 * t, d - 2 * t, 60, (0, 0, wall_h + 30)), OSM_APT_JOINT)]   # the deck
    for sy in (-1, 1):
        p.append((box(w, t, ph, (0, sy * (d / 2 - t / 2), wall_h + ph / 2)), wall))
        p.append((box(w + 2 * lip, t + 2 * lip, co, (0, sy * (d / 2 - t / 2), top + co / 2)), OSM_RES_TRIM))
    for sx in (-1, 1):
        p.append((box(t, d - 2 * t, ph, (sx * (w / 2 - t / 2), 0, wall_h + ph / 2)), wall))
        p.append((box(t + 2 * lip, d - 2 * t - 2 * lip, co, (sx * (w / 2 - t / 2), 0, top + co / 2)), OSM_RES_TRIM))
    if stair:
        # The stair head: a 2.2 m box on the deck, its door to the front, a coping on top.
        sw, sd, sh = 2200, 2000, 2200
        cx, cy = -(w / 2 - t - sw / 2 - 300), -(d / 2 - t - sd / 2 - 300)
        p.append((box(sw, sd, sh, (cx, cy, wall_h + sh / 2)), wall))
        p.append((box(sw + 2 * lip, sd + 2 * lip, co * 2, (cx, cy, wall_h + sh + co)), OSM_RES_TRIM))
        p.append((box(800, 80, 1800, (cx, cy + sd / 2 + 20, wall_h + 60 + 900)), OSM_HOUSE_DOOR))
    return p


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
        p += _gable_skin(w, d, wall_h, steep, wall) + _gable_attic(d, wall_h, steep)
        dx = w / 2 - 900
        roof_z = wall_h + steep * (900 / (w / 2))           # the slope's height above the dormer's face
        for yo in (-d / 4, d / 4):
            # A hipped dormer near the eaves, standing a metre out of the slope.
            p.append((box(1100, 1300, 1300, (dx, yo, roof_z + 250)), wall))
            p.append((_hip(1300, 1500, roof_z + 900, 450, dx, yo), roof))
            p.append((box(80, 800, 650, (dx + 560, yo, roof_z + 350)), OSM_COM_GLAZE))
    elif form == "gambrel":
        p.append((_gambrel(w, d, wall_h, rise), roof))
        p += _gable_skin(w, d, wall_h, rise, wall, "gambrel") + _gable_attic(d, wall_h, rise)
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
    elif form in ("flat", "flat-stair"):
        p += _flat_roof(w, d, wall_h, wall, stair=form == "flat-stair")
    p.append((box(door_w, 200, 2000, (0, d / 2 + 50, 1000)), OSM_HOUSE_DOOR))
    for xo in (-win_x, win_x):
        p.append((box(900, 80, 1100, (xo, d / 2 + 80, min(2000, wall_h - 800))), OSM_COM_GLAZE))
    if form not in ("low", "flat", "flat-stair"):
        # On the ridge (it runs along y), standing 900 mm above it, and from
        # the wall top up through the roof so it never floats. Out at
        # `chimney_x`, as on the base gable, a steep slope sits so far below
        # the ridge that a ridge-high stack stood 3.5 m out of it.
        ridge = wall_h + rise * {"steep": 1.55, "hip": 0.85, "veranda": 0.85}.get(form, 1.0)
        hip = form in ("hip", "veranda")   # a hip's ridge runs along x, the long side
        p += _chimney(0, 0 if hip else -d / 4, wall_h, ridge, along="x" if hip else "y", above=900)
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

# `flat-homes` — the small homes under a flat roof behind a parapet: the
# azotea house of arid towns, North Africa, the River Plate and India.
def d_osm_house_small_flat():
    return "d-osm","7080 x 6080 x 3360mm (OSM house small, flat roof)",_home_variant(7000, 6000, 2800, 5000, OSM_HOUSE_WALL, OSM_HOUSE_ROOF, "flat", 900, 2200, -2600)

def d_osm_residential_small_flat():
    return "d-osm","8080 x 7080 x 5520mm (OSM residential small, flat roof, stair head)",_home_variant(8000, 7000, 3200, 6000, OSM_RES_WALL, OSM_RES_ROOF, "flat-stair", 900, 2600, -3000)

d_osm_house_small_flat = _with_facades(d_osm_house_small_flat, facade_windows(7000, 6000, (2000,), 900, 1100, 2200))
d_osm_residential_small_flat = _with_facades(d_osm_residential_small_flat, facade_windows(8000, 7000, (2000,), 900, 1200, 2600))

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
    "d-osm-house-small-flat": d_osm_house_small_flat,
    "d-osm-residential-small-flat": d_osm_residential_small_flat,
}


# --- regional roofs for the three-storey block (`regional-roofs`) ---
# `d-osm-residential-medium` is the commonest block, and like the small homes
# it stood under one roof everywhere: a hip. The region picks from these too
# (src/lib/scenery/regionalRoofs.ts maps the homes' forms onto them: low →
# flat, steep and gambrel → mansard).

def _block_profile(points, length, cy=0):
    return (cq.Workplane("YZ").polyline(points).close().extrude(length)
            .val().translate((-length / 2, cy, 0)))

def _residential_medium(form, cross=False, wall=10000, zs=(2200, 5400, 8600)):
    w, d = 14000, 10000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    for z in zs:
        # Five bays on the upper floors, as on the base block; a cross gable's
        # front keeps its middle.
        for xo in (-5000, -1700, 1700, 5000) + ((0,) if z > 2200 and not cross else ()):
            p.append((box(900, 80, 1400, (xo, 5020, z)), OSM_COM_GLAZE))
    p.append((box(1800, 300, 2600, (0, 5100, 1300)), OSM_RES_TRIM))
    p.append((box(1400, 200, 2300, (0, 5190, 1150)), OSM_HOUSE_DOOR))
    if form == "gable":
        # The ridge along the block, 4 m up, with 300 mm eaves at the ends.
        p.append((_block_profile([(-d / 2 - 300, wall - 240), (0, wall + 4000), (d / 2 + 300, wall - 240)], w + 600), OSM_RES_ROOF))
        # Each end gable clad like the walls under the roof's verge (it was the
        # roof's own end face), with a trimmed attic window low in it.
        hy, slope = d / 2 - 250, 4240 / (d / 2 + 300)
        skin = cq.Workplane("YZ").polyline([(-hy, wall), (0, wall + hy * slope), (hy, wall)]).close().extrude(15).val()
        for sx in (-1, 1):
            xe = sx * (w / 2 + 300)
            p.append((skin.translate((xe if sx > 0 else xe - 15, 0, 0)), OSM_RES_WALL))
            p.append((box(40, 1100, 1300, (xe + sx * 20, 0, wall + 1750)), OSM_RES_TRIM))
            p.append((box(40, 900, 1100, (xe + sx * 50, 0, wall + 1750)), OSM_COM_GLAZE))
        for xo in (-4500, 4500):
            p += _chimney(xo, 0, wall, wall + 4000, CHIM_STACK_LARGE, "x", above=900)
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
                if cross and side == 1 and abs(xo) < 3000:
                    continue   # the cross-gable stands there
                p.append((box(1300, 1300, 1900, (xo, side * (d / 2 - 550), wall + 1150)), OSM_RES_TRIM))
                p.append((_hip(1500, 1500, wall + 2100, 500, xo, side * (d / 2 - 550)), OSM_RES_ROOF))
                p.append((box(800, 80, 1100, (xo, side * (d / 2 + 120), wall + 1050)), OSM_COM_GLAZE))
        for xo in (-5200, 5200):
            # On the top's hipped end, 3.2 m past its 4 m ridge (it stood 1.4 m out of it).
            p += _chimney(xo, 0, wall, wall + 2800 + 700 * (1 - (abs(xo) - 2000) / 4000), CHIM_STACK_LARGE, "x")
    return p

def _pane(pts):
    """A flat window pane through the four points, wound as given (outward
    by the right hand)."""
    return cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in pts], close=True))

def _oriels(w, d, wall, zs=(2200, 5400, 8600)):
    """`oriel-fronts` — two bay windows up the street front of the three-storey
    block, over its outer window bays (x = +-5000): a three-sided bow 2.4 m
    wide at the wall, 1.4 m across the front and 0.8 m deep, from the plinth
    to the eave, glazed on all three faces at each floor (Boston's bow
    fronts, the Erker of Prague and Hamburg)."""
    p = []
    base, front, depth, z0 = 2400, 1400, 800, 500
    y0 = d / 2
    for cx in (-5000, 5000):
        prof = [(cx - base / 2, y0), (cx + base / 2, y0), (cx + front / 2, y0 + depth), (cx - front / 2, y0 + depth)]
        bay = cq.Workplane("XY").polyline(prof).close().extrude(wall - z0).val().translate((0, 0, z0))
        p.append((bay, OSM_RES_WALL))
        p.append((cq.Workplane("XY").polyline([(cx - base / 2 - 100, y0), (cx + base / 2 + 100, y0),
                  (cx + front / 2 + 150, y0 + depth + 150), (cx - front / 2 - 150, y0 + depth + 150)]).close()
                  .extrude(250).val().translate((0, 0, wall - 50)), OSM_RES_TRIM))       # the bow's cap
        out = 20
        for z in zs:
            h = 1400
            zl, zh = z - h / 2, z + h / 2
            yf = y0 + depth + out
            p.append((_pane([(cx - 450, yf, zl), (cx + 450, yf, zl), (cx + 450, yf, zh), (cx - 450, yf, zh)][::-1]), OSM_COM_GLAZE))   # wound to face the street
            for sx in (-1, 1):
                # The slanted face from (base/2, 0) to (front/2, depth), its pane at the middle.
                ax, ay = cx + sx * base / 2, y0
                bx, by = cx + sx * front / 2, y0 + depth
                mx, my = (ax + bx) / 2, (ay + by) / 2
                tx, ty = bx - ax, by - ay
                ln = math.hypot(tx, ty)
                tx, ty = tx / ln, ty / ln
                nx, ny = ty * sx, -tx * sx
                if ny < 0:
                    nx, ny = -nx, -ny
                hw = 250
                q = [(mx - tx * hw + nx * out, my - ty * hw + ny * out), (mx + tx * hw + nx * out, my + ty * hw + ny * out)]
                pts = [(q[0][0], q[0][1], zl), (q[1][0], q[1][1], zl), (q[1][0], q[1][1], zh), (q[0][0], q[0][1], zh)]
                # Wind it to face (nx, ny): the right-hand normal of the first edge then up is (ty', -tx').
                ex, ey = q[1][0] - q[0][0], q[1][1] - q[0][1]
                if ey * 1 * nx - ex * ny < 0:
                    pts.reverse()
                p.append((_pane(pts), OSM_COM_GLAZE))
    return p

def d_osm_residential_large_balconies():  # 18 x 14 x 25
    """`block-balconies` — the flat seven-storey block with two stacks of
    balconies up each long side (a slab and a solid front on every floor but
    the ground), the post-war apartment block's commonest relief."""
    w, d, wall = 18000, 14000, 24000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    stacks = (-4600, 4600)
    for i in range(7):
        z = 1800 + i * 3200
        p.append((box(w + 100, d + 100, 200, (0, 0, z + 1500)), OSM_RES_ROOF))     # floor band
        for ys in (1, -1):
            for xo in range(-6900, 6901, 2300):
                if i > 0 and xo in stacks:
                    p.append((pane(xo, ys, z - 250, 1000, 2100), OSM_COM_GLAZE))     # balcony door
                else:
                    p.append((pane(xo, ys, z, 1400, 1600), OSM_COM_GLAZE))
            if i > 0:
                for xo in stacks:
                    floor = z - 1300
                    y = ys * (d / 2 + 650)
                    p.append((box(2800, 1300, 200, (xo, y, floor)), OSM_RES_TRIM))              # slab
                    p.append((box(2800, 100, 1000, (xo, ys * (d / 2 + 1250), floor + 600)), OSM_RES_TRIM))  # front
    p.append((box(2400, 300, 2600, (0, 7150, 1300)), OSM_RES_TRIM))              # street entrance
    p.append((box(1800, 200, 2300, (0, 7240, 1150)), OSM_HOUSE_DOOR))
    p.append((box(w + 400, d + 400, 600, (0, 0, wall + 300)), OSM_RES_TRIM))      # parapet cornice
    return "d-osm","18400 x 16600 x 24600mm (OSM residential large, balconies)",p

d_osm_residential_large_balconies = _with_facades(d_osm_residential_large_balconies,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1400, 1600, 2300, faces="s"))

def d_osm_residential_large_ribbons():  # 18 x 14 x 25
    """`block-ribbons` — the flat seven-storey block as a 1960s slab: a ribbon
    of glazing on every floor of the long faces between light concrete
    spandrels, solid ends, and a plant room and lift overrun on the roof."""
    w, d, wall = 18000, 14000, 24000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    for i in range(7):
        z = 1900 + i * 3200
        # The spandrel under the ribbon wraps the block: sill to the floor below's head.
        p.append((box(w + 60, d + 60, 1700, (0, 0, z - 750 - 850)), OSM_RES_TRIM))
        for ys in (1, -1):
            for k in range(15):
                p.append((pane(-8400 + k * 1200, ys, z, 1080, 1500), OSM_COM_GLAZE))
    p.append((box(3600, 400, 2700, (0, 7200, 1350)), OSM_HOUSE_DOOR))            # glazed entrance hall
    p.append((box(w + 200, d + 200, 400, (0, 0, wall + 200)), OSM_RES_TRIM))      # coping
    p.append((box(5200, 4200, 2800, (3200, 1200, wall + 1400)), OSM_RES_TRIM))    # plant room
    p.append((box(2400, 2600, 3800, (-4200, -1400, wall + 1900)), OSM_RES_WALL))   # lift overrun
    return "d-osm","18200 x 14500 x 28350mm (OSM residential large, ribbon windows)",p

d_osm_residential_large_ribbons = _with_facades(d_osm_residential_large_ribbons,
    facade_windows(18000, 14000, [1900 + i * 3200 for i in range(7)], 1100, 1500, 4600, faces="s"))

# `block-facades` — the flat seven-storey block's variants (setbacks,
# gardens, shops, balconies, ribbons, oriels) were a fifth of Boston's
# buildings, its commonest models. Three more fronts take a share before
# them: a classical block of pilasters under a heavy cornice, one with
# loggias, and one over a ground-floor arcade.
def d_osm_residential_large_pilasters():
    _, _, p = d_osm_residential_large()
    for ys in (-1, 1):
        for xo in range(-5850, 5851, 2300):
            p.append((box(420, 160, 21400, (xo, ys * 7090, 13300)), OSM_RES_TRIM))   # pilaster
        p.append((box(18200, 200, 1400, (0, ys * 7100, 700)), OSM_RES_ROOF))         # rusticated plinth
    p.append((box(19000, 15000, 900, (0, 0, 23550)), OSM_RES_TRIM))                   # heavy cornice
    return "d-osm","19000 x 15000 x 24600mm (OSM residential large, pilasters)",p

def d_osm_residential_large_loggias():
    _, _, p = d_osm_residential_large()
    # Two stacks a side, floors 2 to 7: the loggias' shade in one strip each,
    # crossed by the floor bands as their slabs, between two cheeks.
    for ys in (-1, 1):
        for xo in (-4700, 4700):
            p.append((box(2100, 60, 19000, (xo, ys * 7075, 3500 + 9500)), OSM_HOUSE_DOOR))
            for sx in (-1, 1):
                p.append((box(150, 180, 19200, (xo + sx * 1150, ys * 7120, 3400 + 9600)), OSM_RES_TRIM))
    return "d-osm","18400 x 14400 x 24600mm (OSM residential large, loggias)",p

def d_osm_residential_large_arcade():
    _, _, p = d_osm_residential_large()
    for xo in range(-7500, 7501, 3000):
        p.append((box(600, 600, 3600, (xo, 8300, 1800)), OSM_RES_TRIM))         # pier
    p.append((box(18000, 1900, 600, (0, 7950, 3900)), OSM_RES_TRIM))            # arcade beam and roof
    p.append((box(18000, 1800, 120, (0, 7950, 40)), OSM_RES_ROOF))              # its paving
    return "d-osm","18400 x 16900 x 24600mm (OSM residential large, arcade)",p

def d_osm_residential_large_setback():  # 18 x 14 x 25
    """`block-setbacks` — the flat seven-storey block with its top storey
    stepped back 2 m behind a terrace rail: a different roofline in the
    skyline, where the flat blocks all stood to one height."""
    w, d, wall, inset = 18000, 14000, 21000, 2000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, y, zc, ww, wh):
        # Flat, 20 mm proud of the wall at y, wound to face away from the middle.
        yy = y + (20 if y > 0 else -20)
        pts = [(xc - ww / 2, yy, zc - wh / 2), (xc + ww / 2, yy, zc - wh / 2), (xc + ww / 2, yy, zc + wh / 2), (xc - ww / 2, yy, zc + wh / 2)]
        return _pane(pts if y < 0 else pts[::-1])
    for i in range(6):
        z = 1800 + i * 3200
        p.append((box(w + 100, d + 100, 200, (0, 0, z + 1500)), OSM_RES_ROOF))     # floor band
        for yo in (7050, -7050):
            for xo in range(-7000, 7001, 2300):
                p.append((pane(xo, yo - 50 if yo > 0 else yo + 50, z, 1400, 1600), OSM_COM_GLAZE))
    p.append((box(2400, 300, 2600, (0, 7150, 1300)), OSM_RES_TRIM))              # street entrance
    p.append((box(1800, 200, 2300, (0, 7240, 1150)), OSM_HOUSE_DOOR))
    p.append((box(w + 300, d + 300, 300, (0, 0, wall + 150)), OSM_RES_TRIM))      # terrace slab edge
    for sy in (-1, 1):                                                           # terrace rail
        p.append((box(w, 80, 1000, (0, sy * (d / 2 - 40), wall + 800)), OSM_RES_TRIM))
    for sx in (-1, 1):
        p.append((box(80, d, 1000, (sx * (w / 2 - 40), 0, wall + 800)), OSM_RES_TRIM))
    tw, td, th = w - 2 * inset, d - 2 * inset, 3000
    p.append((box(tw, td, th, (0, 0, wall + 300 + th / 2)), OSM_RES_WALL))       # the top storey
    for yo in (td / 2 + 40, -(td / 2 + 40)):
        for xo in range(-5750, 5751, 2300):
            p.append((pane(xo, yo - 40 if yo > 0 else yo + 40, wall + 300 + 1250, 1400, 2100), OSM_COM_GLAZE))   # terrace doors
    p.append((box(tw + 400, td + 400, 250, (0, 0, wall + 300 + th + 125)), OSM_RES_TRIM)) # its roof edge
    return "d-osm","18300 x 14300 x 24550mm (OSM residential large, set-back top storey)",p

d_osm_residential_large_setback = _with_facades(d_osm_residential_large_setback,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(6)], 1400, 1600, 2300, faces="s"))

def _roof_garden(w=18000, d=14000, wall=21000, inset=2000):
    """`roof-gardens` — the set-back block's terrace planted: shrubs in
    concrete planters inside the rail, front and back, standing up to 0.65 m
    over it so the green reads from the street, and a timber pergola over
    the front terrace's left half, posts on the rail line, slats back to the
    top storey's wall. All below the top storey's roof edge."""
    p = []
    floor = wall + 300
    ty = d / 2 - inset                             # the top storey's wall
    ry = d / 2 - 500                               # the planters' line, inside the rail
    heights = (1150, 850, 1350, 950, 1250, 800, 1100, 1300)
    def planter(xc, y, k):
        p.append((box(1600, 500, 450, (xc, y, floor + 225)), OSM_APT_JOINT))
        h1, h2 = heights[k % 8], heights[(k + 3) % 8]
        p.append((box(800, 420, h1, (xc - 380, y, floor + 450 + h1 / 2)), OSM_PLANT))
        p.append((box(760, 400, h2, (xc + 400, y, floor + 450 + h2 / 2)), OSM_PLANT))
    k = 0
    for xc in range(1000, 8001, 2300):             # front, right of the pergola
        planter(xc, ry, k); k += 1
    for xc in range(-8000, 8001, 2300):            # back, the whole length
        planter(xc, -ry, k); k += 1
    top = floor + 2400
    for xc in (-7600, -4100, -600):                # pergola posts on the rail line
        p.append((box(160, 160, 2400, (xc, ry, floor + 1200)), OSM_HOUSE_ROOF))
    p.append((box(7300, 180, 220, (-4100, ry, top + 110)), OSM_HOUSE_ROOF))   # its beam
    for xc in range(-7500, -499, 600):             # slats back to the wall
        p.append((box(90, ry - ty + 200, 140, (xc, (ry + ty) / 2, top + 290)), OSM_HOUSE_ROOF))
    for xc in (-6400, -2800):                      # shrubs in pots under it
        p.append((box(600, 600, 500, (xc, ry - 200, floor + 250)), OSM_APT_JOINT))
        p.append((box(560, 560, 900, (xc, ry - 200, floor + 950)), OSM_PLANT))
    return p

def d_osm_residential_large_setback_garden():
    _, _, p = d_osm_residential_large_setback()
    return "d-osm", "18300 x 14300 x 24550mm (OSM residential large, set-back top storey, roof garden)", p + _roof_garden()

def d_osm_commercial_medium_masonry():  # 20 x 14 x 14
    """`masonry-commercial` — the four-storey commercial block as the older
    city builds it: a masonry wall with punched windows front and back, a
    glazed ground floor between piers, a cornice and a parapet; the walls'
    colour (brick or render) comes from the region, like the homes'."""
    w, d, wall = 20000, 14000, 13500
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, ys, zc, ww, wh):
        # Flat, 20 mm proud, wound to face out (+y front, -y back).
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    for ys in (1, -1):
        for xo in (-7500, -2500, 2500, 7500):
            p.append((pane(xo, ys, 1700, 3600, 2600), OSM_COM_GLAZE))              # ground-floor glass
        for z in (4700, 7700, 10700):
            for xo in range(-8400, 8401, 2400):
                p.append((pane(xo, ys, z, 1300, 1900), OSM_COM_GLAZE))
    p.append((box(w + 600, d + 600, 500, (0, 0, wall - 150)), OSM_RES_TRIM))     # cornice
    p.append((box(w, d, 900, (0, 0, wall + 550)), OSM_RES_WALL))                  # parapet
    p.append((box(w + 200, d + 200, 150, (0, 0, wall + 1075)), OSM_RES_TRIM))    # its coping
    return "d-osm","20600 x 14600 x 15150mm (OSM commercial medium, masonry)",p

d_osm_commercial_medium_masonry = _with_facades(d_osm_commercial_medium_masonry,
    facade_windows(20000, 14000, (4700, 7700, 10700), 1300, 1900, 2400, faces="s"))

def d_osm_residential_medium_gable():
    return "d-osm","14600 x 10600 x 14900mm (OSM residential medium, gable roof)",_residential_medium("gable")

def d_osm_residential_medium_flat():
    return "d-osm","14400 x 11400 x 12600mm (OSM residential medium, flat roof)",_residential_medium("flat")

def d_osm_residential_medium_mansard():
    return "d-osm","14200 x 10450 x 14300mm (OSM residential medium, mansard roof)",_residential_medium("mansard")

# --- the narrow town house (`narrow-fronts`) -------------------------------
# A town plot of six or seven metres took the 14 m block squeezed to half its
# width, its windows drawn as 0.45 m slots. The narrow house is the plot's own
# building: three storeys, two windows a floor, its gable or its eaves to the
# street (a Hamburg or Prague Buergerhaus, a Dutch canal house).
NARROW_W, NARROW_D, NARROW_WALL = 7000, 10000, 10000

def _narrow_front(w, wall, xs):
    """Windows on three floors and a door on the ground floor's last bay, front and back."""
    p = []
    for yo, back in ((NARROW_D / 2 + 20, False), (-NARROW_D / 2 - 20, True)):
        for i, z in enumerate((2200, 5400, 8600)):
            for j, xo in enumerate(xs):
                if i == 0 and j == len(xs) - 1 and not back:
                    continue
                p.append((box(1000, 80, 1500, (xo, yo, z)), OSM_COM_GLAZE))
    # Freestanding as often as in a row: windows down both sides too (a
    # blank side wall was what the water saw of a house standing end on).
    for xo in (w / 2 + 20, -w / 2 - 20):
        for z in (2200, 5400, 8600):
            for yo in (-2800, 0, 2800):
                p.append((box(80, 1000, 1500, (xo, yo, z)), OSM_COM_GLAZE))
    door_x = xs[-1]
    p.append((box(1500, 300, 2700, (door_x, NARROW_D / 2 + 100, 1350)), OSM_RES_TRIM))
    p.append((box(1100, 200, 2300, (door_x, NARROW_D / 2 + 190, 1150)), OSM_HOUSE_DOOR))
    return p

def d_osm_residential_narrow():
    """Gable to the street: the steep roof's ridge runs back from the front."""
    w, d, wall, rise = NARROW_W, NARROW_D, NARROW_WALL, 4800
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    # Eaves over the sides only: a roof overhanging the gable hid its clad face.
    p.append((gable(w + 400, d, wall - 150, wall + rise, 0, 0, 0), OSM_RES_ROOF))
    p += _gable_skin(w, d, wall, rise, OSM_RES_WALL) + _gable_attic(d, wall, rise, 900, 1100)
    p += _narrow_front(w, wall, (-1600, 1600))
    p += _chimney(-1900, -2500, wall, _slope_z((w + 400) / 2, wall - 150, wall + rise, -1900))
    return "d-osm","7400 x 10400 x 14800mm (OSM narrow town house, gable front)",p

def d_osm_residential_narrow_eaves():
    """Eaves to the street: the ridge along the front, the gables on the party walls."""
    w, d, wall = NARROW_W, NARROW_D, NARROW_WALL
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    p.append((_block_profile([(-d / 2 - 300, wall - 240), (0, wall + 3800), (d / 2 + 300, wall - 240)], w + 200), OSM_RES_ROOF))
    hy, slope = d / 2 - 250, 4040 / (d / 2 + 300)
    skin = cq.Workplane("YZ").polyline([(-hy, wall), (0, wall + hy * slope), (hy, wall)]).close().extrude(15).val()
    for sx in (-1, 1):
        xe = sx * (w / 2 + 100)
        p.append((skin.translate((xe if sx > 0 else xe - 15, 0, 0)), OSM_RES_WALL))
    p += _narrow_front(w, wall, (-2200, 0, 2200))
    # A dormer in the front slope, over the middle bay.
    dz = wall + 3800 * (1 - 2600 / (d / 2 + 300))
    p.append((box(1600, 1800, 1500, (0, 2300, dz + 400)), OSM_RES_WALL))
    p.append((_block_profile([(-1100, dz + 1100), (0, dz + 1800), (1100, dz + 1100)], 1900, 2300), OSM_RES_ROOF))
    p.append((box(1000, 80, 1000, (0, 3220, dz + 500)), OSM_COM_GLAZE))
    p += _chimney(w / 2 - 600, 0, wall, wall + 3800, along="x", above=900)
    return "d-osm","7200 x 10600 x 13800mm (OSM narrow town house, eaves front)",p

# The block's window (width, height, mm): the flat post-war slab's near-square
# one; the pitched perimeter block's tall one, as Prague's and Vienna's.
LARGE_WINDOW = {"flat": (1400, 1600), "hip": (1200, 2000), "mansard": (1200, 2000)}

def _residential_large(form):
    """The seven-storey block's walls, windows and entrance, under `form`:
    the flat roof behind a parapet it always had, a hip with dormers (the
    pitched roof of a north-European city block), or a mansard with lucarnes
    (Paris, Prague, Vienna)."""
    w, d, wall = 18000, 14000, 24000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    for i in range(7):
        z = 1800 + i * 3200
        p.append((box(w + 100, d + 100, 200, (0, 0, z + 1500)), OSM_RES_ROOF))     # floor band
        for yo in (7050, -7050):
            for xo in range(-7000, 7001, 2300):
                p.append((box(LARGE_WINDOW[form][0], 80, LARGE_WINDOW[form][1], (xo, yo, z)), OSM_COM_GLAZE))
    p.append((box(2400, 300, 2600, (0, 7150, 1300)), OSM_RES_TRIM))              # street entrance
    p.append((box(1800, 200, 2300, (0, 7240, 1150)), OSM_HOUSE_DOOR))
    if form == "flat":
        p.append((box(w + 400, d + 400, 600, (0, 0, wall + 300)), OSM_RES_TRIM))  # parapet cornice
    elif form == "hip":
        # 400 mm eaves; a 4.6 m rise over the 14 m depth, about 32 degrees.
        p.append((_hip(w + 800, d + 800, wall - 150, 4600), OSM_RES_ROOF))
        for side in (-1, 1):
            for xo in (-4600, 0, 4600):
                y = side * (d / 2 - 1500)
                p.append((box(1400, 1600, 1700, (xo, y, wall + 1250)), OSM_RES_TRIM))
                p.append((_hip(1700, 1900, wall + 2100, 600, xo, y), OSM_RES_ROOF))
                p.append((box(800, 80, 1000, (xo, y + side * 840, wall + 1150)), OSM_COM_GLAZE))
        for xo in (-6000, 6000):
            # On the hip's end slope, 4 m past its ridge (it stood 2.6 m out of it).
            p += _chimney(xo, 1200, wall, wall - 150 + 4600 * (1 - (abs(xo) - 2000) / 7400), CHIM_STACK_LARGE, "x")
    else:  # mansard: a steep lower slope, a shallow top, lucarnes front and back
        p.append((cq.Workplane("XY").rect(w + 200, d + 200).workplane(offset=3400).rect(w - 3000, d - 3000)
                  .loft(ruled=True).val().translate((0, 0, wall)), OSM_RES_ROOF))
        p.append((_hip(w - 3000, d - 3000, wall + 3400, 900), OSM_RES_ROOF))
        for side in (-1, 1):
            for xo in range(-6900, 6901, 2300):
                p.append((box(1300, 1300, 2000, (xo, side * (d / 2 - 550), wall + 1200)), OSM_RES_TRIM))
                p.append((_hip(1500, 1500, wall + 2200, 500, xo, side * (d / 2 - 550)), OSM_RES_ROOF))
                p.append((box(800, 80, 1200, (xo, side * (d / 2 + 120), wall + 1100)), OSM_COM_GLAZE))
        for xo in (-6800, 6800):
            # On the top's hipped end, 4.8 m past its ridge (it stood 1.7 m out of it).
            p += _chimney(xo, 0, wall, wall + 3400 + 900 * (1 - (abs(xo) - 2000) / 5500), CHIM_STACK_LARGE, "x")
    return p

def _lod1_panes(w, d, ww, wh, zs=tuple(1800 + i * 3200 for i in range(7)), xs=tuple(range(-7000, 7001, 2300))):
    """The seven-storey block's windows from afar, as flat panes two triangles
    each on all four walls (the facade build glazes the ends near to; seen
    end-on from the river a block without them is a blank slab), GLASS_PROUD
    off the wall so they hold against it out to the far rung."""
    out = []
    def quad(pts, flip):
        return (_pane(pts[::-1] if flip else pts), OSM_COM_GLAZE)
    for zc in zs:
        z0, z1 = zc - wh / 2, zc + wh / 2
        for ys in (1, -1):
            y = ys * (d / 2 + GLASS_PROUD)
            for xc in xs:
                out.append(quad([(xc - ww / 2, y, z0), (xc + ww / 2, y, z0), (xc + ww / 2, y, z1), (xc - ww / 2, y, z1)], ys > 0))
        for sx in (1, -1):
            x = sx * (w / 2 + GLASS_PROUD)
            for yc in _spread(d, 2300):
                out.append(quad([(x, yc - ww / 2, z0), (x, yc + ww / 2, z0), (x, yc + ww / 2, z1), (x, yc - ww / 2, z1)], sx < 0))
    return out

def _residential_large_lod1(form):
    """The block from afar: its walls and roof, no dormers or bands (the
    simplifier cannot drop them and keep the silhouette's bounds), and its
    windows as flat panes on the two long fronts, two triangles each: drawn
    from 120 m out, which from the river is most of the time, a block
    without them stood a blank pastel slab."""
    w, d, wall = 18000, 14000, 24000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    p += _lod1_panes(w, d, *LARGE_WINDOW[form])
    if form == "hip":
        p.append((_hip(w + 800, d + 800, wall - 150, 4600), OSM_RES_ROOF))
        for xo in (-6000, 6000):
            # On the hip's end slope, 4 m past its ridge (it stood 2.6 m out of it).
            p += _chimney(xo, 1200, wall, wall - 150 + 4600 * (1 - (abs(xo) - 2000) / 7400), CHIM_STACK_LARGE, "x")
    else:
        p.append((cq.Workplane("XY").rect(w + 200, d + 200).workplane(offset=3400).rect(w - 3000, d - 3000)
                  .loft(ruled=True).val().translate((0, 0, wall)), OSM_RES_ROOF))
        p.append((_hip(w - 3000, d - 3000, wall + 3400, 900), OSM_RES_ROOF))
        for side in (-1, 1):   # the lucarnes' line, one box a side
            p.append((box(15100, 1300, 2000, (0, side * (d / 2 - 550), wall + 1200)), OSM_RES_TRIM))
        for xo in (-6800, 6800):
            # On the top's hipped end, 4.8 m past its ridge (it stood 1.7 m out of it).
            p += _chimney(xo, 0, wall, wall + 3400 + 900 * (1 - (abs(xo) - 2000) / 5500), CHIM_STACK_LARGE, "x")
    return p

def d_osm_residential_large_hip_lod1():
    return "d-osm","18800 x 14800 x 28600mm (OSM residential large, hipped roof, LOD1)",_residential_large_lod1("hip")

def d_osm_residential_large_mansard_lod1():
    return "d-osm","18200 x 14450 x 29200mm (OSM residential large, mansard roof, LOD1)",_residential_large_lod1("mansard")

def d_osm_residential_large_hip():
    return "d-osm","18800 x 14800 x 28600mm (OSM residential large, hipped roof)",_residential_large("hip")

def d_osm_residential_large_mansard():
    return "d-osm","18200 x 14450 x 29200mm (OSM residential large, mansard roof)",_residential_large("mansard")

d_osm_residential_large_hip = _with_facades(d_osm_residential_large_hip,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1200, 2000, 2300, faces="s"))
d_osm_residential_large_mansard = _with_facades(d_osm_residential_large_mansard,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1200, 2000, 2300, faces="s"))

def _cross_gable(w, d, wall, rise):
    """`house-crossgables` — the middle two bays of the three-storey block's
    street front carried up through the eave into a gable facing the street
    (the Zwerchhaus of Hamburg and Prague), two windows in it, under a
    300 mm verge; and a balcony across those bays on the first floor."""
    half, verge, t = 3000, 300, 250
    def prism(pts, y0, y1):
        # A profile in x-z, extruded along y from y0 to y1.
        return cq.Solid.extrudeLinear(cq.Wire.makePolygon([cq.Vector(x, y0, z) for x, z in pts], close=True), [], cq.Vector(0, y1 - y0, 0))
    p = []
    p.append((prism([(-half, wall - 10), (half, wall - 10), (0, wall + rise)], 0, d / 2), OSM_RES_WALL))
    s = rise / half    # slope of the gable's edge
    ox, oz = half + verge, (half + verge) * s
    ix = half + verge - t * (1 + s * s) ** 0.5 / s
    p.append((prism([(-ox, wall + rise - oz), (0, wall + rise + t * (1 + s * s) ** 0.5), (ox, wall + rise - oz),
                     (ix, wall + rise - oz), (0, wall + rise), (-ix, wall + rise - oz)], -200, d / 2 + verge), OSM_RES_ROOF))
    for xo in (-800, 800):
        zl, zh = wall + 500, wall + 1600
        y = d / 2 + 20
        p.append((_pane([(xo + 450, y, zl), (xo - 450, y, zl), (xo - 450, y, zh), (xo + 450, y, zh)]), OSM_COM_GLAZE))   # wound to face the street
    p.append((box(4600, 1000, 160, (0, d / 2 + 500, 5400 - 980)), OSM_RES_TRIM))     # balcony slab
    p.append((box(4600, 60, 900, (0, d / 2 + 970, 5400 - 450)), OSM_RES_TRIM))       # its parapet
    return p

def d_osm_residential_medium_gable_cross():
    return "d-osm","14600 x 11300 x 14900mm (OSM residential medium, gable roof, cross-gable)",_residential_medium("gable") + _cross_gable(14000, 10000, 10000, 3400)

def d_osm_residential_medium_mansard_cross():
    return "d-osm","14200 x 11200 x 14300mm (OSM residential medium, mansard roof, cross-gable)",_residential_medium("mansard", cross=True) + _cross_gable(14000, 10000, 10000, 3000)

d_osm_residential_medium_gable_cross = _with_facades(d_osm_residential_medium_gable_cross,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard_cross = _with_facades(d_osm_residential_medium_mansard_cross,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))

def d_osm_residential_medium_gable_oriel():
    return "d-osm","14600 x 11550 x 14900mm (OSM residential medium, gable roof, oriels)",_residential_medium("gable") + _oriels(14000, 10000, 10000)

def d_osm_residential_medium_mansard_oriel():
    return "d-osm","14200 x 11550 x 14300mm (OSM residential medium, mansard roof, oriels)",_residential_medium("mansard") + _oriels(14000, 10000, 10000)

d_osm_residential_medium_gable_oriel = _with_facades(d_osm_residential_medium_gable_oriel,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard_oriel = _with_facades(d_osm_residential_medium_mansard_oriel,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_gable = _with_facades(d_osm_residential_medium_gable,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_flat = _with_facades(d_osm_residential_medium_flat,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard = _with_facades(d_osm_residential_medium_mansard,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))


# --- `roof-clutter`: what stands on a flat city roof -------------------------
# Small kit pieces the placement stands on a flat block's roof deck (origin at
# the deck), so the same block reads apart by what is on top of it: a plant
# room with louvres and ducts, a stair head beside a water tank on legs, or
# an array of condenser units under an antenna mast. Real size, not scaled
# with the block.

def _ac_unit(x, y, z0=0):
    return [(box(1200, 800, 900, (x, y, z0 + 450)), OSM_APT_BALC),
            (box(900, 60, 600, (x, y - 430, z0 + 500)), OSM_IND_ROOF)]   # fan grille


def d_osm_roof_plant_a():  # 11 x 8 x 4
    """A plant room with a louvre band, a cap, vent stacks, three condenser
    units and a duct run along the deck."""
    p = [(box(6000, 4000, 2800, (0, 0, 1400)), OSM_APT_JOINT),
         (box(6040, 4040, 600, (0, 0, 2000)), OSM_IND_ROOF),            # louvres
         (box(6300, 4300, 160, (0, 0, 2880)), OSM_APT_BALC)]            # cap
    for x in (-1800, 1200):
        p.append((box(420, 420, 1300, (x, 900, 3600)), OSM_IND_ROOF))    # vent stacks
    for x in (-4200, -2700, -1200):
        p += _ac_unit(x, -3300)
    p.append((box(4200, 500, 500, (2400, -3300, 250)), OSM_APT_BALC))    # duct
    p.append((box(500, 2200, 500, (4250, -2450, 250)), OSM_APT_BALC))
    return "d-osm", "10800 x 7500 x 4250mm (roof plant room)", p


def d_osm_roof_plant_b():  # 9 x 5 x 4
    """A stair head with its door, and a water tank on four legs beside it."""
    p = [(box(3200, 3000, 3000, (-2400, 0, 1500)), OSM_APT_JOINT),
         (box(3400, 3200, 160, (-2400, 0, 3080)), OSM_APT_BALC),
         (box(1000, 60, 2100, (-2400, -1530, 1050)), OSM_HOUSE_DOOR)]
    for dx in (-850, 850):
        for dy in (-850, 850):
            p.append((box(160, 160, 1500, (2400 + dx, dy, 750)), OSM_IND_ROOF))
    p.append((box(2200, 2200, 1700, (2400, 0, 2350)), OSM_IND_WALL))     # tank
    p.append((box(2300, 2300, 120, (2400, 0, 3260)), OSM_IND_ROOF))
    p += _ac_unit(-2400, -2400)
    return "d-osm", "8400 x 5200 x 3320mm (roof stair head and tank)", p


def d_osm_roof_plant_c():  # 8 x 6 x 5
    """Six condenser units in two rows on a frame, a duct, two roof lights and
    an antenna mast with crossbars."""
    p = [(box(4600, 2400, 200, (0, -1200, 100)), OSM_IND_ROOF)]          # frame
    for x in (-1500, 0, 1500):
        for y in (-1800, -600):
            p += _ac_unit(x, y, 200)
    p.append((box(500, 3000, 500, (2700, 0, 250)), OSM_APT_BALC))       # duct
    for x in (-2200, 0):
        p.append((box(1500, 1000, 300, (x, 2000, 150)), OSM_APT_BALC))  # roof light kerb
        p.append((box(1300, 800, 80, (x, 2000, 340)), OSM_COM_GLAZE))
    p.append((box(140, 140, 5200, (3400, 2200, 2600)), OSM_IND_ROOF))    # mast
    for z in (3800, 4800):
        p.append((box(1100, 80, 80, (3400, 2200, z)), OSM_IND_ROOF))
    return "d-osm", "7700 x 5500 x 5200mm (roof condensers and mast)", p


# --- `town-aprons`: the paving round a town building --------------------------

def d_osm_apron():  # 10 x 10 x 0.56, stretched to the footprint plus a margin
    """A town building's paved apron: a concrete slab with a darker gutter
    and kerb round its edge, its top 60 mm up and its body 0.5 m down so it
    reads as a plinth where the ground falls away."""
    s, e = 10000, 300
    p = [(box(s - 2 * e, s - 2 * e, 560, (0, 0, -220)), OSM_APT_BALC)]
    for sx in (-1, 1):
        p.append((box(e, s, 600, (sx * (s / 2 - e / 2), 0, -200)), OSM_APT_JOINT))
    for sy in (-1, 1):
        p.append((box(s - 2 * e, e, 600, (0, sy * (s / 2 - e / 2), -200)), OSM_APT_JOINT))
    return "d-osm", "10000 x 10000 x 600mm (town building apron)", p


def _house_balconies(w, d, wall, zs=(5400, 8600)):
    """`house-balconies` — a balcony in front of each of the two middle bays on
    the upper floors of the three-storey block's street front: a stone slab
    on two brackets, a dark iron railing, and a door in place of the window
    (the Gruenderzeit and Haussmann town house's commonest relief)."""
    p = []
    y0 = d / 2
    for z in zs:
        floor = z - 900
        for xo in (-1700, 1700):
            p.append((box(2200, 900, 160, (xo, y0 + 450, floor)), OSM_RES_TRIM))                 # slab
            for bx in (-800, 800):
                p.append((box(160, 600, 300, (xo + bx, y0 + 300, floor - 230)), OSM_RES_TRIM))   # bracket
            # An open iron railing (it was a closed panel, which drew as a blue box):
            # top and bottom rail, four balusters at the front, a rail down each side.
            top = floor + 80 + 900
            p.append((box(2200, 50, 50, (xo, y0 + 875, top)), OSM_IND_ROOF_RIB))
            p.append((box(2200, 40, 40, (xo, y0 + 875, floor + 180)), OSM_IND_ROOF_RIB))
            for bx in (-1050, -350, 350, 1050):
                p.append((box(30, 30, 800, (xo + bx, y0 + 875, floor + 580)), OSM_IND_ROOF_RIB))
            for sx in (-1, 1):
                p.append((box(40, 850, 50, (xo + sx * 1075, y0 + 450, top)), OSM_IND_ROOF_RIB))
            # balcony door, from the slab to the window head (it stood 0.45 m below the slab)
            p.append((box(900, 80, z + 700 - floor - 80, (xo, y0 + 20, (z + 700 + floor + 80) / 2)), OSM_COM_GLAZE))
    return p

def d_osm_residential_medium_balconies():
    return "d-osm","14000 x 10900 x 13000mm (OSM residential medium, balconies)",d_osm_residential_medium()[2] + _house_balconies(14000, 10000, 10000)

def d_osm_residential_medium_gable_balconies():
    return "d-osm","14600 x 10900 x 14900mm (OSM residential medium, gable roof, balconies)",_residential_medium("gable") + _house_balconies(14000, 10000, 10000)

def d_osm_residential_medium_mansard_balconies():
    return "d-osm","14200 x 10900 x 14300mm (OSM residential medium, mansard roof, balconies)",_residential_medium("mansard") + _house_balconies(14000, 10000, 10000)

def _balcon_filant(w=14000, d=10000, z=5400, rails=True):
    """`balcon-filant` — one balcony across the whole street front of the
    three-storey block's second storey (Paris's and Vienna's balcon filant):
    a 0.6 m stone slab from end to end on a bracket under each window column,
    a wrought-iron railing (top and bottom rail, balusters every half metre,
    returned at the ends), a door in every bay; the top floor keeps the two
    short balconies over the middle. `rails` False (LOD1) keeps the slab and a
    flat panel for the railing's silhouette."""
    p = []
    y0 = d / 2
    floor = z - 900
    length, depth = w - 400, 600
    p.append((box(length, depth, 160, (0, y0 + depth / 2, floor)), OSM_RES_TRIM))         # slab
    p.append((box(length, 80, 120, (0, y0 + depth - 40, floor - 130)), OSM_RES_TRIM))      # its moulded edge
    for xc in (-5000, -1700, 0, 1700, 5000):   # in the window bays (the windows give way to them)
        p.append((box(900, 80, z + 700 - floor - 80, (xc, y0 + 20, (z + 700 + floor + 80) / 2)), OSM_COM_GLAZE))   # door, slab to window head
        if rails:
            p.append((box(160, 450, 320, (xc, y0 + 225, floor - 240)), OSM_RES_TRIM))      # bracket
    ry, top = y0 + depth - 30, floor + 80 + 950
    if rails:
        p.append((box(length, 50, 50, (0, ry, top)), OSM_IND_ROOF_RIB))                     # top rail
        p.append((box(length, 40, 40, (0, ry, floor + 180)), OSM_IND_ROOF_RIB))             # bottom rail
        n = int(length // 500)
        for i in range(n + 1):
            p.append((box(24, 24, 850, (-length / 2 + i * length / n, ry, floor + 605)), OSM_IND_ROOF_RIB))
        for sx in (-1, 1):                                                                   # returned ends
            p.append((box(40, depth, 50, (sx * (length / 2 - 20), y0 + depth / 2, top)), OSM_IND_ROOF_RIB))
    else:
        p.append((box(length, 40, 950, (0, ry, floor + 555)), OSM_IND_ROOF_RIB))
    return p + _house_balconies(w, d, 10000, zs=(8600,))

def _drop_glass(parts, drop):
    """The parts less the panes `drop(centre, bbox)` picks."""
    def picked(o, colour):
        if colour != OSM_COM_GLAZE:
            return False
        bb = _shape(o).BoundingBox()
        return drop(bb.center, bb)
    return [(o, colour) for o, colour in parts if not picked(o, colour)]

def _front_window(c, xs=None, zs=None, d=10000):
    """A street-front window of the three-storey block (front at y = d/2 + 20)
    in the bays `xs` (any if None) on the storeys `zs`."""
    return (abs(c.y - (d / 2 + 20)) < 30 and (zs is None or any(abs(c.z - z) < 1 for z in zs))
            and (xs is None or any(abs(c.x - x) < 1 for x in xs)))

def _filant_front(parts, d=10000, z=5400):
    """The block's parts less the street-front windows of the balcon filant's
    storey: its doors stand in those bays (the windows overlapped them)."""
    return _drop_glass(parts, lambda c, bb: _front_window(c, zs=(z,), d=d))

def d_osm_residential_medium_filant():
    return "d-osm","14000 x 10900 x 13000mm (OSM residential medium, balcon filant)",_filant_front(d_osm_residential_medium()[2]) + _balcon_filant()

def d_osm_residential_medium_gable_filant():
    return "d-osm","14600 x 10900 x 14900mm (OSM residential medium, gable roof, balcon filant)",_filant_front(_residential_medium("gable")) + _balcon_filant()

def d_osm_residential_medium_mansard_filant():
    return "d-osm","14200 x 10900 x 14300mm (OSM residential medium, mansard roof, balcon filant)",_filant_front(_residential_medium("mansard")) + _balcon_filant()

d_osm_residential_medium_filant = _with_facades(d_osm_residential_medium_filant,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_gable_filant = _with_facades(d_osm_residential_medium_gable_filant,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard_filant = _with_facades(d_osm_residential_medium_mansard_filant,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))

d_osm_residential_medium_balconies = _with_facades(d_osm_residential_medium_balconies,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_gable_balconies = _with_facades(d_osm_residential_medium_gable_balconies,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_mansard_balconies = _with_facades(d_osm_residential_medium_mansard_balconies,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))


def _block_oriels(w, d, wall):
    """`block-oriels` — two bay windows up the street front of the seven-storey
    block with a pitched roof, over its second window bays out (x = +-4600):
    a three-sided bow 2.4 m wide at the wall, 1.4 m across the front and 0.8 m
    deep, from over the ground floor to 0.6 m under the eave, glazed on all
    three faces at each upper floor (the Erker of Prague's and Vienna's
    period blocks). The bow is dressed stone under a dark sheet-metal cap:
    in the wall's own colour, seen from the street, it read as one more
    window bay."""
    p = []
    base, front, depth = 2400, 1400, 800
    z0, top = 3300, wall - 600
    y0 = d / 2
    out = 20
    for cx in (-4600, 4600):
        prof = [(cx - base / 2, y0), (cx + base / 2, y0), (cx + front / 2, y0 + depth), (cx - front / 2, y0 + depth)]
        p.append((cq.Workplane("XY").polyline(prof).close().extrude(top - z0).val().translate((0, 0, z0)), OSM_RES_TRIM))
        cap = [(cx - base / 2 - 100, y0), (cx + base / 2 + 100, y0), (cx + front / 2 + 150, y0 + depth + 150), (cx - front / 2 - 150, y0 + depth + 150)]
        p.append((cq.Workplane("XY").polyline(cap).close().extrude(250).val().translate((0, 0, top - 50)), OSM_RES_ROOF))   # the bow's cap
        p.append((cq.Workplane("XY").polyline(cap).close().extrude(250).val().translate((0, 0, z0 - 250)), OSM_RES_TRIM))  # its corbel
        for i in range(1, 7):
            z = 1800 + i * 3200
            h = 1600
            zl, zh = z - h / 2, z + h / 2
            yf = y0 + depth + out
            p.append((_pane([(cx - 450, yf, zl), (cx + 450, yf, zl), (cx + 450, yf, zh), (cx - 450, yf, zh)][::-1]), OSM_COM_GLAZE))   # wound to face the street
            for sx in (-1, 1):
                ax, ay = cx + sx * base / 2, y0
                bx, by = cx + sx * front / 2, y0 + depth
                mx, my = (ax + bx) / 2, (ay + by) / 2
                tx, ty = bx - ax, by - ay
                ln = math.hypot(tx, ty)
                tx, ty = tx / ln, ty / ln
                nx, ny = ty * sx, -tx * sx
                if ny < 0:
                    nx, ny = -nx, -ny
                hw = 250
                q = [(mx - tx * hw + nx * out, my - ty * hw + ny * out), (mx + tx * hw + nx * out, my + ty * hw + ny * out)]
                pts = [(q[0][0], q[0][1], zl), (q[1][0], q[1][1], zl), (q[1][0], q[1][1], zh), (q[0][0], q[0][1], zh)]
                ex, ey = q[1][0] - q[0][0], q[1][1] - q[0][1]
                if ey * nx - ex * ny < 0:
                    pts.reverse()
                p.append((_pane(pts), OSM_COM_GLAZE))
    return p

def d_osm_residential_large_hip_oriel():
    return "d-osm","18800 x 15950 x 28600mm (OSM residential large, hipped roof, oriels)",_residential_large("hip") + _block_oriels(18000, 14000, 24000)

def d_osm_residential_large_mansard_oriel():
    return "d-osm","18200 x 15950 x 29200mm (OSM residential large, mansard roof, oriels)",_residential_large("mansard") + _block_oriels(18000, 14000, 24000)

d_osm_residential_large_hip_oriel = _with_facades(d_osm_residential_large_hip_oriel,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1200, 2000, 2300, faces="s"))
d_osm_residential_large_mansard_oriel = _with_facades(d_osm_residential_large_mansard_oriel,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1200, 2000, 2300, faces="s"))


def _block_oriels_lod1(d, wall):
    """The bays from afar: their prisms only, no panes, cap or corbel."""
    base, front, depth = 2400, 1400, 800
    z0, top = 3300, wall - 600
    y0 = d / 2
    return [(cq.Workplane("XY").polyline([(cx - base / 2, y0), (cx + base / 2, y0), (cx + front / 2, y0 + depth), (cx - front / 2, y0 + depth)])
             .close().extrude(top - z0).val().translate((0, 0, z0)), OSM_RES_TRIM) for cx in (-4600, 4600)]

def d_osm_residential_large_hip_oriel_lod1():
    return "d-osm","18800 x 15950 x 28600mm (OSM residential large, hipped roof, oriels, LOD1)",_residential_large_lod1("hip") + _block_oriels_lod1(14000, 24000)

def d_osm_residential_large_mansard_oriel_lod1():
    return "d-osm","18200 x 15950 x 29200mm (OSM residential large, mansard roof, oriels, LOD1)",_residential_large_lod1("mansard") + _block_oriels_lod1(14000, 24000)


def _house_dormers(w, d, wall):
    """`house-dormers` — two dormers on the street side of the three-storey
    house's hip or gable roof, over its middle bays: a cheek-walled box with
    a small hipped cap and a window in its face (the roofs of Boston, Hamburg
    and the north-German town)."""
    p = []
    y = d / 2 - 1500
    for xo in (-1900, 1900):
        p.append((box(2000, 1800, 1800, (xo, y, wall + 950)), OSM_RES_TRIM))
        p.append((_hip(2400, 2200, wall + 1800, 750, xo, y), OSM_RES_ROOF))
        p.append((box(1200, 80, 1050, (xo, y + 920, wall + 1000)), OSM_COM_GLAZE))
    return p

def d_osm_residential_medium_dormers():
    return "d-osm","14800 x 10800 x 13150mm (OSM residential medium, dormers)",d_osm_residential_medium()[2] + _house_dormers(14000, 10000, 10000)

def d_osm_residential_medium_gable_dormers():
    return "d-osm","14600 x 10600 x 14900mm (OSM residential medium, gable roof, dormers)",_residential_medium("gable") + _house_dormers(14000, 10000, 10000)

def d_osm_residential_medium_dormers_balconies():
    return "d-osm","14800 x 10900 x 13150mm (OSM residential medium, dormers, balconies)",d_osm_residential_medium()[2] + _house_dormers(14000, 10000, 10000) + _house_balconies(14000, 10000, 10000)

def d_osm_residential_medium_gable_dormers_balconies():
    return "d-osm","14600 x 10900 x 14900mm (OSM residential medium, gable roof, dormers, balconies)",_residential_medium("gable") + _house_dormers(14000, 10000, 10000) + _house_balconies(14000, 10000, 10000)

d_osm_residential_medium_dormers_balconies = _with_facades(d_osm_residential_medium_dormers_balconies,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_gable_dormers_balconies = _with_facades(d_osm_residential_medium_gable_dormers_balconies,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))

d_osm_residential_medium_dormers = _with_facades(d_osm_residential_medium_dormers,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))
d_osm_residential_medium_gable_dormers = _with_facades(d_osm_residential_medium_gable_dormers,
    facade_windows(14000, 10000, (2200, 5400, 8600), 900, 1400, 3300))


def _house_low_hip():
    """`storey-fit` — the plain hip house two storeys high."""
    w, d, wall = 14000, 10000, 6800
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    p.append((_hip(14800, 10800, wall - 150, 3300), OSM_RES_ROOF))
    for z in (2200, 5400):
        for xo in (-5000, -1700, 1700, 5000) + ((0,) if z > 2200 else ()):
            p.append((box(900, 80, 1400, (xo, 5020, z)), OSM_COM_GLAZE))
    p.append((box(1800, 300, 2600, (0, 5100, 1300)), OSM_RES_TRIM))
    p.append((box(1400, 200, 2300, (0, 5190, 1150)), OSM_HOUSE_DOOR))
    return p

def d_osm_residential_medium_low():
    return "d-osm","14800 x 10800 x 9950mm (OSM residential medium, two storeys)",_house_low_hip()

def d_osm_residential_medium_gable_low():
    return "d-osm","14600 x 10600 x 11700mm (OSM residential medium, gable roof, two storeys)",_residential_medium("gable", wall=6800, zs=(2200, 5400))

def d_osm_residential_medium_mansard_low():
    return "d-osm","14200 x 10450 x 11100mm (OSM residential medium, mansard roof, two storeys)",_residential_medium("mansard", wall=6800, zs=(2200, 5400))

# `low-bow-fronts` — the two-storey houses' two bows, glazed at both floors.
def d_osm_residential_medium_low_oriel():
    return "d-osm","14800 x 10800 x 9950mm (OSM residential medium, two storeys, oriels)",_house_low_hip() + _oriels(14000, 10000, 6800, zs=(2200, 5400))

def d_osm_residential_medium_gable_low_oriel():
    return "d-osm","14600 x 10600 x 11700mm (OSM residential medium, gable roof, two storeys, oriels)",_residential_medium("gable", wall=6800, zs=(2200, 5400)) + _oriels(14000, 10000, 6800, zs=(2200, 5400))

def d_osm_residential_medium_mansard_low_oriel():
    return "d-osm","14200 x 10450 x 11100mm (OSM residential medium, mansard roof, two storeys, oriels)",_residential_medium("mansard", wall=6800, zs=(2200, 5400)) + _oriels(14000, 10000, 6800, zs=(2200, 5400))

d_osm_residential_medium_low_oriel = _with_facades(d_osm_residential_medium_low_oriel,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_gable_low_oriel = _with_facades(d_osm_residential_medium_gable_low_oriel,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_mansard_low_oriel = _with_facades(d_osm_residential_medium_mansard_low_oriel,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))

d_osm_residential_medium_low = _with_facades(d_osm_residential_medium_low,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_gable_low = _with_facades(d_osm_residential_medium_gable_low,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_mansard_low = _with_facades(d_osm_residential_medium_mansard_low,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))


def d_osm_residential_medium_low_dormers():
    return "d-osm","14800 x 10800 x 10100mm (OSM residential medium, two storeys, dormers)",_house_low_hip() + _house_dormers(14000, 10000, 6800)

def d_osm_residential_medium_gable_low_dormers():
    return "d-osm","14600 x 10600 x 11700mm (OSM residential medium, gable roof, two storeys, dormers)",_residential_medium("gable", wall=6800, zs=(2200, 5400)) + _house_dormers(14000, 10000, 6800)

d_osm_residential_medium_low_dormers = _with_facades(d_osm_residential_medium_low_dormers,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_gable_low_dormers = _with_facades(d_osm_residential_medium_gable_low_dormers,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))


def d_osm_residential_medium_low_balconies():
    return "d-osm","14800 x 10900 x 9950mm (OSM residential medium, two storeys, balconies)",_house_low_hip() + _house_balconies(14000, 10000, 6800, zs=(5400,))

def d_osm_residential_medium_gable_low_balconies():
    return "d-osm","14600 x 10900 x 11700mm (OSM residential medium, gable roof, two storeys, balconies)",_residential_medium("gable", wall=6800, zs=(2200, 5400)) + _house_balconies(14000, 10000, 6800, zs=(5400,))

def d_osm_residential_medium_mansard_low_balconies():
    return "d-osm","14200 x 10900 x 11100mm (OSM residential medium, mansard roof, two storeys, balconies)",_residential_medium("mansard", wall=6800, zs=(2200, 5400)) + _house_balconies(14000, 10000, 6800, zs=(5400,))

d_osm_residential_medium_low_balconies = _with_facades(d_osm_residential_medium_low_balconies,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_gable_low_balconies = _with_facades(d_osm_residential_medium_gable_low_balconies,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))
d_osm_residential_medium_mansard_low_balconies = _with_facades(d_osm_residential_medium_mansard_low_balconies,
    facade_windows(14000, 10000, (2200, 5400), 900, 1400, 3300))


# `shop-variants` — the small shop (Boston's commonest building) had one look.
def d_osm_commercial_small_cornice():
    """The small shop as a main-street front: a heavy cornice on corbels under
    the parapet, pilasters at the corners, hoods and sills on the windows."""
    _, _, p = d_osm_commercial_small()
    p.append((box(12600, 8600, 250, (0, 0, 5550)), OSM_COM_FASCIA))          # cornice ledge
    for xo in range(-5500, 5501, 1100):
        p.append((box(250, 300, 350, (xo, 4150, 5250)), OSM_COM_FASCIA))     # corbels
    for xo in (-5850, 5850):
        p.append((box(300, 160, 5400, (xo, 4080, 2700)), OSM_COM_FASCIA))    # corner pilasters
    for xo in (-3600, 0, 3600):
        p.append((box(1300, 160, 220, (xo, 4120, 5110)), OSM_COM_FASCIA))    # window hood
        p.append((box(1100, 160, 100, (xo, 4120, 3750)), OSM_COM_FASCIA))    # sill
    return "d-osm", "12600 x 8600 x 6100mm (OSM commercial small, cornice front)", p

def d_osm_commercial_small_awning():
    """The small shop with a canvas awning out over its shopfront and a
    blade sign at the corner."""
    _, _, p = d_osm_commercial_small()
    p.append((cq.Workplane("YZ").polyline([(4040, 3150), (5040, 2650), (5040, 2560), (4040, 3060)]).close()
              .extrude(11000).val().translate((-5500, 0, 0)), PUB_SIGN))     # awning
    p.append((box(11000, 30, 320, (0, 5040, 2450)), PUB_SIGN))               # valance
    p.append((box(80, 900, 700, (5700, 4500, 4200)), OSM_COM_FASCIA))        # blade sign
    return "d-osm", "12200 x 9100 x 6100mm (OSM commercial small, awning)", p
# (`d_osm_commercial_small` is already the facade build's, windows and all.)

# `one-storey-shops` — half of Boston's small shops are one storey (3 m or
# less), and took the two-storey shop squashed to 0.6: a shopfront 1.6 m
# tall and the upstairs windows at knee height. The one-storey shop is 4 m:
# a full shopfront on a stall riser, its fascia and sign, a parapet.
def _one_storey_shop():
    p = [(box(12000, 8000, 3900, (0, 0, 1950)), OSM_COM_WALL)]
    p.append((box(12200, 8200, 450, (0, 0, 4125)), OSM_COM_FASCIA))           # parapet cap
    p.append((box(11000, 140, 400, (0, 4070, 200)), OSM_COM_FASCIA))          # stall riser
    p.append((box(9200, 80, 2300, (-900, 4040, 400 + 1150)), OSM_COM_GLAZE))  # shopfront
    for x in (-3950, -900, 2150):
        p.append((box(90, 120, 2300, (x, 4060, 400 + 1150)), OSM_COM_FASCIA)) # mullions
    p.append((box(1100, 120, 2300, (4800, 4050, 1150)), OSM_COM_GLAZE))       # glazed door
    p.append((box(11200, 150, 550, (0, 4100, 3075)), OSM_COM_FASCIA))         # fascia band
    p.append((box(9000, 140, 320, (0, 4130, 3075)), PUB_SIGN))                # sign
    p.append((box(1000, 200, 2100, (-4000, -4090, 1050)), OSM_HOUSE_DOOR))    # back door
    p.append((box(1800, 1200, 700, (2500, -1500, 4700)), OSM_IND_ROOF_RIB))   # roof unit
    return p

def d_osm_commercial_small_one():
    return "d-osm", "12200 x 8200 x 5050mm (OSM commercial small, one storey)", _one_storey_shop()

def d_osm_commercial_small_one_twin():
    """Two one-storey shops under one parapet: two shopfronts on risers, a
    pilaster between them, each its own sign (one in the fascia colour)."""
    p = [(box(12000, 8000, 3900, (0, 0, 1950)), OSM_COM_WALL)]
    p.append((box(12200, 8200, 450, (0, 0, 4125)), OSM_COM_FASCIA))            # parapet cap
    p.append((box(500, 260, 3900, (0, 4130, 1950)), OSM_COM_FASCIA))            # middle pilaster
    for sx, sign in ((-1, PUB_SIGN), (1, OSM_RES_TRIM)):
        x = sx * 3000
        p.append((box(5200, 140, 400, (x, 4070, 200)), OSM_COM_FASCIA))         # stall riser
        p.append((box(3700, 80, 2300, (x - sx * 700, 4040, 1550)), OSM_COM_GLAZE))   # shopfront
        p.append((box(1000, 120, 2300, (x + sx * 1800, 4050, 1150)), OSM_COM_GLAZE)) # door
        p.append((box(5300, 150, 550, (x, 4100, 3075)), OSM_COM_FASCIA))        # fascia
        p.append((box(4200, 140, 320, (x, 4130, 3075)), sign))                  # sign
    p.append((box(1000, 200, 2100, (-4000, -4090, 1050)), OSM_HOUSE_DOOR))
    p.append((box(1800, 1200, 700, (-2500, -1500, 4700)), OSM_IND_ROOF_RIB))
    return "d-osm", "12200 x 8200 x 5050mm (OSM commercial small, one storey, two shops)", p

def d_osm_commercial_small_one_parapet():
    """The one-storey shop with a stepped parapet over its front and a raised
    name panel in the middle, as Main Street's shops of the 1920s."""
    p = _one_storey_shop()
    p.append((box(12200, 300, 900, (0, 4150, 4800)), OSM_COM_WALL))          # front parapet, raised
    p.append((box(5000, 300, 800, (0, 4150, 5650)), OSM_COM_WALL))           # stepped middle
    p.append((box(5200, 340, 120, (0, 4160, 6110)), OSM_COM_FASCIA))         # its coping
    p.append((box(12400, 340, 120, (0, 4160, 5300)), OSM_COM_FASCIA))        # coping
    p.append((box(3600, 120, 500, (0, 4320, 5600)), PUB_SIGN))               # name panel
    return "d-osm", "12400 x 8400 x 6170mm (OSM commercial small, one storey, stepped parapet)", p

def d_osm_commercial_small_one_awning():
    """The one-storey shop under a canvas awning out over its front."""
    p = _one_storey_shop()
    p.append((cq.Workplane("YZ").polyline([(4040, 2750), (5240, 2300), (5240, 2210), (4040, 2660)]).close()
              .extrude(11000).val().translate((-5500, 0, 0)), PUB_SIGN))     # awning
    p.append((box(11000, 30, 300, (0, 5240, 2110)), PUB_SIGN))               # valance
    return "d-osm", "12200 x 9300 x 5050mm (OSM commercial small, one storey, awning)", p

# `shop-fronts` — two more fronts for the small shop.
def _small_shop_shell():
    return [(box(12000, 8000, 5500, (0, 0, 2750)), OSM_COM_WALL)]

def d_osm_commercial_small_twin():
    """Two shopfronts on stall risers with a street door between them, two
    signs in their own colours, and four windows upstairs under a dentil
    course and a parapet."""
    p = _small_shop_shell()
    p.append((box(12200, 8200, 600, (0, 0, 5800)), OSM_COM_FASCIA))            # parapet
    for sx in (-1, 1):
        x = sx * 3150
        p.append((box(4900, 140, 450, (x, 4070, 225)), OSM_COM_FASCIA))         # stall riser
        p.append((box(4700, 80, 2150, (x, 4040, 450 + 1075)), OSM_COM_GLAZE))   # shopfront
        p.append((box(80, 120, 2150, (x, 4060, 450 + 1075)), OSM_COM_FASCIA))   # mullion
        p.append((box(5000, 150, 450, (x, 4100, 2850)), OSM_COM_FASCIA))        # fascia
        p.append((box(4500, 140, 260, (x, 4120, 2850)), PUB_SIGN if sx < 0 else OSM_CH_SPIRE))  # sign
    p.append((box(1100, 60, 2300, (0, 4030, 1150)), OSM_HOUSE_DOOR))            # street door
    p.append((box(1100, 80, 350, (0, 4040, 2500)), OSM_COM_GLAZE))              # transom
    for xo in (-5850, -600, 600, 5850):
        p.append((box(300, 180, 3100, (xo, 4090, 1550)), OSM_COM_FASCIA))       # pilasters
    for xo in (-4500, -1500, 1500, 4500):
        p.append((box(950, 80, 1300, (xo, 4040, 4250)), OSM_COM_GLAZE))         # upstairs windows
        p.append((box(1150, 160, 110, (xo, 4080, 3550)), OSM_COM_FASCIA))       # sill
    for xo in range(-5700, 5701, 600):
        p.append((box(240, 160, 200, (xo, 4080, 5350)), OSM_COM_FASCIA))        # dentils
    return "d-osm", "12200 x 8200 x 6100mm (OSM commercial small, twin shopfront)", p

def d_osm_commercial_small_false_front():
    """A main-street false front: the parapet stepped up to a name panel
    over the middle, a shopfront either side of the door, two tall windows
    upstairs under hoods."""
    p = _small_shop_shell()
    p.append((box(12200, 8200, 600, (0, 0, 5800)), OSM_COM_FASCIA))            # parapet
    p.append((box(12000, 300, 600, (0, 3850, 6400)), OSM_COM_WALL))             # front raised
    p.append((box(8400, 300, 700, (0, 3850, 7050)), OSM_COM_WALL))              # first step
    p.append((box(4400, 300, 600, (0, 3850, 7700)), OSM_COM_WALL))              # crown
    for w, z in ((12200, 6700), (8600, 7400), (4600, 8000)):
        p.append((box(w, 420, 120, (0, 3850, z + 60)), OSM_COM_FASCIA))         # copings
    p.append((box(4000, 120, 900, (0, 4060, 6750)), PUB_SIGN))                  # name panel
    for sx in (-1, 1):
        p.append((box(4300, 80, 2300, (sx * 3450, 4040, 300 + 1150)), OSM_COM_GLAZE))  # shopfront
        p.append((box(4500, 140, 300, (sx * 3450, 4070, 150)), OSM_COM_FASCIA))        # riser
    p.append((box(1300, 60, 2300, (0, 4030, 1150)), OSM_HOUSE_DOOR))            # entry door
    p.append((box(1300, 80, 300, (0, 4040, 2500)), OSM_COM_GLAZE))              # transom
    p.append((box(11200, 150, 400, (0, 4100, 2800)), OSM_COM_FASCIA))           # fascia
    for xo in (-3000, 3000):
        p.append((box(1100, 80, 1700, (xo, 4040, 4250)), OSM_COM_GLAZE))        # tall windows
        p.append((box(1400, 200, 250, (xo, 4100, 5250)), OSM_COM_FASCIA))       # hood
        p.append((box(1250, 160, 100, (xo, 4080, 3350)), OSM_COM_FASCIA))       # sill
    return "d-osm", "12200 x 8200 x 8100mm (OSM commercial small, false front)", p


# `commercial-lofts` — the four-storey commercial block as a brick loft.
def d_osm_commercial_medium_loft():  # 20 x 14 x 14
    """The four-storey commercial block as an old warehouse loft: brick piers
    proud of the wall between five bays, a wide three-light window per bay
    and floor, a shopfront band on the ground floor under a fascia, and a
    stepped cornice; the wall's colour comes from the region."""
    w, d, wall = 20000, 14000, 13500
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    bays = (-8000, -4000, 0, 4000, 8000)
    for ys in (1, -1):
        for xo in (-10000, -6000, -2000, 2000, 6000, 10000):
            p.append((box(700, 320, wall - 400, (max(-9650, min(9650, xo)), ys * (d / 2 + 160), (wall - 400) / 2)), OSM_RES_WALL))  # piers
        for xo in bays:
            p.append((pane(xo, ys, 1600, 3000, 2600), OSM_COM_GLAZE))                    # shopfront
            for z in (4900, 7900, 10900):
                p.append((pane(xo, ys, z, 2800, 2100), OSM_COM_GLAZE))                   # three-light window
                for mx in (-470, 470):
                    p.append((box(90, 60, 2100, (xo + mx, ys * (d / 2 + 50), z)), FRAME_STL))  # mullions
                p.append((box(3100, 220, 140, (xo, ys * (d / 2 + 110), z - 1120)), OSM_RES_TRIM))  # sill
        p.append((box(w, 260, 600, (0, ys * (d / 2 + 130), 3300)), OSM_COM_FASCIA))     # shop fascia
    p.append((box(w + 500, d + 500, 350, (0, 0, wall - 100)), OSM_RES_TRIM))           # cornice
    p.append((box(w + 900, d + 900, 300, (0, 0, wall + 225)), OSM_RES_TRIM))           # its upper step
    p.append((box(w, d, 700, (0, 0, wall + 700)), OSM_RES_WALL))                       # parapet
    p.append((box(w + 200, d + 200, 120, (0, 0, wall + 1110)), OSM_RES_TRIM))          # coping
    return "d-osm", "20900 x 14900 x 14700mm (OSM commercial medium, brick loft)", p

d_osm_commercial_medium_loft = _with_facades(d_osm_commercial_medium_loft,
    facade_windows(20000, 14000, (4900, 7900, 10900), 1300, 1900, 2400, faces="s"))


# `house-porches` — a gabled entrance portico on the small homes.
def _porch(d, roof):
    """A portico in front of the door (front at +y, the wall `d` deep): a
    deck and a step, two posts and a beam, and a small gable roof with its
    pediment to the street."""
    y0, deep = d / 2, 1600
    return [
        (box(2800, deep, 200, (0, y0 + deep / 2, 100)), OSM_RES_TRIM),            # deck
        (box(1400, 400, 100, (0, y0 + deep + 200, 50)), OSM_RES_TRIM),            # step
        *[(box(150, 150, 2250, (xo, y0 + deep - 150, 200 + 1125)), OSM_RES_TRIM) for xo in (-1250, 1250)],  # posts
        (box(2800, 150, 200, (0, y0 + deep - 150, 2500)), OSM_RES_TRIM),          # beam
        (gable(3000, deep + 100, 2550, 3250, 0, y0 + (deep + 100) / 2), roof),    # roof
        (gable(2500, 30, 2600, 3150, 0, y0 + deep + 115), OSM_RES_TRIM),          # pediment
    ]

def d_osm_residential_small_porch():
    _, _, p = d_osm_residential_small()
    return "d-osm", "8000 x 9000 x 6000mm (OSM residential small, porch)", p + _porch(7000, OSM_RES_ROOF)

def d_osm_residential_small_hip_porch():
    _, _, p = d_osm_residential_small_hip()
    return "d-osm", "8300 x 9150 x 6900mm (OSM residential small, hip roof, porch)", p + _porch(7000, OSM_RES_ROOF)

def d_osm_residential_small_gambrel_porch():
    _, _, p = d_osm_residential_small_gambrel()
    return "d-osm", "8000 x 9075 x 6900mm (OSM residential small, gambrel roof, porch)", p + _porch(7000, OSM_RES_ROOF)

def d_osm_residential_small_steep_porch():
    _, _, p = d_osm_residential_small_steep()
    return "d-osm", "8000 x 9075 x 8400mm (OSM residential small, steep roof, porch)", p + _porch(7000, OSM_RES_ROOF)

def d_osm_house_small_porch():
    _, _, p = d_osm_house_small()
    return "d-osm", "7000 x 8000 x 5000mm (OSM house small, porch)", p + _porch(6000, OSM_HOUSE_ROOF)

def d_osm_house_small_hip_porch():
    _, _, p = d_osm_house_small_hip()
    return "d-osm", "7300 x 8150 x 5900mm (OSM house small, hip roof, porch)", p + _porch(6000, OSM_HOUSE_ROOF)

def d_osm_house_small_gambrel_porch():
    _, _, p = d_osm_house_small_gambrel()
    return "d-osm", "7000 x 8075 x 5900mm (OSM house small, gambrel roof, porch)", p + _porch(6000, OSM_HOUSE_ROOF)

def d_osm_house_small_steep_porch():
    _, _, p = d_osm_house_small_steep()
    return "d-osm", "7000 x 8075 x 7100mm (OSM house small, steep roof, porch)", p + _porch(6000, OSM_HOUSE_ROOF)


# `masonry-commercial` — the eight-storey commercial block in masonry too.
def d_osm_commercial_large_masonry():  # 25 x 18 x 28
    """The eight-storey commercial block as the inter-war city builds it: a
    masonry wall with punched windows front and back, a tall glazed ground
    floor between piers under a string course, a cornice and a parapet, the
    plant on the roof; the walls' colour comes from the region."""
    w, d, wall = 25000, 18000, 27000
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    for ys in (1, -1):
        for xo in (-9000, -3000, 3000, 9000):
            p.append((pane(xo, ys, 2000, 5000, 3200), OSM_COM_GLAZE))                  # ground-floor glass
        for i in range(1, 8):
            for xo in range(-10000, 10001, 2500):
                p.append((pane(xo, ys, 1800 + i * 3200 + 300, 1300, 2000), OSM_COM_GLAZE))
        p.append((box(w + 200, 200, 400, (0, ys * (d / 2 + 100), 4200)), OSM_RES_TRIM))  # string course
    p.append((box(w + 700, d + 700, 600, (0, 0, wall - 200)), OSM_RES_TRIM))          # cornice
    p.append((box(w, d, 1000, (0, 0, wall + 600)), OSM_RES_WALL))                      # parapet
    p.append((box(w + 200, d + 200, 150, (0, 0, wall + 1175)), OSM_RES_TRIM))         # coping
    p.append((box(12000, 8000, 2200, (0, 0, wall + 1100 + 1100)), FRAME_STL))        # roof plant
    return "d-osm", "25700 x 18700 x 30300mm (OSM commercial large, masonry)", p

d_osm_commercial_large_masonry = _with_facades(d_osm_commercial_large_masonry,
    facade_windows(25000, 18000, [1800 + i * 3200 + 300 for i in range(1, 8)], 1300, 2000, 2500, faces="s"))


# `house-shops` — the three-storey block with a shop on its ground floor.
def _house_shop():
    """A shopfront each side of the door, over the ground-floor windows, on a
    stall riser, and a sign band across the front above them."""
    p = []
    for xo in (-3500, 3500):
        p.append((box(4600, 60, 2600, (xo, 5110, 1650)), OSM_COM_GLAZE))           # shop window
        p.append((box(4800, 160, 350, (xo, 5110, 175)), OSM_COM_FASCIA))           # stall riser
        for mx in (-2350, 2350):
            p.append((box(150, 180, 2950, (xo + mx, 5120, 1475)), OSM_COM_FASCIA)) # pilaster
    p.append((box(14200, 300, 600, (0, 5160, 3250)), OSM_COM_FASCIA))              # sign band
    return p

def d_osm_residential_medium_shop():
    _, _, p = d_osm_residential_medium()
    return "d-osm", "14000 x 10320 x 13000mm (OSM residential medium, shop)", p + _house_shop()

def d_osm_residential_medium_gable_shop():
    _, _, p = d_osm_residential_medium_gable()
    return "d-osm", "14600 x 10600 x 14900mm (OSM residential medium, gable roof, shop)", p + _house_shop()

def d_osm_residential_medium_mansard_shop():
    _, _, p = d_osm_residential_medium_mansard()
    return "d-osm", "14200 x 10450 x 14300mm (OSM residential medium, mansard roof, shop)", p + _house_shop()


# `house-shops` on the seven-storey perimeter block's ground floor.
def _block_shop():
    """Shop windows each side of the block's entrance (front at +y = 7000),
    over its ground-floor windows, between pilasters on a stall riser, and a
    sign band under the first floor band."""
    p = []
    for sx in (-1, 1):
        p.append((box(6800, 60, 2400, (sx * 4850, 7140, 1500)), OSM_COM_GLAZE))        # shop window
        p.append((box(7000, 160, 300, (sx * 4850, 7140, 150)), OSM_COM_FASCIA))        # stall riser
        for xo in (1350, 4850, 8350):
            p.append((box(180, 200, 2850, (sx * xo, 7150, 1425)), OSM_COM_FASCIA))     # pilaster
    p.append((box(18200, 300, 500, (0, 7200, 2950)), OSM_COM_FASCIA))                  # sign band
    return p

def d_osm_residential_large_hip_shop():
    _, _, p = d_osm_residential_large_hip()
    return "d-osm", "18800 x 14800 x 28600mm (OSM residential large, hipped roof, shops)", p + _block_shop()

def d_osm_residential_large_mansard_shop():
    _, _, p = d_osm_residential_large_mansard()
    return "d-osm", "18200 x 14450 x 29200mm (OSM residential large, mansard roof, shops)", p + _block_shop()

# `block-shops` — the flat seven-storey blocks with the same shops.
def d_osm_residential_large_shop():
    _, _, p = d_osm_residential_large()
    return "d-osm", "18200 x 14400 x 25000mm (OSM residential large, shops)", p + _block_shop()

def d_osm_residential_large_balconies_shop():
    _, _, p = d_osm_residential_large_balconies()
    return "d-osm", "18400 x 16600 x 24600mm (OSM residential large, balconies, shops)", p + _block_shop()

# `house-shops` on `storey-fit`'s two-storey houses (the same front, the door between).
def d_osm_residential_medium_low_shop():
    _, _, p = d_osm_residential_medium_low()
    return "d-osm", "14800 x 10800 x 9950mm (OSM residential medium, two storeys, shop)", p + _house_shop()

def d_osm_residential_medium_gable_low_shop():
    _, _, p = d_osm_residential_medium_gable_low()
    return "d-osm", "14600 x 10600 x 11700mm (OSM residential medium, gable roof, two storeys, shop)", p + _house_shop()

def d_osm_residential_medium_mansard_low_shop():
    _, _, p = d_osm_residential_medium_mansard_low()
    return "d-osm", "14200 x 10450 x 11100mm (OSM residential medium, mansard roof, two storeys, shop)", p + _house_shop()


# `house-shutters` — a pair of shutters beside each front window of the small homes.
def _shutters(d, win_x):
    """Two boards beside each of the two front windows (front at +y, the wall
    `d` deep, the windows at +-`win_x`, 900 wide, centred 2 m up)."""
    return [(box(420, 50, 1250, (sx * win_x + side * 690, d / 2 + 45, 2000)), OSM_HOUSE_DOOR)
            for sx in (-1, 1) for side in (-1, 1)]

def d_osm_residential_small_shutters():
    _, _, p = d_osm_residential_small()
    return "d-osm", "8000 x 7000 x 6000mm (OSM residential small, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_hip_shutters():
    _, _, p = d_osm_residential_small_hip()
    return "d-osm", "8300 x 7300 x 6900mm (OSM residential small, hip roof, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_low_shutters():
    _, _, p = d_osm_residential_small_low()
    return "d-osm", "9200 x 8200 x 4800mm (OSM residential small, low roof, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_gambrel_shutters():
    _, _, p = d_osm_residential_small_gambrel()
    return "d-osm", "8000 x 7150 x 6900mm (OSM residential small, gambrel roof, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_steep_shutters():
    _, _, p = d_osm_residential_small_steep()
    return "d-osm", "8000 x 7150 x 8400mm (OSM residential small, steep roof, shutters)", p + _shutters(7000, 2600)

def d_osm_house_small_shutters():
    _, _, p = d_osm_house_small()
    return "d-osm", "7000 x 6000 x 5000mm (OSM house small, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_hip_shutters():
    _, _, p = d_osm_house_small_hip()
    return "d-osm", "7300 x 6300 x 5900mm (OSM house small, hip roof, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_low_shutters():
    _, _, p = d_osm_house_small_low()
    return "d-osm", "8200 x 7200 x 4100mm (OSM house small, low roof, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_gambrel_shutters():
    _, _, p = d_osm_house_small_gambrel()
    return "d-osm", "7000 x 6150 x 5900mm (OSM house small, gambrel roof, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_steep_shutters():
    _, _, p = d_osm_house_small_steep()
    return "d-osm", "7000 x 6150 x 7100mm (OSM house small, steep roof, shutters)", p + _shutters(6000, 2200)


# `porch-shutters` — the small homes' portico and shutters together.
def d_osm_residential_small_porch_shutters():
    _, _, p = d_osm_residential_small_porch()
    return "d-osm", "8000 x 9000 x 6000mm (OSM residential small, porch, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_hip_porch_shutters():
    _, _, p = d_osm_residential_small_hip_porch()
    return "d-osm", "8300 x 9150 x 6900mm (OSM residential small, hip roof, porch, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_gambrel_porch_shutters():
    _, _, p = d_osm_residential_small_gambrel_porch()
    return "d-osm", "8000 x 9075 x 6900mm (OSM residential small, gambrel roof, porch, shutters)", p + _shutters(7000, 2600)

def d_osm_residential_small_steep_porch_shutters():
    _, _, p = d_osm_residential_small_steep_porch()
    return "d-osm", "8000 x 9075 x 8400mm (OSM residential small, steep roof, porch, shutters)", p + _shutters(7000, 2600)

def d_osm_house_small_porch_shutters():
    _, _, p = d_osm_house_small_porch()
    return "d-osm", "7000 x 8000 x 5000mm (OSM house small, porch, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_hip_porch_shutters():
    _, _, p = d_osm_house_small_hip_porch()
    return "d-osm", "7300 x 8150 x 5900mm (OSM house small, hip roof, porch, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_gambrel_porch_shutters():
    _, _, p = d_osm_house_small_gambrel_porch()
    return "d-osm", "7000 x 8075 x 5900mm (OSM house small, gambrel roof, porch, shutters)", p + _shutters(6000, 2200)

def d_osm_house_small_steep_porch_shutters():
    _, _, p = d_osm_house_small_steep_porch()
    return "d-osm", "7000 x 8075 x 7100mm (OSM house small, steep roof, porch, shutters)", p + _shutters(6000, 2200)


# `industrial-variants` — a sawtooth workshop and a brick warehouse.
def _tooth(w, y0, depth, z0, h):
    """One sawtooth: the slope rising from y0 to y0+depth, its vertical
    face at y0+depth (toward the front, +y), across the width `w`."""
    prof = (cq.Workplane("YZ").moveTo(y0, z0).lineTo(y0 + depth, z0)
            .lineTo(y0 + depth, z0 + h).close().extrude(w / 2, both=True))
    return prof.val()

def d_osm_industrial_small_sawtooth():  # 15 x 10 x 5
    """The small shed as a workshop under three north-light teeth, their
    glazed faces to the front, over the same clad walls and roller door."""
    w, d, wall, rise = 15000, 10000, 3500, 1500
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_IND_WALL)]
    n = 3
    t = d / n
    for i in range(n):
        y0 = -d / 2 + i * t
        p.append((_tooth(w, y0, t, wall, rise), OSM_IND_ROOF))
        pts = [(-w / 2 + 300, y0 + t + 20, wall + 150), (w / 2 - 300, y0 + t + 20, wall + 150),
               (w / 2 - 300, y0 + t + 20, wall + rise - 150), (-w / 2 + 300, y0 + t + 20, wall + rise - 150)]
        p.append((_pane(pts[::-1]), OSM_COM_GLAZE))                                   # the north light
    for xo in (-5000, 0, 5000):
        p.append((box(200, d + 100, wall, (xo, 0, wall / 2)), OSM_IND_ROOF_RIB))     # wall rib
    p.append((box(3600, 200, 2600, (0, d / 2 + 60, 1300)), OSM_IND_ROOF_RIB))        # roller door
    for xo in (-5500, 5500):
        p.append((box(1600, 80, 1200, (xo, d / 2 + 80, 2200)), OSM_COM_GLAZE))
    return "d-osm", "15000 x 10000 x 5000mm (OSM industrial small, sawtooth roof)", p

d_osm_industrial_small_sawtooth = _with_facades(d_osm_industrial_small_sawtooth,
    facade_windows(15000, 10000, (2200,), 1600, 1200, 0, faces="b", xs=(-2500, 2500)))

def d_osm_industrial_medium_warehouse():  # 30 x 15 x 12
    """The medium hall as a brick riverside warehouse: loading doors stacked
    up the front gable under a hoist beam, punched windows in two rows, a
    roof of slate."""
    w, d, wall, ridge = 30000, 15000, 8000, 12000
    p = [(box(w, d, wall, (0, 0, wall / 2)), MILL_BRK)]
    p.append((gable(w, d, wall, ridge, 0, 0, 0), OSM_HOUSE_ROOF))
    p += _gable_skin(w, d, wall, ridge - wall, MILL_BRK)
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    for ys in (1, -1):
        for xo in range(-12000, 12001, 3000):
            if ys == 1 and abs(xo) < 2000:
                continue
            for z in (2600, 5700):
                p.append((pane(xo, ys, z, 1300, 1900), OSM_COM_GLAZE))
        p.append((pane(0, ys, 9600, 1200, 1200), OSM_COM_GLAZE))                     # the gable's oculus
    for z in (1300, 4300, 7000):
        p.append((box(1800, 160, 2200 if z > 1300 else 2600, (0, d / 2 + 60, z)), OSM_IND_ROOF_RIB))   # loading doors, steel grey against the brick
    p.append((box(300, 1400, 300, (0, d / 2 + 700, 10400)), OSM_HOUSE_DOOR))            # hoist beam
    p.append((box(w + 200, 300, 400, (0, d / 2 + 100, 200)), OSM_IND_ROOF_RIB))         # plinth course
    return "d-osm", "30000 x 15000 x 12000mm (OSM industrial medium, brick warehouse)", p


# `half-timber` — the gabled three-storey block framed in oak above the ground floor.
OAK = OSM_HOUSE_DOOR   # the door's dark brown, already in the kit's palette

def _beam_y(x0, z0, x1, z1, y, width=180, proud=60):
    """A timber on a wall facing +-y (its face at `y`), from (x0, z0) to
    (x1, z1) in the wall's plane: a flat box, turned for a brace."""
    L = math.hypot(x1 - x0, z1 - z0)
    ang = math.degrees(math.atan2(z1 - z0, x1 - x0))
    b = cq.Workplane("XY").box(L + width, proud, width).val().rotate((0, 0, 0), (0, 1, 0), -ang)
    return b.translate(((x0 + x1) / 2, y, (z0 + z1) / 2))

def _half_timber(w=14000, d=10000, wall=10000, base=3800, storeys=((3800, 7000, 4700), (7000, 10000, 7900)), win_w=900):
    # The rails at the sill, each storey line and the eave.
    """Oak frame over the upper storeys, front and back: rails at the sill,
    storey and eave and under each row of windows, posts through both
    storeys at the corners, the middle and between the window pairs, and
    K-braces beside the outer windows; rails round the gable ends. Lean,
    as it casts shadows the whole route (about 40 timbers)."""
    out = []
    for ys in (1, -1):
        y = ys * (d / 2 + 30)
        for z in [base] + [z1 for _, z1, _ in storeys[:-1]] + [wall - 90]:
            out.append((box(w + 60, 60, 180, (0, y, z)), OAK))                            # sill, storey and eave rails
        for _, _, sill in storeys:
            out.append((box(w, 60, 160, (0, y, sill - 120)), OAK))                         # rail under the windows
        for x in (-w / 2 + 90, -3350, 0, 3350, w / 2 - 90):
            out.append((box(180, 60, wall - base, (x, y, (base + wall) / 2)), OAK))        # posts through both storeys
        for z0, z1, _ in storeys:
            for sx in (-1, 1):                                                             # K-braces between the window pairs
                out.append((_beam_y(sx * (1700 + win_w / 2 + 150), z0 + 100, sx * 3350, z1 - 100, y), OAK))
                out.append((_beam_y(sx * (5000 - win_w / 2 - 150), z0 + 100, sx * 3350, z1 - 100, y), OAK))
    for sx in (-1, 1):
        x = sx * (w / 2 + 30)
        for z in [base] + [z1 for _, z1, _ in storeys[:-1]] + [wall - 90]:
            out.append((box(60, d + 60, 180, (x, 0, z)), OAK))
    return out

def _timber_bays(parts, zs=(5400, 8600), d=10000, xs=(-5000, -1700, 1700, 5000)):
    """The framed storeys' windows in the frame's four bays, front and back:
    its posts run up the middle and between the bays, where the fifth front
    bay and the facade build's closer back windows would stand."""
    def off_bay(c, bb):
        return (any(abs(c.z - z) < 1 for z in zs) and abs(abs(c.y) - d / 2) < 300 and bb.xlen > bb.ylen
                and not any(abs(c.x - x) < 1 for x in xs))
    p = _drop_glass(parts, off_bay)
    if FACADES:   # the back's windows, which the facade build spaced closer, in the bays
        p += facade_windows(14000, d, zs, 900, 1400, 0, faces="b", xs=xs)
    return p

def d_osm_residential_medium_gable_timber():
    """The gabled three-storey block with its upper storeys framed in oak
    over cream infill; the ground floor keeps the region's wall."""
    _, _, p = d_osm_residential_medium_gable()
    p = _timber_bays(p, zs=(5400, 8600))
    p = [(o, OSM_RES_TRIM if c == OSM_RES_WALL else c) for o, c in p]                    # cream infill, the gables too
    p.append((box(14020, 10020, 3800, (0, 0, 1900)), OSM_RES_WALL))                     # the ground floor in the region's wall
    return "d-osm", "14600 x 10600 x 14900mm (OSM residential medium, gable roof, half-timbered)", p + _half_timber()

def d_osm_residential_medium_gable_low_timber():
    """The two-storey gabled block with its upper storey framed in oak."""
    _, _, p = d_osm_residential_medium_gable_low()
    p = _timber_bays(p, zs=(5400,))
    p = [(o, OSM_RES_TRIM if c == OSM_RES_WALL else c) for o, c in p]
    p.append((box(14020, 10020, 3800, (0, 0, 1900)), OSM_RES_WALL))
    return "d-osm", "14600 x 10600 x 11700mm (OSM residential medium, gable roof, two storeys, half-timbered)", p + _half_timber(wall=6800, storeys=((3800, 6800, 4700),))


# `triple-deckers` — New England's stacked front porches.
def _decker_porches(wall, floors, d=10000, pw=7000, pd=1800):
    """A stack of open porches across the front (+y) of a block `wall`
    high: a deck at each height in `floors`, an open handrail round it,
    four posts up to the next deck and a flat porch roof at the eave. White."""
    out = []
    y0 = d / 2 + pd / 2
    tops = list(floors[1:]) + [wall - 550]
    for z, top in zip(floors, tops):
        out.append((box(pw, pd, 200, (0, y0, z)), OSM_RES_TRIM))                              # deck
        # Open rails (a handrail, the porch's shadow behind it), so it reads as a porch, not a band.
        out.append((box(pw, 120, 140, (0, d / 2 + pd - 60, z + 1000)), OSM_RES_TRIM))         # front handrail
        for sx in (-1, 1):
            out.append((box(120, pd, 140, (sx * (pw / 2 - 60), y0, z + 1000)), OSM_RES_TRIM))  # side handrails
        for x in (-pw / 2 + 130, -pw / 6, pw / 6, pw / 2 - 130):
            out.append((box(260, 260, top - z, (x, d / 2 + pd - 130, (z + top) / 2)), OSM_RES_TRIM))   # posts
    out.append((box(pw + 300, pd + 300, 200, (0, y0 + 150, wall - 450)), OSM_RES_TRIM))       # porch roof, under the eave
    return out

def d_osm_residential_medium_decker():
    _, _, p = d_osm_residential_medium()
    return "d-osm", "14000 x 12100 x 13000mm (OSM residential medium, decker)", p + _decker_porches(10000, (600, 3800, 7000))

def d_osm_residential_medium_gable_decker():
    _, _, p = d_osm_residential_medium_gable()
    return "d-osm", "14600 x 12400 x 14900mm (OSM residential medium, gable roof, decker)", p + _decker_porches(10000, (600, 3800, 7000))

def d_osm_residential_medium_low_decker():
    _, _, p = d_osm_residential_medium_low()
    return "d-osm", "14800 x 12500 x 9950mm (OSM residential medium, two storeys, decker)", p + _decker_porches(6800, (600, 3800))

def d_osm_residential_medium_gable_low_decker():
    _, _, p = d_osm_residential_medium_gable_low()
    return "d-osm", "14600 x 12400 x 11700mm (OSM residential medium, gable roof, two storeys, decker)", p + _decker_porches(6800, (600, 3800))

def d_osm_residential_medium_timber():
    """The hipped three-storey block with its upper storeys framed in oak."""
    _, _, p = d_osm_residential_medium()
    p = _timber_bays(p, zs=(5400, 8600))
    p = [(o, OSM_RES_TRIM if c == OSM_RES_WALL else c) for o, c in p]
    p.append((box(14020, 10020, 3800, (0, 0, 1900)), OSM_RES_WALL))
    return "d-osm", "14000 x 10000 x 13000mm (OSM residential medium, half-timbered)", p + _half_timber()

def d_osm_residential_medium_low_timber():
    """The hipped two-storey block with its upper storey framed in oak."""
    _, _, p = d_osm_residential_medium_low()
    p = _timber_bays(p, zs=(5400,))
    p = [(o, OSM_RES_TRIM if c == OSM_RES_WALL else c) for o, c in p]
    p.append((box(14020, 10020, 3800, (0, 0, 1900)), OSM_RES_WALL))
    return "d-osm", "14800 x 10800 x 9950mm (OSM residential medium, two storeys, half-timbered)", p + _half_timber(wall=6800, storeys=((3800, 6800, 4700),))


# `corner-turrets` — the Gründerzeit corner turret on the seven-storey block.
def _octagon(r, z0, h, cx, cy):
    """An eight-sided prism of circumradius `r`, flat faces to the axes."""
    return (cq.Workplane("XY").polygon(8, 2 * r).extrude(h).val()
            .rotate((0, 0, 0), (0, 0, 1), 22.5).translate((cx, cy, z0)))

def _turret(w=18000, d=14000, wall=24000, glass=True):
    """An octagonal bay on the front-right corner (+x, +y) from the second
    floor up 3 m past the eave, a cornice, an eight-sided spire; panes on its
    three outer faces each floor."""
    r, cx, cy = 2300, w / 2 - 1200, d / 2 - 1200   # about half its width into the corner
    z0, top = 1800 + 3200, wall + 3000
    p = [(_octagon(r, z0, top - z0, cx, cy), OSM_RES_WALL)]
    p.append((_octagon(r + 250, top, 350, cx, cy), OSM_RES_TRIM))                         # cornice
    p.append((_octagon(r, z0 - 500, 500, cx, cy), OSM_RES_TRIM))                          # corbel
    spire = (cq.Workplane("XY").polygon(8, 2 * (r + 150)).workplane(offset=5500).polygon(8, 200)
             .loft(ruled=True).val().rotate((0, 0, 0), (0, 0, 1), 22.5).translate((cx, cy, top + 350)))
    p.append((spire, OSM_RES_ROOF))
    if glass:
        a = r * math.cos(math.radians(22.5)) + 40                                         # the apothem, panes 40 mm proud
        for k in range(8):
            ang = math.radians(45 * k)
            nx, ny = math.cos(ang), math.sin(ang)
            if nx < -0.1 or ny < -0.1:
                continue                                                                  # only the faces that look out
            for zc in [1800 + i * 3200 for i in range(1, 7)] + [wall + 1500]:   # each floor, and one over the eave
                px, py = cx + nx * a, cy + ny * a
                tx, ty = -ny * 450, nx * 450
                pts = [(px - tx, py - ty, zc - 800), (px + tx, py + ty, zc - 800), (px + tx, py + ty, zc + 800), (px - tx, py - ty, zc + 800)]
                p.append((_pane(pts), OSM_COM_GLAZE))
    return p

def d_osm_residential_large_hip_turret():
    _, _, p = d_osm_residential_large_hip()
    return "d-osm", "18800 x 14800 x 32850mm (OSM residential large, hipped roof, corner turret)", p + _turret()

def d_osm_residential_large_mansard_turret():
    _, _, p = d_osm_residential_large_mansard()
    return "d-osm", "18200 x 14450 x 32850mm (OSM residential large, mansard roof, corner turret)", p + _turret()

# `iron-balconies` — wrought iron up the pitched block's street front.
def _ironwork(rails=True, singles=True):
    """Balconies on the seven-storey block's street front (+y, the wall at
    y = 7000; window columns at x = -7000 + 2300k, storey i's windows centred
    at 1800 + 3200i): one across the three middle columns of the piano nobile
    (storey 1), single ones over the second column from each end on storeys 2
    and 3, and one over the middle on storey 4. Each is a stone slab 1 m deep
    on two corbels behind an iron railing (a top rail, a bottom rail and
    balusters every half metre); from afar (`rails` False) the slab and a
    railing's silhouette, no corbels. Between bays (`singles` False) only
    the long one and the one over the middle: the bays take the outer
    columns."""
    y0, depth = 7000, 1000
    yf = y0 + depth
    p = []
    def balcony(xc, width, storey):
        zd = 3200 * storey + 300
        p.append((box(width, depth, 180, (xc, y0 + depth / 2, zd - 90)), OSM_RES_TRIM))
        if not rails:
            p.append((box(width, 40, 1000, (xc, yf - 20, zd + 500)), OSM_IND_ROOF_RIB))
            return
        for sx in (-1, 1):
            p.append((box(220, 800, 350, (xc + sx * (width / 2 - 300), y0 + 400, zd - 355)), OSM_RES_TRIM))
        p.append((box(width, 50, 60, (xc, yf - 25, zd + 1000)), OSM_IND_ROOF_RIB))     # top rail
        p.append((box(width, 40, 40, (xc, yf - 25, zd + 120)), OSM_IND_ROOF_RIB))      # bottom rail
        for sx in (-1, 1):
            p.append((box(50, depth, 60, (xc + sx * (width / 2 - 25), y0 + depth / 2, zd + 1000)), OSM_IND_ROOF_RIB))
            p.append((box(30, 30, 1000, (xc + sx * (width / 2 - 25), y0 + depth / 2, zd + 500)), OSM_IND_ROOF_RIB))
        n = max(2, int(width // 500))
        for k in range(n + 1):
            x = xc - width / 2 + 25 + k * (width - 50) / n
            p.append((box(25, 25, 900, (x, yf - 25, zd + 560)), OSM_IND_ROOF_RIB))
    balcony(-100, 6000 if singles else 5200, 1)
    if singles:
        for storey in (2, 3):
            for xc in (-4700, 4500):
                balcony(xc, 1600, storey)
    balcony(-100, 1600, 4)
    return p

def d_osm_residential_large_hip_ironwork():
    _, _, p = d_osm_residential_large_hip()
    return "d-osm", "18800 x 15400 x 28600mm (OSM residential large, hipped roof, iron balconies)", p + _ironwork()

def d_osm_residential_large_mansard_ironwork():
    _, _, p = d_osm_residential_large_mansard()
    return "d-osm", "18200 x 15225 x 29200mm (OSM residential large, mansard roof, iron balconies)", p + _ironwork()

def d_osm_residential_large_hip_ironwork_lod1():
    _, _, p = d_osm_residential_large_hip_lod1()
    return "d-osm", "18800 x 15400 x 28600mm (OSM residential large, hipped roof, iron balconies, LOD1)", p + _ironwork(rails=False)

def d_osm_residential_large_mansard_ironwork_lod1():
    _, _, p = d_osm_residential_large_mansard_lod1()
    return "d-osm", "18200 x 15225 x 29200mm (OSM residential large, mansard roof, iron balconies, LOD1)", p + _ironwork(rails=False)

def d_osm_residential_large_hip_oriel_ironwork():
    _, _, p = d_osm_residential_large_hip_oriel()
    return "d-osm", "18800 x 15950 x 28600mm (OSM residential large, hipped roof, oriels, iron balconies)", p + _ironwork(singles=False)

def d_osm_residential_large_mansard_oriel_ironwork():
    _, _, p = d_osm_residential_large_mansard_oriel()
    return "d-osm", "18200 x 15950 x 29200mm (OSM residential large, mansard roof, oriels, iron balconies)", p + _ironwork(singles=False)

def d_osm_residential_large_hip_oriel_ironwork_lod1():
    _, _, p = d_osm_residential_large_hip_oriel_lod1()
    return "d-osm", "18800 x 15950 x 28600mm (OSM residential large, hipped roof, oriels, iron balconies, LOD1)", p + _ironwork(rails=False, singles=False)

def d_osm_residential_large_mansard_oriel_ironwork_lod1():
    _, _, p = d_osm_residential_large_mansard_oriel_lod1()
    return "d-osm", "18200 x 15950 x 29200mm (OSM residential large, mansard roof, oriels, iron balconies, LOD1)", p + _ironwork(rails=False, singles=False)

def d_osm_residential_large_hip_turret_lod1():
    _, _, p = d_osm_residential_large_hip_lod1()
    return "d-osm", "18800 x 14800 x 32850mm (OSM residential large, hipped roof, corner turret, LOD1)", p + _turret(glass=False)

def d_osm_residential_large_mansard_turret_lod1():
    _, _, p = d_osm_residential_large_mansard_lod1()
    return "d-osm", "18200 x 14450 x 32850mm (OSM residential large, mansard roof, corner turret, LOD1)", p + _turret(glass=False)


# `block-oriels` on the flat seven-storey block: Boston's bow fronts, a
# Back Bay or South End apartment block with bays up its street front.
def d_osm_residential_large_oriel():
    _, _, p = d_osm_residential_large()
    return "d-osm", "18400 x 15950 x 25000mm (OSM residential large, oriels)", p + _block_oriels(18000, 14000, 24000)

d_osm_residential_large_oriel = _with_facades(d_osm_residential_large_oriel,
    facade_windows(18000, 14000, [1800 + i * 3200 for i in range(7)], 1400, 1600, 2300, faces="s"))

def d_osm_residential_large_oriel_ironwork():
    _, _, p = d_osm_residential_large_oriel()
    return "d-osm", "18400 x 15950 x 25000mm (OSM residential large, oriels, iron balconies)", p + _ironwork(singles=False)

def d_osm_residential_large_oriel_ironwork_lod1():
    _, _, p = d_osm_residential_large_oriel_lod1()
    return "d-osm", "18400 x 15950 x 25000mm (OSM residential large, oriels, iron balconies, LOD1)", p + _ironwork(rails=False, singles=False)

def d_osm_residential_large_oriel_lod1():
    """From afar: the block's walls and cornice, the bays' prisms."""
    p = [(box(18000, 14000, 24000, (0, 0, 12000)), OSM_RES_WALL), (box(18400, 14400, 600, (0, 0, 24300)), OSM_RES_TRIM)]
    p += _lod1_panes(18000, 14000, *LARGE_WINDOW["flat"])
    return "d-osm", "18400 x 15950 x 25000mm (OSM residential large, oriels, LOD1)", p + _block_oriels_lod1(14000, 24000)


# `oriel-fronts` and `house-crossgables` on the hipped three-storey house
# (2026-12-28): Prague's commonest house family had only balconies, dormers,
# a shop and half-timber.
def d_osm_residential_medium_oriel():
    _, _, p = d_osm_residential_medium()
    return "d-osm", "14800 x 11550 x 13150mm (OSM residential medium, hipped roof, oriels)", p + _oriels(14000, 10000, 10000)

def d_osm_residential_medium_cross():
    _, _, p = d_osm_residential_medium()
    p = _drop_glass(p, lambda c, bb: _front_window(c, xs=(0,)))   # the cross gable's bays keep their middle, as on the others
    return "d-osm", "14800 x 11400 x 13450mm (OSM residential medium, hipped roof, cross-gable)", p + _cross_gable(14000, 10000, 10000, 3300)


# `rusticated-bases` — the Gründerzeit base on the plain three-storey house.
def _rustic(w=14000, d=10000, wall=10000):
    """The street front (+y) of the three-storey house dressed as a period
    town house: banded rustication on the ground floor's piers between the
    windows over a plinth, a cornice over the ground floor, quoins up the
    upper floors' corners, and a pediment over each first-floor window. All
    within 200 mm of the wall, inside the base model's bounds."""
    y0, p = d / 2, []
    def proud(x0, x1, z0, z1, out=50):
        return box(x1 - x0, out, z1 - z0, ((x0 + x1) / 2, y0 + out / 2, (z0 + z1) / 2))
    p.append((proud(-w / 2, w / 2, 0, 450, 80), OSM_RES_TRIM))                                  # plinth
    for x0, x1 in ((-w / 2, -5600), (-4400, -2300), (2300, 4400), (5600, w / 2)):           # the piers' courses
        for z in range(650, 3100, 420):
            p.append((proud(x0, x1, z, z + 300), OSM_RES_TRIM))
    p.append((proud(-w / 2, w / 2, 3150, 3600, 60), OSM_RES_TRIM))                              # lintel band
    p.append((proud(-w / 2 - 100, w / 2 + 100, 3600, 3850, 200), OSM_RES_TRIM))                 # cornice
    for sx in (-1, 1):                                                                      # quoins, long and short
        for i, z in enumerate(range(4100, wall - 300, 500)):
            lw = 900 if i % 2 == 0 else 550
            x1 = sx * w / 2
            p.append((proud(min(x1, x1 - sx * lw), max(x1, x1 - sx * lw), z, z + 380, 60), OSM_RES_TRIM))
    for xo in (-5000, -1700, 0, 1700, 5000):                                                # pediments, first floor
        zb = 5400 + 700 + 120
        p.append((proud(xo - 650, xo + 650, zb - 120, zb, 120), OSM_RES_TRIM))
        tri = (cq.Workplane("XZ").polyline([(xo - 700, zb), (xo + 700, zb), (xo, zb + 420)]).close()
               .extrude(-150).val().translate((0, y0, 0)))
        p.append((tri, OSM_RES_TRIM))
    return p

def d_osm_residential_medium_gable_rustic():
    _, _, p = d_osm_residential_medium_gable()
    return "d-osm", "14600 x 10600 x 14900mm (OSM residential medium, gable roof, rusticated base)", p + _rustic()

def d_osm_residential_medium_mansard_rustic():
    _, _, p = d_osm_residential_medium_mansard()
    return "d-osm", "14200 x 10450 x 14300mm (OSM residential medium, mansard roof, rusticated base)", p + _rustic()


# `fire-escapes` — the cast-iron fire escape on the back of the flat block.
def d_osm_fire_escape():
    """Against a wall at y = 0, standing out toward -y (the block's back):
    a landing with a railing at each floor of the seven-storey block from the
    second up (its floors 3.2 m apart from 0.8 m), a stair flight between
    each pair, turning back and forth, and a drop ladder from the lowest to
    the ground. Black iron, in the palette's darkest rib grey."""
    iron, p = OSM_IND_ROOF_RIB, []
    levels = [800 + 3200 * i for i in range(1, 7)]
    for z in levels:
        p.append((box(5200, 1150, 80, (0, -575, z)), iron))                       # the grating
        p.append((box(5200, 50, 50, (0, -1125, z + 950)), iron))                  # top rail
        p.append((box(5200, 30, 30, (0, -1125, z + 480)), iron))                  # mid rail
        for sx in (-1, 1):
            p.append((box(50, 1150, 50, (sx * 2575, -575, z + 950)), iron))       # end rails
        for x in (-2575, 0, 2575):
            p.append((box(50, 50, 950, (x, -1125, z + 475)), iron))               # posts
    for i in range(len(levels) - 1):                                             # the flights
        z0, z1 = levels[i], levels[i + 1]
        x0, x1 = (-1900, 1500) if i % 2 == 0 else (1900, -1500)
        run, rise = x1 - x0, z1 - z0
        length = (run * run + rise * rise) ** 0.5
        ang = math.degrees(math.atan2(rise, run))
        flight = (cq.Workplane("XY").box(length, 600, 100).val()
                  .rotate((0, 0, 0), (0, 1, 0), -ang).translate(((x0 + x1) / 2, -650, (z0 + z1) / 2)))
        p.append((flight, iron))
    for x in (2100, 2450):                                                        # drop ladder
        p.append((box(40, 40, levels[0], (x, -900, levels[0] / 2)), iron))
    for z in range(300, levels[0], 300):
        p.append((box(390, 30, 30, (2275, -900, z)), iron))
    return "d-osm", "5200 x 1150 x 20975mm (OSM fire escape)", p


# `courtyard-galleries` — the pavlač along the back of the central European town house.
def _pavlac(length, levels):
    """Against a wall at y = 0, standing out toward -y (the building's back):
    at each level a stone walkway 1.3 m deep along the wall on iron
    brackets, behind an iron railing (a top rail, a post every 2.6 m),
    and a downpipe from the ground at one end."""
    iron, stone, p = OSM_IND_ROOF_RIB, OSM_RES_TRIM, []
    n = max(2, round(length / 2600))
    for z in levels:
        p.append((box(length, 1300, 150, (0, -650, z)), stone))                    # walkway
        p.append((box(length, 50, 50, (0, -1270, z + 1000)), iron))                # top rail
        for sx in (-1, 1):
            p.append((box(50, 1300, 50, (sx * (length / 2 - 25), -650, z + 1000)), iron))
        for i in range(n + 1):
            x = -length / 2 + 25 + i * (length - 50) / n
            p.append((box(50, 50, 1000, (x, -1270, z + 500)), iron))               # posts
            if i % 2 == 0:
                p.append((box(100, 900, 220, (x, -450, z - 185)), iron))           # brackets, every other post
    p.append((box(120, 120, levels[-1] + 1000, (length / 2 - 300, -160, (levels[-1] + 1000) / 2)), iron))   # downpipe
    return p

def d_osm_pavlac_medium():
    return "d-osm", "13000 x 1300 x 8650mm (OSM courtyard gallery, three storeys)", _pavlac(13000, (4400, 7600))

def d_osm_pavlac_large():
    return "d-osm", "17000 x 1300 x 21050mm (OSM courtyard gallery, seven storeys)", _pavlac(17000, [800 + 3200 * i for i in range(1, 7)])



# `house-arcades` — the three-storey block's front was the same four bays over
# a door everywhere; a share now stand behind a ground-floor arcade (the
# podloubí of Bohemian squares, the Laubengang of Bern and Münster): five
# piers 2.4 m out from the wall under a lintel with keystones, a roof over the
# walk and its paving.
def _house_arcade(w=14000, d=10000):
    p = []
    y = d / 2 + 2100
    for xo in range(-6000, 6001, 3000):
        p.append((box(600, 600, 3300, (xo, y, 1650)), OSM_RES_TRIM))           # pier
    p.append((box(w + 400, 700, 700, (0, y, 3650)), OSM_RES_TRIM))             # lintel
    for xo in range(-4500, 4501, 3000):
        p.append((box(500, 120, 600, (xo, y + 400, 3450)), OSM_RES_WALL))      # keystone
    p.append((box(w + 400, 2500, 200, (0, d / 2 + 1250, 3900)), OSM_RES_ROOF))  # the walk's roof
    p.append((box(w, 2400, 100, (0, d / 2 + 1200, 50)), OSM_RES_ROOF))         # its paving
    return p

def d_osm_residential_medium_arcade():
    _, _, p = d_osm_residential_medium()
    return "d-osm", "14400 x 13400 x 13450mm (OSM residential medium, hipped roof, arcade)", p + _house_arcade()

def d_osm_residential_medium_gable_arcade():
    _, _, p = d_osm_residential_medium_gable()
    return "d-osm", "14600 x 13400 x 14900mm (OSM residential medium, gable roof, arcade)", p + _house_arcade()

def d_osm_residential_medium_mansard_arcade():
    _, _, p = d_osm_residential_medium_mansard()
    return "d-osm", "14400 x 13400 x 14300mm (OSM residential medium, mansard roof, arcade)", p + _house_arcade()


# `low-verandas` — the two-storey house of North America and Australia with a
# veranda across its whole front: a deck on a skirt, six posts, a railing
# either side of the steps, and a roof over it.
def _veranda(w=14000, d=10000):
    p = []
    y0, dep = d / 2, 2400
    yc = y0 + dep / 2
    p.append((box(w, dep, 500, (0, yc, 250)), OSM_RES_TRIM))                   # deck and skirt
    for i in range(6):
        x = -w / 2 + 200 + i * (w - 400) / 5
        p.append((box(200, 200, 2500, (x, y0 + dep - 150, 1750)), OSM_RES_TRIM))   # post
    for sx in (-1, 1):                                                          # railing beside the steps
        p.append((box(w / 2 - 1100, 80, 100, (sx * (w / 4 + 550), y0 + dep - 150, 1400)), OSM_RES_TRIM))
        p.append((box(w / 2 - 1100, 60, 700, (sx * (w / 4 + 550), y0 + dep - 150, 1000)), OSM_HOUSE_DOOR))
    for k in range(2):                                                          # steps
        p.append((box(1800, 350, 170, (0, y0 + dep + 175 + k * 350, 330 - k * 170)), OSM_RES_TRIM))
    p.append((box(w + 300, dep + 400, 180, (0, yc + 150, 3100)), OSM_RES_ROOF))  # the veranda's roof
    p.append((box(w + 300, 120, 300, (0, y0 + dep + 300, 2950)), OSM_RES_TRIM))  # its fascia
    return p

def d_osm_residential_medium_low_veranda():
    _, _, p = d_osm_residential_medium_low()
    return "d-osm", "14800 x 13200 x 9950mm (OSM residential medium, two storeys, veranda)", p + _veranda()

def d_osm_residential_medium_gable_low_veranda():
    _, _, p = d_osm_residential_medium_gable_low()
    return "d-osm", "14600 x 13200 x 11700mm (OSM residential medium, gable roof, two storeys, veranda)", p + _veranda()

def d_osm_residential_medium_mansard_low_veranda():
    _, _, p = d_osm_residential_medium_mansard_low()
    return "d-osm", "14300 x 13200 x 11100mm (OSM residential medium, mansard roof, two storeys, veranda)", p + _veranda()


# `masonry-fronts` — the masonry commercial block became Boston's commonest
# model once big footprints stood as rows of it. Two more fronts: brick piers
# rising through the upper floors between deep spandrels (the Chicago-school
# store block), and a top storey under a corbelled arcade frieze and heavy cornice.
def d_osm_commercial_medium_masonry_piers():
    _, _, p = d_osm_commercial_medium_masonry()
    for ys in (1, -1):
        y = ys * (7000 + 110)
        for xo in range(-9600, 9601, 2400):
            p.append((box(500, 220, 9400, (xo, y, 8400)), OSM_RES_WALL))          # pier
        for z in (3500, 6200, 9200):
            p.append((box(19000, 180, 500, (0, ys * 7090, z)), OSM_RES_ROOF))     # spandrel
    return "d-osm", "20600 x 14600 x 15150mm (OSM commercial medium, masonry, piers)", p

def d_osm_commercial_medium_masonry_arched():
    _, _, p = d_osm_commercial_medium_masonry()
    for ys in (1, -1):
        y = ys * (7000 + 100)
        p.append((box(20000, 200, 700, (0, y, 12350)), OSM_RES_TRIM))             # the frieze band
        for xo in range(-9000, 9001, 1200):
            p.append((box(260, 260, 380, (xo, ys * 7150, 12000)), OSM_RES_TRIM))  # corbel
        p.append((box(20000, 160, 300, (0, ys * 7080, 3250)), OSM_RES_TRIM))      # sign cornice
    p.append((box(21000, 15000, 400, (0, 0, 13700)), OSM_RES_TRIM))               # heavy cornice
    return "d-osm", "21000 x 15000 x 15150mm (OSM commercial medium, masonry, arched frieze)", p


# `mansard-towers` — the two-storey mansard house, Boston's commonest building
# once the others took their variants, as the Second Empire house builds it:
# a central pavilion 0.8 m proud of the front rising through the roof under a
# taller mansard cap of its own with a dormer, and a door hood.
def d_osm_residential_medium_mansard_low_tower():
    _, _, p = d_osm_residential_medium_mansard_low()
    p = _drop_glass(p, lambda c, bb: _front_window(c, xs=(0,)))   # the pavilion stands in the middle bay
    wall, y0, pw, pd = 6800, 5000, 4000, 800
    yc = y0 + pd / 2 - 400
    p.append((box(pw, pd + 800, wall, (0, yc, wall / 2)), OSM_RES_WALL))                  # pavilion
    for z in (2200, 5400):
        p.append((box(900, 80, 1400, (0, y0 + pd + 20, z)), OSM_COM_GLAZE))
    p.append((box(pw + 300, pd + 1100, 250, (0, yc, wall + 50)), OSM_RES_TRIM))          # its cornice
    cap = (cq.Workplane("XY").rect(pw + 200, pd + 1000).workplane(offset=3800).rect(pw - 1000, pd - 200)
           .loft(ruled=True).val().translate((0, yc, wall + 175)))
    p.append((cap, OSM_RES_ROOF))
    p.append((box(pw - 800, pd, 300, (0, yc, wall + 4100)), OSM_RES_TRIM))               # cresting
    p.append((box(1200, 600, 1700, (0, y0 + pd + 50, wall + 1400)), OSM_RES_TRIM))       # dormer
    p.append((box(800, 80, 1100, (0, y0 + pd + 360, wall + 1350)), OSM_COM_GLAZE))
    p.append((box(2400, 900, 150, (0, y0 + pd + 450, 2750)), OSM_RES_TRIM))              # door hood
    return "d-osm", "14200 x 12050 x 11100mm (OSM residential medium, mansard roof, two storeys, tower)", p


# `loft-fronts` — the brick loft became Boston's commonest model. Two more:
# a timber water tank on a steel stand on the roof (the city's lofts all
# carried one), and a painted wall sign over the upper floors with a blade
# sign at the corner.
def d_osm_commercial_medium_loft_tank():
    _, _, p = d_osm_commercial_medium_loft()
    x, y, z0 = 4500, -2500, 14000
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.append((box(200, 200, 3000, (x + sx * 1300, y + sy * 1300, z0 + 1500)), OSM_IND_ROOF_RIB))   # leg
    # Eight-sided, as a stave tank reads from the water, to keep the triangles low.
    tank = cq.Workplane("XY").polygon(8, 3400).extrude(3400).val().translate((x, y, z0 + 3000))
    p.append((tank, OSM_HOUSE_DOOR))
    cone = cq.Workplane("XY").polygon(8, 3700).workplane(offset=1300).polygon(8, 300).loft(ruled=True).val().translate((x, y, z0 + 6400))
    p.append((cone, OSM_IND_ROOF))
    return "d-osm", "20600 x 14600 x 21700mm (OSM commercial medium, loft, water tank)", p

def d_osm_commercial_medium_loft_sign():
    _, _, p = d_osm_commercial_medium_loft()
    for sx in (-1, 1):   # the painted sign on each end wall, high up, and its lettering band
        x = sx * (10000 + 20)
        p.append((box(40, 11000, 3600, (x, 0, 10600)), PUB_SIGN))
        p.append((box(60, 9000, 700, (x + sx * 10, 0, 11200)), OSM_RES_TRIM))
        p.append((box(60, 7000, 500, (x + sx * 10, 0, 10000)), OSM_RES_TRIM))
    p.append((box(250, 1400, 5200, (10200, 6200, 8200)), PUB_SIGN))      # blade sign at the corner
    p.append((box(300, 1500, 200, (10200, 6200, 10900)), OSM_RES_TRIM))
    return "d-osm", "20600 x 14600 x 15150mm (OSM commercial medium, loft, painted sign)", p


# `corner-turrets` — the three-storey block under a gable or mansard with a
# corner turret: an eight-sided oriel on the front corner from the first floor
# up past the eave under a pointed helm, glazed at each floor. It breaks the
# roofline, so a street of the blocks reads apart from the water too.
def _corner_turret(w=14000, d=10000, wall=10000, top=4500):
    p = []
    x, y, r = w / 2 - 300, d / 2 - 300, 1500
    body = cq.Workplane("XY").polygon(8, 2 * r).extrude(wall + top - 3400).val().translate((x, y, 3400))
    p.append((body, OSM_RES_WALL))
    p.append((cq.Workplane("XY").polygon(8, 2 * r).workplane(offset=-1000).polygon(8, 600).loft(ruled=True).val().translate((x, y, 3400)), OSM_RES_TRIM))   # corbel
    p.append((cq.Workplane("XY").polygon(8, 2 * r + 300).extrude(250).val().translate((x, y, wall + top)), OSM_RES_TRIM))   # cornice
    p.append((cq.Workplane("XY").polygon(8, 2 * r + 300).workplane(offset=3800).polygon(8, 120).loft(ruled=True).val().translate((x, y, wall + top + 250)), OSM_RES_ROOF))   # helm
    for z in (5400, 8600, wall + 1800):
        for a in (0.0, 1.5708):   # a window toward the street and one toward the side
            gx, gy = (x, y + r * 0.93) if a else (x + r * 0.93, y)
            p.append((box(800 if a else 80, 80 if a else 800, 1300, (gx, gy, z)), OSM_COM_GLAZE))
    return p

def d_osm_residential_medium_gable_turret():
    _, _, p = d_osm_residential_medium_gable()
    return "d-osm", "15100 x 11100 x 18800mm (OSM residential medium, gable roof, corner turret)", p + _corner_turret()

def d_osm_residential_medium_mansard_turret():
    _, _, p = d_osm_residential_medium_mansard()
    return "d-osm", "15100 x 11100 x 18800mm (OSM residential medium, mansard roof, corner turret)", p + _corner_turret()


# `stepped-gables` — the narrow town house with its gable to the street, the
# Hanseatic and Dutch way: each gable wall rises in steps past the roof, a
# light coping on every step, so a row of them reads as a sawtooth skyline.
def d_osm_residential_narrow_stepped():
    w, d, wall, rise = NARROW_W, NARROW_D, NARROW_WALL, 4800
    _, _, p = d_osm_residential_narrow()
    n, t = 3, 360
    sw = w / (2 * n + 1)
    prof, cops = [(-w / 2, wall)], []
    for k in range(n + 1):
        x0 = -w / 2 + k * sw
        x1 = w / 2 - k * sw if k == n else x0 + sw
        inner = abs(x1) if k < n else 0.0
        top = wall + rise * (1 - inner / (w / 2)) + (650 if k < n else 900)
        prof += [(x0, top), (x1, top)]
        cops.append((x0, x1, top))
    for k in range(n - 1, -1, -1):
        x0, x1, top = cops[k]
        prof += [(-x1, top), (-x0, top)]
        cops.append((-x1, -x0, top))
    prof.append((w / 2, wall))
    slab = cq.Workplane("XZ").polyline(prof).close().extrude(t).val()
    for y in (d / 2 + 40, -d / 2 + t - 40):
        p.append((slab.translate((0, y, 0)), OSM_RES_WALL))
        for x0, x1, top in cops:
            p.append((box(x1 - x0 + 120, t + 120, 120, ((x0 + x1) / 2, y - t / 2, top + 60)), OSM_RES_TRIM))
    return "d-osm", "7400 x 10500 x 16100mm (OSM narrow town house, stepped gable front)", p


# `stepped-gables` on the three-storey gabled block: both end gables (they
# face +-x) rise in steps past the roof under light copings, the walls
# thick enough to hide the roof's verge.
def d_osm_residential_medium_gable_stepped():
    w, d, wall, rise = 14000, 10000, 10000, 4000
    _, _, p = d_osm_residential_medium_gable()
    n, t, half = 3, 400, d / 2 + 300
    sw = 2 * half / (2 * n + 1)
    prof, cops = [(-half, wall - 240)], []
    for k in range(n + 1):
        y0 = -half + k * sw
        y1 = half - k * sw if k == n else y0 + sw
        inner = abs(y1) if k < n else 0.0
        top = wall - 240 + (rise + 240) * (1 - inner / half) + (600 if k < n else 850)
        prof += [(y0, top), (y1, top)]
        cops.append((y0, y1, top))
    for k in range(n - 1, -1, -1):
        y0, y1, top = cops[k]
        prof += [(-y1, top), (-y0, top)]
        cops.append((-y1, -y0, top))
    prof.append((half, wall - 240))
    slab = cq.Workplane("YZ").polyline(prof).close().extrude(t).val()
    for sx in (-1, 1):
        x0 = w / 2 + 320 - t if sx > 0 else -w / 2 - 320
        p.append((slab.translate((x0, 0, 0)), OSM_RES_WALL))
        for y0, y1, top in cops:
            p.append((box(t + 120, y1 - y0 + 120, 120, (x0 + t / 2, (y0 + y1) / 2, top + 60)), OSM_RES_TRIM))
        # The attic windows the wall now covers, on its outer face: two, and one above.
        xo = x0 + t + 20 if sx > 0 else x0 - 20
        for yo, z in ((-1300, wall + 1300), (1300, wall + 1300), (0, wall + 3000)):
            p.append((box(80, 900, 1200, (xo, yo, z)), OSM_COM_GLAZE))
    return "d-osm", "14800 x 10600 x 15500mm (OSM residential medium, gable roof, stepped gables)", p


# `apartment-variants` — the post-war apartment blocks had one model a size:
# on Boston's course the large slab alone was one in twenty buildings.
def d_osm_apartments_large_ribbons():
    """The slab in ribbon windows: a glazed band each floor front and back
    over a solid spandrel, the ground floor glazed behind piers."""
    p = [(box(30000, 15000, 27000, (0, 0, 13500)), OSM_APT_WALL)]
    p.append((box(30400, 15400, 800, (0, 0, 27500)), OSM_APT_JOINT))
    for i in range(1, 9):
        z = 2000 + i * 2900
        for y in (7540, -7540):
            p.append((box(29000, 80, 1500, (0, y, z)), OSM_COM_GLAZE))
            p.append((box(30100, 160, 300, (0, y, z + 1000)), OSM_APT_JOINT))
    for y in (7540, -7540):
        p.append((box(29400, 80, 2600, (0, y - (300 if y > 0 else -300), 1500)), OSM_COM_GLAZE))
    for xo in range(-14000, 14001, 4000):
        p.append((box(500, 15300, 3000, (xo, 0, 1500)), OSM_APT_JOINT))
    for xs in (-1, 1):   # a glazed stair down each end
        p.append((box(80, 2400, 24000, (xs * 15040, 0, 15000)), OSM_COM_GLAZE))
    p.append((box(8000, 6000, 2200, (-6000, 0, 28800)), OSM_APT_JOINT))
    return "d-osm", "30400 x 15400 x 29900mm (OSM apartments large, ribbon windows)", p

def d_osm_apartments_large_balconies():
    """The slab with balconies stacked in five bays, not a band the full width."""
    p = [(box(30000, 15000, 27000, (0, 0, 13500)), OSM_APT_WALL)]
    p.append((box(30400, 15400, 800, (0, 0, 27500)), OSM_APT_JOINT))
    for i in range(9):
        z = 2000 + i * 2900
        for k, xo in enumerate(range(-12000, 12001, 6000)):
            if i > 0:
                p.append((box(3600, 1400, 1000, (xo, 8200, z - 500)), OSM_APT_BALC))     # slab and solid parapet
            p.append((box(2600, 80, 2200 if i > 0 else 1700, (xo, 7550, z + (100 if i > 0 else 0))), OSM_COM_GLAZE))
        for xo in (-9000, 9000):
            p.append((box(1200, 80, 1500, (xo, 7550, z)), OSM_COM_GLAZE))
    p.append((box(12000, 8000, 1800, (4000, 0, 28400)), OSM_APT_JOINT))
    return "d-osm", "30400 x 16800 x 29300mm (OSM apartments large, stacked balconies)", p

def d_osm_apartments_small_gable():
    """The two-storey walk-up under a low pitched roof."""
    p = [(box(14000, 9000, 6500, (0, 0, 3250)), OSM_APT_WALL)]
    p.append((_block_profile([(-4900, 6300), (0, 8600), (4900, 6300)], 14600), OSM_RES_ROOF))
    p.append((box(2800, 1600, 2400, (0, 5300, 1200)), OSM_APT_JOINT))
    p.append((box(3400, 2000, 180, (0, 5500, 2600)), OSM_APT_BALC))
    for z in (2000, 5000):
        for xo in range(-6000, 6001, 2400):
            if z == 2000 and xo == 0:
                continue
            for y in (4540, -4540):
                p.append((box(1200, 80, 1400, (xo, y, z)), OSM_COM_GLAZE))
    p += _chimney(4000, 0, 6500, 8600, along="x", above=900)
    return "d-osm", "14600 x 10600 x 9300mm (OSM apartments small, pitched roof)", p

def d_osm_apartments_small_deck():
    """The walk-up reached by an open deck along the front: a stair at one end,
    a railing, the doors and windows behind it."""
    p = [(box(14000, 9000, 6500, (0, 0, 3250)), OSM_APT_WALL)]
    p.append((box(14200, 9200, 400, (0, 0, 6700)), OSM_APT_JOINT))
    p.append((box(14000, 1600, 200, (0, 5300, 3300)), OSM_APT_BALC))           # the deck
    p.append((box(14000, 60, 1000, (0, 6070, 3900)), OSM_APT_BALC))            # railing
    p.append((box(14200, 1800, 160, (0, 5400, 6500)), OSM_APT_JOINT))          # the deck's roof
    for xo in (-6800, -2300, 2300, 6800):
        p.append((box(200, 200, 6500, (xo, 6000, 3250)), OSM_APT_JOINT))      # posts
    p.append((_block_profile([(4500, 0), (6100, 0), (6100, 3300)], 1200).translate((7700, 0, 0)), OSM_APT_JOINT))   # stair
    for z, door in ((2000, False), (5000, True)):
        for xo in range(-6000, 6001, 3000):
            p.append((box(1000 if door else 1200, 80, 2100 if door else 1400, (xo, 4550, z - (300 if door else 0))), OSM_COM_GLAZE))
    return "d-osm", "15900 x 12300 x 7100mm (OSM apartments small, access deck)", p

# The facade build glazes the walls a rower sees from the river behind or
# beside a block, as it does for the blocks these vary.
d_osm_apartments_large_ribbons = _with_facades(d_osm_apartments_large_ribbons,
    facade_windows(30000, 15000, [2000 + i * 2900 for i in range(1, 9)], 1300, 1700, 2200, faces="s"))
d_osm_apartments_large_balconies = _with_facades(d_osm_apartments_large_balconies,
    facade_windows(30000, 15000, [2000 + i * 2900 for i in range(9)], 1300, 1700, 2200,
                   xs=list(range(-13500, 13501, 2700))))
d_osm_apartments_small_gable = _with_facades(d_osm_apartments_small_gable,
    facade_windows(14000, 9000, (2000, 5000), 1200, 1400, 2400, faces="s"))
d_osm_apartments_small_deck = _with_facades(d_osm_apartments_small_deck,
    facade_windows(14000, 9000, (2000, 5000), 1200, 1400, 2400))

# `mansard-gables`: Prague's commonest block, the seven-storey mansard, one
# in four of its street fronts carried up through the roof in a gable.
def _attic_gable(wall=24000, pilasters=True):
    """The middle three window columns (x = -2400 .. 2200) of the seven-storey
    block's street front (+y = 7000) carried up past the cornice into a
    shouldered gable, the Prague tenement's štít: upright 2.6 m, then pitched
    to 4.8 m, under a coping, an arched window in it; from the first floor up
    two pilasters frame those columns."""
    xc, half, y0, y1 = -100, 3500, 5200, 7400
    def prism(pts):
        return cq.Solid.extrudeLinear(cq.Wire.makePolygon([cq.Vector(x, y0, z) for x, z in pts], close=True), [], cq.Vector(0, y1 - y0, 0))
    sh, top = wall + 2600, wall + 4800
    p = [(prism([(xc - half, wall - 10), (xc + half, wall - 10), (xc + half, sh), (xc, top), (xc - half, sh)]), OSM_RES_WALL)]
    for sx in (-1, 1):   # coping along the pitched edges and the shoulders
        p.append((box(300, y1 - y0 + 200, 2600, (xc + sx * (half + 50), (y0 + y1) / 2, wall + 1300)), OSM_RES_TRIM))
        import math
        ang = math.degrees(math.atan2(top - sh, half))
        L = math.hypot(half, top - sh) + 300
        c = box(L, y1 - y0 + 200, 260, (0, 0, 0)).rotate((0, 0, 0), (0, 1, 0), sx * ang)
        p.append((c.translate((xc + sx * half / 2, (y0 + y1) / 2, (sh + top) / 2 + 130)), OSM_RES_TRIM))
    p.append((box(1300, 80, 1700, (xc, y1 + 40, wall + 1500)), OSM_COM_GLAZE))           # attic window
    p.append((box(1700, 140, 200, (xc, y1 + 70, wall + 2450)), OSM_RES_TRIM))            # its hood
    if pilasters:
        for x in (-3550, 3350):
            p.append((box(320, 160, wall - 3200, (x, 7080, 3200 + (wall - 3200) / 2)), OSM_RES_TRIM))
    return p

def d_osm_residential_large_mansard_gable():
    _, _, p = d_osm_residential_large_mansard()
    return "d-osm", "18200 x 14450 x 29200mm (OSM residential large, mansard roof, attic gable)", p + _attic_gable()

def d_osm_residential_large_mansard_shop_gable():
    _, _, p = d_osm_residential_large_mansard_shop()
    return "d-osm", "18200 x 14450 x 29200mm (OSM residential large, mansard roof, shops, attic gable)", p + _attic_gable()

def d_osm_residential_large_mansard_gable_lod1():
    _, _, p = d_osm_residential_large_mansard_lod1()
    return "d-osm", "18200 x 14450 x 29200mm (OSM residential large, mansard roof, attic gable, LOD1)", p + _attic_gable(pilasters=False)

# `outbuildings`: a garage or a shed on a lot too small for a house. Under 36 m²
# Boston's footprints took the small home squeezed to half its width.
def d_osm_outbuilding_garage():
    """A single garage, 3.4 m by 6 m, 2.7 m high under a flat roof with a
    fascia, a white up-and-over door to the street (+y), a window at the side."""
    w, d, h = 3400, 6000, 2500
    p = [(box(w, d, h, (0, 0, h / 2)), OSM_RES_WALL)]
    p.append((box(w + 160, d + 160, 220, (0, 0, h + 110)), OSM_RES_ROOF))          # roof and fascia
    p.append((box(2500, 80, 2050, (0, d / 2 + 40, 1025)), OSM_RES_TRIM))           # up-and-over door
    for z in (500, 1000, 1500):
        p.append((box(2500, 30, 40, (0, d / 2 + 95, z)), OSM_IND_ROOF_RIB))         # its panels
    p.append((box(80, 900, 600, (w / 2 + 40, -1200, 1500)), OSM_COM_GLAZE))        # side window
    return "d-osm", "3560 x 6160 x 2720mm (OSM outbuilding, garage)", p

def d_osm_outbuilding_shed():
    """A board shed, 3 m by 4 m, under a mono-pitch roof falling from 2.8 m at
    the front to 2.2 m at the back, a plank door and a small window."""
    w, d, hf, hb = 3000, 4000, 2600, 2000
    p = [(cq.Workplane("YZ").polyline([(-d / 2, 0), (d / 2, 0), (d / 2, hf), (-d / 2, hb)]).close()
          .extrude(w).val().translate((-w / 2, 0, 0)), OSM_IND_WALL)]
    import math
    ang = math.degrees(math.atan2(hf - hb, d))
    roof = box(w + 300, d + 400, 120, (0, 0, 0)).rotate((0, 0, 0), (1, 0, 0), ang)
    p.append((roof.translate((0, 0, (hf + hb) / 2 + 80)), OSM_IND_ROOF))
    p.append((box(900, 70, 1900, (-600, d / 2 + 35, 950)), OSM_HOUSE_DOOR))         # plank door
    p.append((box(600, 60, 500, (800, d / 2 + 30, 1650)), OSM_COM_GLAZE))           # window
    for x in (-1450, 1450):
        p.append((box(90, 90, hb, (x, d / 2 - 45, hb / 2)), OSM_HOUSE_DOOR))        # corner boards
    return "d-osm", "3300 x 4400 x 2800mm (OSM outbuilding, shed)", p

# `industrial-mills`: the large hall as a New England brick mill by the river.
def d_osm_industrial_large_mill():  # 50 x 25 x 24
    """The large works as a five-storey brick mill: rows of tall windows in
    every bay on both long sides, a corbelled cornice under a flat roof, a
    stair tower at one end rising past the roof under a hipped cap, and the
    boiler-house chimney."""
    w, d, wall = 50000, 25000, 18000
    p = [(box(w, d, wall, (0, 0, wall / 2)), MILL_BRK)]
    p.append((box(w + 600, d + 600, 700, (0, 0, wall + 350)), OSM_RES_TRIM))         # cornice
    p.append((box(w - 400, d - 400, 400, (0, 0, wall + 900)), OSM_IND_ROOF))          # roof deck
    def pane(xc, ys, zc, ww, wh):
        y = ys * (d / 2 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        return _pane(pts if ys < 0 else pts[::-1])
    for ys in (1, -1):
        for xo in range(-22000, 22001, 4000):
            for k in range(5):
                p.append((pane(xo, ys, 1900 + k * 3500, 1700, 2400), OSM_COM_GLAZE))
        for xo in range(-24000, 24001, 4000):
            p.append((box(500, 260, wall, (xo, ys * (d / 2 + 130), wall / 2)), MILL_BRK))   # pilasters between bays
    for k in range(5):
        p.append((box(w + 200, d + 200, 180, (0, 0, 3500 * k + 3500)), OSM_IND_ROOF_RIB))  # floor string courses
    tx, ty = -w / 2 + 3500, d / 2 + 2500
    p.append((box(6000, 5000, wall + 6000, (tx, ty, (wall + 6000) / 2)), MILL_BRK))     # stair tower
    p.append((_hip(6600, 5600, wall + 6000, 2800, tx, ty), OSM_HOUSE_ROOF))
    for k in range(6):
        p.append((box(900, 80, 1800, (tx, ty + 2540, 2400 + k * 3500)), OSM_COM_GLAZE))   # its stair windows
    p.append((cyl(1300, 27000, (w / 2 - 3000, -d / 2 + 2000, 13500)), MILL_BRK))        # chimney
    p.append((box(2200, 200, 3400, (8000, d / 2 + 140, 1700)), OSM_IND_ROOF_RIB))        # loading door, between two bays
    return "d-osm", "50600 x 30000 x 26800mm (OSM industrial large, brick mill)", p


# `cornice-fronts` (2026-12-29) — seen side-on from the boat on Boston's
# course, a row of the three-storey mansard house stood as one roofline: the
# same four lucarnes at the same height on every house of the street. The
# South End and Back Bay mix it with the Italianate front: a fourth, shorter
# storey under a flat roof and a deep cornice on brackets, a hood over every
# window.
def _cornice_front(shop=False):
    w, d, wall = 14000, 10000, 13200
    xs = (-5000, -1700, 1700, 5000)
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    for i, z in enumerate((2200, 5400, 8600, 11500)):
        if shop and i == 0:
            continue
        h = 1400 if i < 3 else 1000
        for xo in xs:
            p.append((box(900, 80, h, (xo, 5020, z)), OSM_COM_GLAZE))
            p.append((box(1250, 220, 200, (xo, 5090, z + h / 2 + 180)), OSM_RES_TRIM))   # hood
    p.append((box(1800, 300, 2600, (0, 5100, 1300)), OSM_RES_TRIM))
    p.append((box(1400, 200, 2300, (0, 5190, 1150)), OSM_HOUSE_DOOR))
    p.append((box(w + 100, d + 100, 600, (0, 0, wall - 300)), OSM_RES_TRIM))            # frieze
    for xo in range(-6600, 6601, 1100):
        p.append((box(220, 480, 520, (xo, d / 2 + 290, wall - 260)), OSM_RES_TRIM))   # bracket
    p.append((box(w + 600, d + 1100, 320, (0, 0, wall + 160)), OSM_RES_TRIM))          # cornice
    p.append((box(w - 200, d - 200, 100, (0, 0, wall + 370)), OSM_RES_ROOF))
    for xo in (-6400, 6400):   # party-wall stacks, a metre over the roof (they stood 2 m)
        p += _chimney(xo, -1200, wall, wall + 420, CHIM_PARTY)
    return p

def d_osm_residential_medium_mansard_cornice():
    return "d-osm", "14600 x 11100 x 15600mm (OSM residential medium, Italianate cornice front)", _cornice_front()

def d_osm_residential_medium_mansard_shop_cornice():
    return "d-osm", "14600 x 11100 x 15600mm (OSM residential medium, Italianate cornice front, shop)", _cornice_front(True) + _house_shop()

d_osm_residential_medium_mansard_cornice = _with_facades(d_osm_residential_medium_mansard_cornice,
    facade_windows(14000, 10000, (2200, 5400, 8600, 11500), 900, 1400, 3300))
d_osm_residential_medium_mansard_shop_cornice = _with_facades(d_osm_residential_medium_mansard_shop_cornice,
    facade_windows(14000, 10000, (2200, 5400, 8600, 11500), 900, 1400, 3300))


# `narrow-rows` (2026-12-30) — a row of the 14 m three-storey mansard house
# stood along Boston's river as double-wide barracks, four windows a floor
# spread over a frontage that is two or three row houses there. The narrow
# row house of the South End and Back Bay: 7 m, three storeys and a mansard
# with two lucarnes, a brownstone stoop to the door; half with the swell
# bowfront up the whole height beside it.
def _narrow_mansard(bow):
    w, d, wall = NARROW_W, NARROW_D, NARROW_WALL
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    xs = (-1600, 1600) if bow else (-2200, 0, 2200)
    p += _narrow_front(w, wall, xs)
    p.append((box(w + 60, 400, 450, (0, d / 2 + 150, wall - 225)), OSM_RES_TRIM))            # cornice
    p.append((cq.Workplane("XY").rect(w + 100, d + 100).workplane(offset=2600).rect(w - 1400, d - 1400)
              .loft(ruled=True).val().translate((0, 0, wall)), OSM_RES_ROOF))
    p.append((_hip(w - 1400, d - 1400, wall + 2600, 500), OSM_RES_ROOF))
    for side in (-1, 1):
        for xo in (-1500, 1500):
            p.append((box(1200, 1100, 1700, (xo, side * (d / 2 - 450), wall + 1050)), OSM_RES_TRIM))
            p.append((_hip(1400, 1300, wall + 1900, 450, xo, side * (d / 2 - 450)), OSM_RES_ROOF))
            p.append((box(700, 80, 1000, (xo, side * (d / 2 + 120), wall + 1000)), OSM_COM_GLAZE))
    for sx in (-1, 1):   # party-wall stacks, a metre over the lower slope at their inner face
        x = sx * (w / 2 - CHIM_PARTY[0] / 2)
        p += _chimney(x, -1800, wall, wall + 2600 * ((w + 100) / 2 - abs(x) + CHIM_PARTY[0] / 2) / 750, CHIM_PARTY)
    door_x = xs[-1]
    p.append((box(1700, 1300, 700, (door_x, d / 2 + 650, 350)), OSM_RES_TRIM))              # stoop
    if bow:
        cx, base, front, depth, z0 = -1600, 2800, 1700, 900, 300
        y0 = d / 2
        prof = [(cx - base / 2, y0), (cx + base / 2, y0), (cx + front / 2, y0 + depth), (cx - front / 2, y0 + depth)]
        p.append((cq.Workplane("XY").polyline(prof).close().extrude(wall - 450 - z0).val().translate((0, 0, z0)), OSM_RES_WALL))
        yf = y0 + depth + 20
        for z in (2200, 5400, 8600):
            p.append((_pane([(cx - 450, yf, z - 700), (cx + 450, yf, z - 700), (cx + 450, yf, z + 700), (cx - 450, yf, z + 700)][::-1]), OSM_COM_GLAZE))
    return p

def d_osm_residential_narrow_mansard():
    return "d-osm", "7200 x 11500 x 12600mm (OSM narrow row house, mansard)", _narrow_mansard(False)

def d_osm_residential_narrow_mansard_bow():
    return "d-osm", "7200 x 11500 x 12600mm (OSM narrow row house, mansard, bowfront)", _narrow_mansard(True)

def _narrow_cornice(bow):
    """The narrow row house as an Italianate front: four storeys, the top one
    shorter, a flat roof behind a bracketed cornice, a hood over each window."""
    w, d, wall = NARROW_W, NARROW_D, 13200
    p = [(box(w, d, wall, (0, 0, wall / 2)), OSM_RES_WALL)]
    xs = (-1600, 1600) if bow else (-2200, 0, 2200)
    door_x = xs[-1]
    for back in (False, True):
        y = -(d / 2 + 20) if back else d / 2 + 20
        for i, z in enumerate((2200, 5400, 8600, 11500)):
            h = 1400 if i < 3 else 1000
            for xo in xs:
                if i == 0 and xo == door_x and not back:
                    continue
                p.append((box(900, 80, h, (xo, y, z)), OSM_COM_GLAZE))
                if not back:
                    p.append((box(1200, 220, 180, (xo, d / 2 + 90, z + h / 2 + 170)), OSM_RES_TRIM))   # hood
    # Down both sides too, as `_narrow_front` has them: freestanding, a blank
    # 10 m side wall was what the water saw of a house standing end on.
    for xo in (w / 2 + 20, -w / 2 - 20):
        for i, z in enumerate((2200, 5400, 8600, 11500)):
            for yo in (-2800, 0, 2800):
                p.append((box(80, 900, 1400 if i < 3 else 1000, (xo, yo, z)), OSM_COM_GLAZE))
    p.append((box(1500, 300, 2700, (door_x, d / 2 + 100, 1350)), OSM_RES_TRIM))
    p.append((box(1100, 200, 2300, (door_x, d / 2 + 190, 1150)), OSM_HOUSE_DOOR))
    p.append((box(1700, 1300, 700, (door_x, d / 2 + 650, 350)), OSM_RES_TRIM))              # stoop
    p.append((box(w + 60, d + 60, 550, (0, 0, wall - 275)), OSM_RES_TRIM))                   # frieze
    for xo in (-3000, -1500, 0, 1500, 3000):
        p.append((box(200, 450, 480, (xo, d / 2 + 260, wall - 240)), OSM_RES_TRIM))          # bracket
    p.append((box(w + 200, d + 900, 300, (0, 0, wall + 150)), OSM_RES_TRIM))                 # cornice
    p.append((box(w - 200, d - 200, 100, (0, 0, wall + 350)), OSM_RES_ROOF))
    for sx in (-1, 1):   # party-wall stacks, a metre over the roof (they stood 1.8 m)
        p += _chimney(sx * (w / 2 - CHIM_PARTY[0] / 2), -1800, wall, wall + 400, CHIM_PARTY)
    if bow:
        cx, base, front, depth, z0 = -1600, 2800, 1700, 900, 300
        y0 = d / 2
        prof = [(cx - base / 2, y0), (cx + base / 2, y0), (cx + front / 2, y0 + depth), (cx - front / 2, y0 + depth)]
        p.append((cq.Workplane("XY").polyline(prof).close().extrude(wall - 600 - z0).val().translate((0, 0, z0)), OSM_RES_WALL))
        yf = y0 + depth + 20
        for z in (2200, 5400, 8600, 11500):
            h = 1400 if z < 11000 else 1000
            p.append((_pane([(cx - 450, yf, z - h / 2), (cx + 450, yf, z - h / 2), (cx + 450, yf, z + h / 2), (cx - 450, yf, z + h / 2)][::-1]), OSM_COM_GLAZE))
    return p

def d_osm_residential_narrow_cornice():
    return "d-osm", "7200 x 11500 x 13650mm (OSM narrow row house, Italianate cornice)", _narrow_cornice(False)

def d_osm_residential_narrow_cornice_bow():
    return "d-osm", "7200 x 11500 x 13650mm (OSM narrow row house, Italianate cornice, bowfront)", _narrow_cornice(True)

# `block-risalit` — the seven-storey block with a central risalit.
def _risalit(form):
    """The Gründerzeit block's central risalit on its street front (+y, the
    wall at y = 7000): the three middle window columns (x = -2300, 0, 2300)
    stand 600 mm proud of the wall from the ground to the eave between quoined
    edges, their windows on its face, the entrance in a portal at its foot, a
    cornice over it and a pediment rising from it into the roof."""
    w, depth, wall = 7400, 600, 24000
    y0 = 7000
    yf = y0 + depth
    win = LARGE_WINDOW[form]
    p = [(box(w, depth, wall, (0, y0 + depth / 2, wall / 2)), OSM_RES_WALL)]
    for sx in (-1, 1):
        p.append((box(350, depth + 60, wall - 300, (sx * (w / 2 - 175), y0 + depth / 2 + 30, wall / 2 - 150)), OSM_RES_TRIM))   # quoins
    for i in range(7):
        z = 1800 + i * 3200
        p.append((box(w + 80, depth + 120, 200, (0, y0 + depth / 2 + 60, z + 1500)), OSM_RES_ROOF))   # floor band
        for xo in (-2300, 0, 2300):
            if i == 0 and xo == 0:
                continue
            p.append((box(win[0], 80, win[1], (xo, yf + 40, z)), OSM_COM_GLAZE))
            if i in (1, 2):
                p.append((box(win[0] + 400, 200, 220, (xo, yf + 100, z + win[1] / 2 + 200)), OSM_RES_TRIM))   # hoods
    p.append((box(2800, 350, 3000, (0, yf + 175, 1500)), OSM_RES_TRIM))       # portal
    p.append((box(1800, 200, 2400, (0, yf + 300, 1200)), OSM_HOUSE_DOOR))
    p.append((box(w + 400, depth + 500, 450, (0, y0 + depth / 2 + 250, wall + 225)), OSM_RES_TRIM))   # cornice
    p.append((gable(w + 200, 1400, wall + 450, wall + 3000, 0, yf - 700, 0), OSM_RES_TRIM))            # pediment
    p.append((gable(w - 600, 60, wall + 700, wall + 2600, 0, yf + 20, 0), OSM_RES_WALL))               # tympanum
    p.append((box(1000, 80, 1000, (0, yf + 70, wall + 1450)), OSM_COM_GLAZE))                           # oculus
    return p

def d_osm_residential_large_mansard_risalit():
    _, _, p = d_osm_residential_large_mansard()
    return "d-osm", "18200 x 15050 x 29200mm (OSM residential large, mansard roof, central risalit)", p + _risalit("mansard")

def d_osm_residential_large_hip_risalit():
    _, _, p = d_osm_residential_large_hip()
    return "d-osm", "18800 x 15050 x 28600mm (OSM residential large, hipped roof, central risalit)", p + _risalit("hip")

def _risalit_lod1(form):
    """The risalit from afar: its body, cornice and pediment, and the windows
    of its face as flat panes (it stands over the wall's own)."""
    w, depth, wall = 7400, 600, 24000
    y0 = 7000
    yf = y0 + depth + GLASS_PROUD
    ww, wh = LARGE_WINDOW[form]
    p = [(box(w, depth, wall, (0, y0 + depth / 2, wall / 2)), OSM_RES_WALL),
         (box(w + 400, depth + 500, 450, (0, y0 + depth / 2 + 250, wall + 225)), OSM_RES_TRIM),
         (gable(w + 200, 1400, wall + 450, wall + 3000, 0, y0 + depth - 700, 0), OSM_RES_TRIM)]
    for i in range(7):
        zc = 1800 + i * 3200
        for xc in (-2300, 0, 2300):
            if i == 0 and xc == 0:
                continue
            p.append((_pane([(xc - ww / 2, yf, zc - wh / 2), (xc + ww / 2, yf, zc - wh / 2), (xc + ww / 2, yf, zc + wh / 2), (xc - ww / 2, yf, zc + wh / 2)][::-1]), OSM_COM_GLAZE))
    return p

def d_osm_residential_large_mansard_risalit_lod1():
    _, _, p = d_osm_residential_large_mansard_lod1()
    return "d-osm", "18200 x 15050 x 29200mm (OSM residential large, mansard roof, central risalit, LOD1)", p + _risalit_lod1("mansard")

def d_osm_residential_large_hip_risalit_lod1():
    _, _, p = d_osm_residential_large_hip_lod1()
    return "d-osm", "18800 x 15050 x 28600mm (OSM residential large, hipped roof, central risalit, LOD1)", p + _risalit_lod1("hip")
