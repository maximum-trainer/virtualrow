"""Tier B: water-edge structures (boathouses, quays, racks, wharves).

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
    BALC,
    BAY_DK,
    BLOCK_MOD,
    BRICK_UK,
    CLAP_NE,
    CONCRETE,
    CRANE_HOUSE,
    CRANE_STL,
    FASCIA_MOD,
    GLAZE_MOD,
    HOIST,
    HULL_TRIM,
    HULL_WHITE,
    MILL_ROOF,
    MILL_SILL,
    PONTOON_DECK,
    QUAY_COPE,
    QUAY_RING,
    QUAY_STONE,
    RACK_FRAME,
    RENDER_UK,
    ROOF_NE,
    SLATE_UK,
    TIMBER_UK,
    WDOOR,
    WHARF_BRK,
)
from .core import (  # noqa: F401
    _hq_b01,
    _hq_b02,
    _hq_b03,
    box,
    cyl,
    ellipsoid,
    gable,
    strut,
)

# ============================================================
# TIER B - water-edge structures (b01, b02, b03)
# ============================================================
def b01():
    parts=[]
    W,D,H=30000,14000,5000
    ground=cq.Workplane("XY").box(W,D,H).translate((0,0,H/2))
    bays=None
    for i in range(6):
        x=-12000+i*4800
        bay=cq.Workplane("XY").box(3000,2400,4000).translate((x,D/2-200,2000))
        ground=ground.cut(bay)
        b=cq.Workplane("XY").box(2900,300,3900).translate((x,D/2-1500,1950))
        bays=b if bays is None else bays.union(b)
    parts.append((ground, CLAP_NE))
    parts.append((bays, BAY_DK))
    upper=(cq.Workplane("XY").box(W,D,3500).cut(cq.Workplane("XY").box(W-600,D-600,3500)).translate((0,0,6750)))
    parts.append((upper, CLAP_NE))
    balcony=cq.Workplane("XY").box(W,1600,150).translate((0,D/2+600,5100))
    rail=cq.Workplane("XY").box(W,100,900).translate((0,D/2+1350,5650))
    parts.append((balcony if HQ else balcony.union(rail), BALC))
    roof=(cq.Workplane("XZ").moveTo(-W/2,8500).lineTo(0,11000).lineTo(W/2,8500).close()
          .extrude(D).translate((0,D/2,0)))
    parts.append((roof, ROOF_NE))
    cup=cq.Workplane("XY").box(1400,1400,1100).translate((0,0,9700))
    cuproof=cq.Workplane("XY").polygon(4,1500).workplane(offset=900).polygon(4,120).loft().translate((0,0,10250))
    parts.append((cup, CLAP_NE))
    parts.append((cuproof, ROOF_NE))
    if HQ: parts += _hq_b01(W, D)
    return "b", "30000 x 14000 x 11000mm", parts

def b02():
    parts=[]
    W,D=22000,12000
    # brick ground floor with arched bays
    ground=cq.Workplane("XY").box(W,D,5000).translate((0,0,2500))
    for i in range(4):
        x=-8000+i*5300
        arch=(cq.Workplane("XZ").moveTo(x-1400,0).lineTo(x-1400,2600).threePointArc((x,3400),(x+1400,2600)).lineTo(x+1400,0).close()
              .extrude(-3000).translate((0,D/2+1500,0)))
        ground=ground.cut(arch)
    parts.append((ground, BRICK_UK))
    # jettied timber upper storey (slightly oversailing)
    upper=cq.Workplane("XY").box(W+400,D+300,3200).translate((0,0,6600))
    parts.append((upper, RENDER_UK))
    # timber framing bands
    frame=None
    for xo in range(-9000,9001,3000):
        f=cq.Workplane("XY").box(150,D+320,3200).translate((xo,0,6600))
        frame=f if frame is None else frame.union(f)
    parts.append((frame, TIMBER_UK))
    # name board over centre
    parts.append((cq.Workplane("XY").box(4000,120,700).translate((0,D/2+250,5300)), TIMBER_UK))
    # slate gable roof
    roof=(cq.Workplane("XZ").moveTo(-W/2-200,8200).lineTo(0,10000).lineTo(W/2+200,8200).close()
          .extrude(D+300).translate((0,(D+300)/2,0)))
    parts.append((roof, SLATE_UK))
    if HQ: parts += _hq_b02(W, D)
    return "b", "22000 x 12000 x 10000mm", parts

def b03():
    parts=[]
    W,D,H=24000,12000,8000
    block=cq.Workplane("XY").box(W,D,H*0.5).translate((0,0,H*0.25))
    parts.append((block, BLOCK_MOD))
    # full-width glazing upper, water side
    upper=cq.Workplane("XY").box(W,D,H*0.5).translate((0,0,H*0.75))
    glazing=cq.Workplane("XY").box(W-1200,300,H*0.4).translate((0,D/2-100,H*0.75))
    upper=upper.cut(cq.Workplane("XY").box(W-1200,400,H*0.42).translate((0,D/2-50,H*0.75)))
    parts.append((upper, BLOCK_MOD))
    parts.append((glazing, GLAZE_MOD))
    # cantilevered balcony
    balc=cq.Workplane("XY").box(W,2500,200).translate((0,D/2+1000,H*0.5))
    parts.append((balc, FASCIA_MOD))
    if not HQ: parts.append((cq.Workplane("XY").box(W,100,900).translate((0,D/2+2150,H*0.5+550)), FASCIA_MOD))
    # flat fascia roof
    parts.append((cq.Workplane("XY").box(W+400,D+400,250).translate((0,0,H+50)), FASCIA_MOD))
    if HQ: parts += _hq_b03(W, D, H)
    return "b", "24000 x 12000 x 8000mm", parts

def b04():  # outdoor boat rack, six eights on edge  18x3x3.2
    p=[]
    p.append((box(18000,3000,150,(0,0,75)), CONCRETE))            # concrete pad
    for x in (-8000,-2700,2700,8000):                            # frame uprights
        for y in (-1000,1000):
            p.append((box(150,150,3100,(x,y,1550)), RACK_FRAME))
    for z in (900,1900,2900):                                    # horizontal bearers
        for y in (-1000,1000):
            p.append((box(17000,120,120,(0,y,z)), RACK_FRAME))
    for lvl,z in enumerate((1050,2050,3050)):                    # six eights (2 per level)
        for yo in (-1000,1000):
            hull=ellipsoid(8500,180,300,(0,yo,z))
            p.append((hull, HULL_WHITE))
    return "b","18000 x 3000 x 3200mm",p

def b05():  # coursed stone quay wall  8x1.2x3 (tiles)
    p=[]
    p.append((box(8000,1200,2700,(0,0,1350)), QUAY_STONE))
    for z in range(400,2600,450):                               # coursing grooves
        p.append((box(8000,1240,60,(0,0,z)), QUAY_COPE))
    p.append((box(8000,1400,300,(0,0,2850)), QUAY_COPE))         # coping course
    for xo in (-2500,2500):                                      # mooring rings on face
        p.append((cq.Solid.makeTorus(160,30,cq.Vector(xo,600,1900),cq.Vector(0,1,0)), QUAY_RING))
    p.append((box(500,700,2400,(3400,150,1200)), QUAY_RING))     # ladder recess
    for z in range(300,2400,400):
        p.append((box(600,120,60,(3400,650,z)), QUAY_COPE))      # ladder rungs
    return "b","8000 x 1200 x 3000mm (tiles)",p

def b06():  # four-storey brick wharf warehouse  28x16x16
    p=[]
    p.append((box(28000,16000,15000,(0,0,7500)), WHARF_BRK))
    p.append((gable(28000,16000,15000,16500,0,0,0), MILL_ROOF))  # low-pitch roof
    for z in (2200,5800,9400,13000):                            # stacked loading doors (centre)
        p.append((box(2600,300,3000,(0,8000,z)), WDOOR))
        for xo in (-9000,-4500,4500,9000):                      # segmental windows each floor
            p.append((box(1400,120,1800,(xo,8020,z)), MILL_SILL))
    p.append((box(1200,3000,600,(0,9500,15200)), HOIST))        # projecting hoist beam
    p.append((box(500,500,900,(0,10600,14900)), HOIST))         # hoist wheel housing
    return "b","28000 x 16000 x 16000mm",p

def b07():  # fixed luffing quay crane on portal base  12x6x18
    p=[]
    for x in (-4500,4500):                                       # portal legs on rails
        for y in (-2200,2200):
            p.append((strut((x,y,0),(x,y,8000),350), CRANE_STL))
    p.append((box(11000,5500,700,(0,0,300)), CRANE_HOUSE))       # rail base sleeper
    p.append((box(5000,5000,4000,(0,0,10000)), CRANE_HOUSE))     # slew / machinery house
    p.append((strut((0,0,12000),(0,-2000,12000),400), CRANE_STL))# counterweight arm (back)
    p.append((box(2200,2200,2200,(0,-2600,12000)), CRANE_HOUSE)) # counterweight
    p.append((strut((0,1500,12000),(0,10000,17000),350), CRANE_STL))  # luffing jib
    p.append((strut((0,9500,16800),(0,9500,13500),60), CRANE_STL))    # hoist rope
    p.append((box(500,500,700,(0,9500,13200)), CRANE_HOUSE))     # hook block
    return "b","12000 x 6000 x 18000mm",p

def b08():  # marina pontoon cluster  40x25x2
    p=[]
    p.append((box(40000,2500,300,(0,-11000,150)), PONTOON_DECK)) # spine walkway
    random.seed(71)
    for i in range(7):                                          # radiating finger pontoons
        x=-16000+i*5500
        p.append((box(1800,20000,250,(x,200,125)), PONTOON_DECK))
        for yo in (-6000,4000):                                 # small craft either side
            col=HULL_WHITE if (i+ (0 if yo<0 else 1))%2 else HULL_TRIM
            p.append((ellipsoid(3000,900,700,(x+2200,yo,350)), col))
    p.append((box(2500,2500,2600,(-19000,-11000,1300)), CRANE_HOUSE))  # fuel point at head
    p.append((cyl(200,1200,(-19000,-9200,300)), CRANE_STL))     # fuel pump
    return "b","40000 x 25000 x 2000mm",p
