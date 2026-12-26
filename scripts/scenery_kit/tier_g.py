"""Tier G: additional generic archetypes (#229).

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .palette import (  # noqa: F401
    CROWN,
    DAM_CONC,
    DAM_GATE,
    DAM_WET,
    DD_DECK,
    DD_STEEL,
    FOOT_RAIL,
    FOOT_TIMBER,
    GLASS,
    ISLET_RIM,
    ISLET_SAND,
    ISLET_SCRUB,
    LH_BASE,
    LH_LANT,
    LH_TOWER,
    MULLION,
    OT_CONC,
    OT_RAIL,
    PIPE,
    PS_BAND,
    PS_CLAD,
    PS_STACK,
    TRAM_CONC,
    TRAM_MAST,
    TRESTLE,
    WM_STEEL,
    WM_VANE,
    WT_BRK,
    WT_ROOF,
    WT_TANKM,
)
from .core import (  # noqa: F401
    box,
    cone,
    cyl,
    ellipsoid,
    gable,
    strut,
)

def g01():  # near-field downtown high-rise ~90m
    p=[]; H=90000
    p.append((box(24000,24000,H,(0,0,H/2)), GLASS))
    for z in range(4000,int(H),4000):                          # mullion floor bands
        p.append((box(24200,24200,300,(0,0,z)), MULLION))
    for xo in (-12100,12100):                                  # corner mullions
        p.append((box(200,24200,H,(xo,0,H/2)), MULLION))
    p.append((box(20000,20000,3000,(0,0,H+1500)), CROWN))      # plant deck / setback crown
    p.append((box(8000,8000,4000,(0,0,H+5000)), CROWN))
    return "g","24 x 24 x 90m",p

def g02():  # double-decker road-over-rail bridge
    p=[]; L=120000; ys=(-6000,6000)
    p.append((box(L,14000,1200,(0,0,20000)), DD_DECK))         # upper (road) deck
    p.append((box(L,12000,1000,(0,0,11000)), DD_DECK))         # lower (rail) deck
    for x in (-40000,0,40000):                                 # pylons
        for y in ys:
            p.append((strut((x,y,0),(x,y,21000),700), DD_STEEL))
    for x in (-40000,0,40000):                                 # portal + lattice between decks
        p.append((strut((x,-6000,20500),(x,6000,20500),600), DD_STEEL))
        for y in ys:
            p.append((strut((x,y,11000),(x,y,20000),300), DD_STEEL))
    return "g","120 x 14 x 22m",p

def g03():  # utility pipeline bridge on a trestle
    p=[]; L=45000
    for x in range(-18000,18001,6000):                         # trestle bents
        for y in (-1000,1000):
            p.append((strut((x,y,0),(x,y,4000),200), TRESTLE))
        p.append((strut((x,-1000,4000),(x,1000,4000),200), TRESTLE))
    p.append((cyl(500,L,(0,0,0)).rotate((0,0,0),(0,1,0),90).translate((-L/2,0,4600)), PIPE))  # insulated pipe run
    p.append((box(L,1400,120,(0,0,4200)), TRESTLE))            # walkway
    for x in range(-20000,20001,3000):
        p.append((box(60,60,900,(x,900,4600)), FOOT_RAIL))     # walkway rail
    return "g","45 x 3 x 6m",p

def g04():  # light-rail tram viaduct
    p=[]; L=60000
    p.append((box(L,8000,1400,(0,0,9000)), TRAM_CONC))         # deck
    for x in range(-24000,24001,12000):
        p.append((box(2000,3000,8000,(x,0,4000)), TRAM_CONC))  # piers
    for x in range(-26000,26001,13000):                        # catenary masts + wire
        p.append((strut((x,0,9700),(x,0,15000),150), TRAM_MAST))
    p.append((strut((-28000,0,14500),(28000,0,14500),60), TRAM_MAST))
    return "g","60 x 8 x 10m",p

def g05():  # timber footbridge
    p=[]; L=24000
    p.append((box(L,2400,300,(0,0,3600)), FOOT_TIMBER))        # deck
    for x in (-11000,0,11000):                                 # piers/abutments
        p.append((box(1200,2400,3600,(x,0,1800)), FOOT_TIMBER))
    for x in range(-11000,11001,2000):                         # balusters both sides
        for y in (-1150,1150):
            p.append((box(80,80,900,(x,y,4200)), FOOT_RAIL))
    for y in (-1150,1150):
        p.append((box(L,80,80,(0,y,4650)), FOOT_RAIL))         # top rail
    return "g","24 x 2.4 x 4m",p

def g06():  # concrete gravity dam
    p=[]; L=120000
    face=(cq.Workplane("YZ").polyline([(0,0),(0,24000),(6000,24000),(20000,2000),(20000,0),(0,0)]).close()
          .extrude(L).translate((-L/2,-10000,0)))
    p.append((face, DAM_CONC))
    for x in range(-50000,50001,12000):                        # stepped spillway face + sluice gates
        p.append((box(9000,400,16000,(x,-9000,10000)), DAM_GATE))
    p.append((box(L,2000,24000,(0,-6000,12000)), DAM_WET))     # wet spill band
    p.append((box(L,3000,600,(0,5500,24000)), OT_RAIL))        # crest walkway rail
    p.append((box(L+4000,40000,1500,(0,15000,750)), DAM_WET))  # stilling basin water
    return "g","120 x 20 x 24m",p

def g07():  # harbour lighthouse
    p=[]
    p.append((box(9000,9000,2500,(0,0,1250)), LH_BASE))        # pier base
    p.append((cone(2000,1400,9000,(0,0,2500)), LH_TOWER))      # tapered tower
    p.append((cyl(1700,600,(0,0,11500)), OT_RAIL))             # gallery
    p.append((cyl(1200,1600,(0,0,12100)), LH_LANT))            # lantern housing
    p.append((cone(1300,120,900,(0,0,13700)), LH_BASE))        # cap
    return "g","dia 4 x 12m",p

def g08():  # Dutch steel wind pump (windmotor)
    p=[]; H=14000
    legs=[(-2000,-2000),(2000,-2000),(2000,2000),(-2000,2000)]
    top=[(-500,-500),(500,-500),(500,500),(-500,500)]
    for (lx,ly),(tx,ty) in zip(legs,top):
        p.append((strut((lx,ly,0),(tx,ty,H),150), WM_STEEL))
    for z in range(3000,H,3500):                               # bracing rings
        f=1-z/H; s=2000*(0.25+0.75*f)
        c=[(-s,-s),(s,-s),(s,s),(-s,s)]
        for a,b in zip(c,c[1:]+c[:1]):
            p.append((strut((a[0],a[1],z),(b[0],b[1],z),80), WM_STEEL))
    hubz=H+300
    for i in range(18):                                        # many-bladed fan wheel (faces +Y)
        ang=i*20
        bl=box(180,80,2400,(0,0,1300)).rotate((0,0,0),(0,1,0),ang).translate((0,-600,hubz))
        p.append((bl, WM_STEEL))
    p.append((cyl(400,600,(0,0,hubz)).rotate((0,0,hubz),(1,0,0),90).translate((0,0,0)), WM_STEEL))
    p.append((box(300,3000,1600,(0,1600,hubz)), WM_VANE))      # tail vane
    return "g","dia 5 x 14m, wheel dia 5m",p

def g09():  # riverside power-station with flue stack
    p=[]
    p.append((box(40000,24000,20000,(0,0,10000)), PS_CLAD))    # plant hall
    p.append((gable(40000,24000,20000,23000,0,0,0), DD_STEEL))
    for z in (6000,11000,16000):                               # banked louvres
        p.append((box(40200,60,2500,(0,12020,z)), TRAM_MAST))
    p.append((cyl(2000,45000,(15000,-8000,0)), PS_STACK))      # tall round flue stack
    p.append((cyl(2100,2500,(15000,-8000,40000)), PS_BAND))    # stack band
    return "g","40 x 24 x 20m, stack 45m",p

def g10():  # observation / heritage tower
    p=[]; H=28000
    p.append((cone(3200,2200,H,(0,0,0)), OT_CONC))             # tapered shaft
    p.append((cyl(5000,800,(0,0,H-2000)), OT_CONC))            # cantilevered viewing deck
    p.append((cyl(5100,900,(0,0,H-1100)), OT_RAIL))            # deck rail band
    p.append((cyl(4600,700,(0,0,H-1200)), GLASS))              # glazing under deck
    p.append((cyl(180,6000,(0,0,H)), OT_RAIL))                 # mast
    return "g","dia 6 x 28m",p

def g11():  # European masonry water tower
    p=[]; H=32000
    p.append((cone(2500,3600,24000,(0,0,0)), WT_BRK))          # tapered shaft (flares to tank)
    p.append((cyl(5000,6000,(0,0,24000)), WT_TANKM))           # corbelled tank drum
    p.append((cyl(5200,600,(0,0,24000)), WT_BRK))              # corbel course
    p.append((cone(5200,300,4000,(0,0,30000)), WT_ROOF))       # conical roof
    for i in range(8):                                         # small tank windows
        ang=math.radians(i*45); x=5000*math.cos(ang); y=5000*math.sin(ang)
        p.append((box(500,300,1200,(x,y,27000)).rotate((x,y,0),(x,y,1),math.degrees(ang)), OT_RAIL))
    return "g","dia 10 x 32m",p

def g12():  # low sandy lagoon islet
    p=[]
    p.append((ellipsoid(15000,7500,1400,(0,0,0)), ISLET_SAND))
    p.append((ellipsoid(15400,7900,400,(0,0,-200)), ISLET_RIM))   # rock rim at waterline
    import random as _r; _r.seed(91)
    for i in range(7):                                           # low scrub clumps, no tall canopy
        x=_r.uniform(-11000,11000); y=_r.uniform(-4500,4500)
        p.append((ellipsoid(_r.uniform(1500,2600),_r.uniform(1200,2000),_r.uniform(900,1500),(x,y,1200)), ISLET_SCRUB))
    return "g","30 x 15 x 3m (sits in water)",p


def g13():  # free-standing industrial chimney, brick, 60 m (`chimney` landmarks)
    # The built form's `chimney` landmarks were drawn with the observation
    # tower (a viewing deck on top). A works chimney: a tapered round brick
    # shaft, a plinth, dark iron bands every 12 m and a corbelled cap,
    # 16-sided (a round shaft's silhouette at a fraction of the triangles).
    from .core import _frustum
    p = []
    H = 60000
    N = 16
    p.append((_frustum(3200, 3200, 3000, (0, 0, 0), n=N), WT_BRK))              # plinth
    p.append((_frustum(2600, 1500, H - 3000, (0, 0, 3000), n=N), WT_BRK))        # tapered shaft
    for z in range(12000, H - 3000, 12000):                                      # iron bands
        r = 2600 - (2600 - 1500) * (z - 3000) / (H - 3000)
        p.append((_frustum(r + 80, r + 80, 400, (0, 0, z), n=N), OT_RAIL))
    p.append((_frustum(1800, 1800, 1200, (0, 0, H - 1200), n=N), WT_BRK))        # corbelled cap
    p.append((_frustum(1850, 1850, 250, (0, 0, H - 250), n=N), OT_RAIL))         # cap band
    return "g", "dia 6.4 x 60m", p


def g14():  # guyed radio mast, 80 m (`mast` landmarks)
    # `mast` landmarks borrowed the power pylon, cross-arms and all. A radio
    # or TV mast: a slim triangular lattice in red and white bands, guyed at
    # three levels to three anchors. Thin parts: at a distance a line.
    from .core import _frustum
    p = []
    H = 80000
    R = 700                                  # leg circle radius (1.2 m face)
    legs = [(R * math.cos(math.radians(a)), R * math.sin(math.radians(a))) for a in (90, 210, 330)]
    band = 10000
    for i, z0 in enumerate(range(0, H, band)):
        colour = "#C8102E" if i % 2 == 0 else "#F2F2F0"
        for (x, y) in legs:
            p.append((box(160, 160, band, (x, y, z0 + band / 2)), colour))
        for z in range(z0 + 2500, z0 + band, 2500):                     # horizontal ties
            for k in range(3):
                (x1, y1), (x2, y2) = legs[k], legs[(k + 1) % 3]
                mx, my = (x1 + x2) / 2, (y1 + y2) / 2
                L = math.hypot(x2 - x1, y2 - y1)
                ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
                p.append((box(L, 80, 80, (mx, my, z)).rotate((mx, my, z), (mx, my, z + 1), ang), colour))
    p.append((_frustum(250, 250, 4000, (0, 0, H), n=6), "#F2F2F0"))       # antenna
    for level in (25000, 50000, 75000):                                # guys to three anchors 40 m out
        for a in (90, 210, 330):
            ax, ay = 40000 * math.cos(math.radians(a)), 40000 * math.sin(math.radians(a))
            sx, sy = R * math.cos(math.radians(a)), R * math.sin(math.radians(a))
            dx, dy, dz = ax - sx, ay - sy, -level
            L = math.sqrt(dx * dx + dy * dy + dz * dz)
            p.append((_frustum(40, 40, L, (sx, sy, level), (dx / L, dy / L, dz / L), n=4), "#8A9096"))
    for a in (90, 210, 330):                                           # anchor blocks
        p.append((box(1500, 1500, 600, (40000 * math.cos(math.radians(a)), 40000 * math.sin(math.radians(a)), 300)), "#B0ACA4"))
    return "g", "lattice 1.2 x 80m, guys 40m out", p
