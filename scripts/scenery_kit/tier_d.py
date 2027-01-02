"""Tier D: regional architecture kits (US, GB, NL, CE, IT and the D4 gap-fillers).

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .palette import (  # noqa: F401
    OSM_COM_GLAZE,
    BARN_RF,
    BARN_ST,
    BLOCK_MOD,
    CANVAS,
    CAST_BRK,
    CAST_RF,
    CAST_ST,
    CE_DOME,
    CE_REN,
    CE_TRIM,
    CHIM,
    CH_RF,
    CLAP_US,
    CLOCK,
    COL_US,
    COT_DOOR,
    COT_RF,
    COT_RUB,
    CTOWER_RF,
    CTOWER_ST,
    DOME_CU,
    EMB_BAL,
    EMB_ST,
    FASCIA_MOD,
    FRAME_STL,
    GANTRY,
    GLAZE_MOD,
    LIME,
    LOCK_BEAM,
    LOCK_GATE,
    LOCK_MAS,
    LOUVRE,
    MARQ_POLE,
    MILL_BASE,
    MILL_BRK,
    MILL_ROOF,
    MILL_SILL,
    NL_BRK,
    NL_GABLE,
    NL_PILE,
    NL_REED,
    NL_SHUT,
    OAK_BARK,
    OAK_FOL,
    PAL_CORN,
    PAL_OCH,
    PAL_SHUT,
    PANEL,
    PBALC,
    PJOINT,
    PUB_REN,
    PUB_SIGN,
    PUB_TRIM,
    RAG,
    ROOF_US,
    SAIL,
    SIGN_G,
    STOLP_BOARD,
    STOLP_BRK,
    STOLP_RF,
    TER_BRK,
    TER_SLATE,
    TER_STUC,
    THATCH,
    TRIM_US,
    TURBINE,
    VILLA_RF,
    VILLA_ST,
    VILLA_VER,
    WEIR_CONC,
    WEIR_GEAR,
    WEIR_HOUSE,
    WT_LEG,
    WT_TANK,
)
from .core import (  # noqa: F401
    box,
    cone,
    cyl,
    ellipsoid,
    gable,
    pyramid,
)

# --- D-US ---
def d_us_01():  # clapboard house 12x9x9
    p=[]
    p.append((box(12000,9000,5500,(0,0,2750)), CLAP_US))
    p.append((gable(12000,9000,5500,9000,0,0,0), ROOF_US))
    p.append((box(1200,300,2600,(0,4500,1300)), TRIM_US))     # door surround
    p.append((box(900,200,2200,(0,4550,1100)), COT_DOOR))     # door
    p.append((cyl(400,2200,(3800,0,8000)), CHIM))             # chimney
    return "d","12000 x 9000 x 9000mm (D-US)",p

def d_us_02():  # brick mill 70x20x22
    p=[]
    p.append((box(70000,20000,18000,(0,0,9000)), MILL_BRK))
    # low-pitch roof
    p.append((gable(70000,20000,18000,22000,0,0,0), MILL_ROOF))
    # sill bands (windows suggested)
    for z in (5000,9000,13000):
        p.append((box(70000,60,600,(0,10020,z)), MILL_SILL))
    # stair tower
    p.append((box(6000,6000,24000,(-30000,4000,12000)), MILL_BRK))
    # tall square chimney
    p.append((box(2600,2600,10000,(30000,-6000,23000)), MILL_BRK))
    return "d","70000 x 20000 x 22000mm (D-US)",p

def d_us_03():  # collegiate dome 45x30x28
    p=[]
    p.append((box(45000,30000,16000,(0,0,8000)), LIME))
    # portico: 6 Ionic columns + pediment (front +Y)
    for i in range(6):
        x=-11000+i*4400
        p.append((cyl(700,11000,(x,14500,0)), COL_US))
    p.append((box(16000,3000,2000,(0,15000,12000)), COL_US))      # entablature
    p.append((gable(16000,3000,12000,16000,0,15000,0), LIME))     # pediment
    # drum + copper dome
    p.append((cyl(6000,4000,(0,0,16000)), LIME))
    p.append((ellipsoid(6000,6000,5000,(0,0,20000)), DOME_CU))
    p.append((cyl(400,2000,(0,0,25000)), DOME_CU))               # finial
    return "d","45000 x 30000 x 28000mm (D-US)",p

def d_us_04():  # collegiate gothic tower 12x12x40
    p=[]
    p.append((box(12000,12000,36000,(0,0,18000)), CTOWER_ST))
    # corner pinnacles
    for xo in (-5500,5500):
        for yo in (-5500,5500):
            p.append((cone(900,80,4000,(xo,yo,36000)), CTOWER_RF))
    # louvred belfry band
    p.append((box(12200,12200,4000,(0,0,30000)), LOUVRE))
    # clock faces two sides
    for yo,cy in ((6100,0),(-6100,0)):
        p.append((box(2600,60,2600,(0,yo,26000)), CLOCK))
    return "d","12000 x 12000 x 40000mm (D-US)",p

def d_us_05():  # elevated water tower dia9 x26
    p=[]
    p.append((cyl(4500,7000,(0,0,17000)), WT_TANK))          # tank
    p.append((cone(4700,300,3500,(0,0,24000)), WT_TANK))     # conical roof
    for i in range(6):
        a=math.radians(i*60); x=3600*math.cos(a); y=3600*math.sin(a)
        p.append((box(300,300,17000,(x,y,8500)), WT_LEG))    # legs
    p.append((cyl(4900,300,(0,0,17000)), WT_LEG))            # walkway ring base
    return "d","dia 9000 x 26000mm (D-US)",p

def d_us_06():  # highway sign gantry 20x2x8
    p=[]
    for xo in (-9000,9000):
        p.append((box(500,500,8000,(xo,0,4000)), GANTRY))
    p.append((box(20000,600,1200,(0,0,7500)), GANTRY))       # truss beam
    p.append((box(9000,150,3000,(0,-400,6200)), SIGN_G))     # green sign
    return "d","20000 x 2000 x 8000mm (D-US)",p

# --- D-GB ---
def d_gb_01():  # brick terrace of 4  24x8x10
    p=[]
    p.append((box(24000,8000,7000,(0,0,3500)), TER_BRK))
    p.append((gable(24000,8000,7000,10000,0,0,0), TER_SLATE))
    for i in range(4):
        x=-9000+i*6000
        p.append((box(2400,1200,2600,(x,4600,2200)), TER_STUC))   # bay window
        p.append((box(900,900,3000,(x,0,10500)), CHIM))           # party chimney
    p.append((box(24000,200,900,(0,4700,700)), TER_STUC))         # front wall
    return "d","24000 x 8000 x 10000mm (D-GB)",p

def d_gb_02():  # parish church square tower 32x14x24
    p=[]
    p.append((box(20000,14000,10000,(-4000,0,5000)), RAG))        # nave
    p.append((gable(20000,14000,10000,14000,-4000,0,0), CH_RF))
    p.append((box(9000,9000,22000,(-13000,0,11000)), RAG))        # west tower
    for xo in (-16500,-9500):
        for yo in (-4000,4000):
            p.append((cone(700,60,2600,(xo,yo,22000)), CH_RF))    # pinnacles
    p.append((box(9200,9200,3000,(-13000,0,18000)), LOUVRE))      # belfry louvres
    p.append((box(2200,60,2200,(-13000,4700,15000)), CLOCK))      # clock
    return "d","32000 x 14000 x 24000mm (D-GB)",p

def d_gb_03():  # riverside pub 16x11x9
    p=[]
    p.append((box(16000,11000,6500,(0,0,3250)), PUB_REN))
    p.append((gable(16000,11000,6500,9000,0,0,0), TER_SLATE))
    p.append((box(3000,400,1400,(0,5500,4500)), PUB_TRIM))        # fascia band
    p.append((box(1600,120,1000,(6000,5600,3500)), PUB_SIGN))     # hanging sign
    p.append((cyl(80,1200,(6800,5600,3900)), PUB_TRIM))           # sign bracket
    # terrace with benches + parasols
    p.append((box(9000,4000,120,(0,8000,60)), MARQ_POLE))
    for xo in (-2500,2500):
        p.append((box(1600,400,700,(xo,8000,400)), MARQ_POLE))    # benches
        p.append((cone(1400,80,900,(xo,8000,2200)), CANVAS))      # parasols
        p.append((cyl(50,1800,(xo,8000,900)), WT_LEG))
    return "d","16000 x 11000 x 9000mm (D-GB)",p

def d_gb_04():  # stone cottage 10x7x7
    p=[]
    p.append((box(10000,7000,3500,(0,0,1750)), COT_RUB))
    p.append((gable(10000,7000,3500,7000,0,0,0), COT_RF))
    p.append((box(1600,2000,1600,(1500,0,4200)), COT_RF))         # dormer
    p.append((box(900,200,1900,(0,3550,950)), COT_DOOR))          # door
    p.append((box(800,800,1600,(-4000,0,7000)), COT_RUB))         # gable chimney
    return "d","10000 x 7000 x 7000mm (D-GB)",p

def d_gb_05():  # stone barn 18x9x8
    p=[]
    body=cq.Workplane("XY").box(18000,9000,5000).translate((0,0,2500))
    body=body.cut(cq.Workplane("XY").box(4000,3000,4200).translate((0,4600,2100)))  # cart opening
    p.append((body, BARN_ST))
    p.append((gable(18000,9000,5000,8000,0,0,0), BARN_RF))
    p.append((box(6000,3000,3200,(11000,0,1600)), BARN_ST))       # lean-to
    p.append((gable(6000,3000,3200,4200,11000,0,0), BARN_RF))
    return "d","18000 x 9000 x 8000mm (D-GB)",p

def d_gb_06():  # regatta marquee 20x10x6
    p=[]
    for xo in (-9000,-3000,3000,9000):
        for yo in (-4500,4500):
            p.append((cyl(120,4000,(xo,yo,2000)), MARQ_POLE))
    # peaked canvas roof (two gable slopes)
    p.append((gable(20000,10000,4000,6000,0,0,0), CANVAS))
    p.append((box(20000,10000,120,(0,0,4000)), CANVAS))          # eaves band
    # scalloped valance
    p.append((box(20000,200,600,(0,5000,3700)), CANVAS))
    return "d","20000 x 10000 x 6000mm (D-GB)",p

# --- D-NL ---
def d_nl_01():  # gabled canal house 6x12x16
    p=[]
    p.append((box(6000,12000,15000,(0,0,7500)), NL_BRK))
    # stepped gable (front +Y)
    for i,(w,z) in enumerate([(6000,15200),(4400,16000),(2800,16800),(1400,17600)]):
        p.append((box(w,600,900,(0,5700,z-450)), NL_GABLE))
    p.append((box(400,1400,400,(0,6200,17400)), NL_BRK))         # hoist beam
    # shuttered windows
    for z in (4000,8000,12000):
        for xo in (-1400,1400):
            p.append((box(700,80,1500,(xo,5980,z)), NL_SHUT))
    p.append((box(2400,1200,600,(0,6200,300)), NL_GABLE))        # stoop
    return "d","6000 x 12000 x 16000mm (D-NL)",p

def d_nl_02():  # polder windmill dia12 x22, sails dia26
    p=[]
    p.append((cone(6000,5000,4000,(0,0,0)), MILL_BASE))         # brick base
    # octagonal tapered thatched body
    body=(cq.Workplane("XY").polygon(8,10000).workplane(offset=15000).polygon(8,6000).loft())
    p.append((body.val().translate((0,0,4000)), THATCH))
    p.append((cone(3200,300,2500,(0,0,19000)), MILL_BASE))      # cap
    # 4 lattice sails (cross) in XZ plane facing +Y, at hub z=17000
    hub=17000
    for ang in (0,90,180,270):
        arm=box(1400,300,13000,(0,-800,0))
        arm=arm.rotate((0,0,0),(0,1,0),ang).translate((0,-900,hub))
        p.append((arm, SAIL))
    p.append((box(400,3000,400,(0,-900,hub)), MILL_BASE))       # tailpole hint
    return "d","dia 12000 x 22000mm, sails dia 26000 (D-NL)",p

def d_nl_03():  # stolpboerderij 24x24x14
    p=[]
    p.append((box(24000,24000,5000,(0,0,2500)), STOLP_BRK))
    p.append((box(24000,24000,3000,(0,0,6000)), STOLP_BOARD))   # green boarding band
    p.append((pyramid(25000,25000,7500,7000,0,0), STOLP_RF))    # huge pyramidal roof
    for xo in (-8000,-2700,2700,8000):
        p.append((box(2000,200,3500,(xo,12000,1750)), STOLP_RF))  # stable doors
    return "d","24000 x 24000 x 14000mm (D-NL)",p

def d_nl_04():  # canal lock (sluis) 30x12x6
    p=[]
    for yo in (-4500,4500):
        p.append((box(30000,3000,6000,(0,yo,3000)), LOCK_MAS))  # chambers
    for xo in (-13000,13000):
        p.append((box(1000,6000,5000,(xo,0,2500)), LOCK_GATE))  # mitre gates
        p.append((box(6000,300,300,(xo-2500,0,5200)), LOCK_BEAM))  # balance beams
    p.append((box(2000,12000,400,(0,0,6000)), LOCK_BEAM))       # walkway
    for xo in (-13000,13000):
        for yo in (-5500,5500):
            p.append((cyl(300,700,(xo,yo,6000)), LOCK_GATE))    # bollards
    return "d","30000 x 12000 x 6000mm (D-NL)",p

def d_nl_05():  # wind turbine rotor dia90 hub85
    p=[]
    p.append((cone(2500,1200,85000,(0,0,0)), TURBINE))          # tapered tower
    p.append((box(4000,2000,2200,(0,-1500,85000)), TURBINE))    # nacelle
    for ang in (90,210,330):
        blade=box(2200,400,45000,(0,0,22000))
        blade=blade.rotate((0,0,0),(0,1,0),ang).translate((0,-2600,85000))
        p.append((blade, TURBINE))
    return "d","rotor dia 90000, hub 85000mm (D-NL)",p

def d_nl_06():  # reed bank edge 8x3x1.5
    p=[]
    bank=(cq.Workplane("YZ").polyline([(0,0),(0,1500),(3000,300),(3000,0),(0,0)]).close()
          .extrude(8000).translate((-4000,-1500,0)))
    p.append((bank, NL_PILE))
    for xo in range(-3600,3601,600):
        p.append((box(120,120,1600,(xo,-1400,300)), NL_PILE))   # piles
    reeds=None; random.seed(9)
    for i in range(40):
        x=random.uniform(-3800,3800); y=random.uniform(-1300,200)
        r=cq.Workplane("XY").rect(18,18).extrude(random.uniform(900,1400)).translate((x,y,600))
        reeds=r if reeds is None else reeds.union(r)
    p.append((reeds, NL_REED))
    return "d","8000 x 3000 x 1500mm (D-NL, tiles)",p

# --- D-CE ---
def d_ce_01():  # baroque onion church 28x16x37
    p=[]
    p.append((box(28000,16000,16000,(0,0,8000)), CE_REN))
    p.append((gable(28000,16000,16000,20000,0,0,0), VILLA_RF))
    # The tower stands in the nave and clears its 20 m ridge by a belfry storey:
    # a bare 22 m shaft showed 2 m of blank wall under a dome wider than itself.
    tx, th = -9000, 27000
    p.append((box(7000,7000,th,(tx,0,th/2)), CE_REN))             # tower
    for z in (20600, th-450):                                     # cornice bands
        p.append((box(7500,7500,500,(tx,0,z)), CE_TRIM))
    for sx in (-1, 1):                                            # corner pilasters
        for sy in (-1, 1):
            p.append((box(700,700,th-500,(tx+sx*3250,sy*3250,(th-500)/2)), CE_TRIM))
    # Each face: a clock under the belfry and an arched louvred opening in it.
    for f in range(4):
        ax = f < 2
        sg = 1 if f % 2 == 0 else -1
        def on_face(off, w, h, z, depth):   # a slab proud of face f
            cx = tx + (0 if ax else sg*(3500+off))
            cy = sg*(3500+off) if ax else 0
            return box(w if ax else depth, depth if ax else w, h, (cx, cy, z))
        p.append((on_face(20, 2000, 2700, 24200, 40), LOUVRE))     # belfry opening
        def disc(rad, depth, z, off):   # a thin cylinder lying on face f
            cx = tx + (0 if ax else sg*(3500+off)); cy = sg*(3500+off) if ax else 0
            nrm = cq.Vector(0, sg, 0) if ax else cq.Vector(sg, 0, 0)
            return cq.Solid.makeCylinder(rad, depth, cq.Vector(cx, cy, z) - nrm*(depth/2), nrm)
        p.append((disc(1000, 40, 25550, 20), LOUVRE))             # its round head
        p.append((disc(1300, 30, 21900, 15), CE_TRIM))            # clock surround
        p.append((disc(1050, 30, 21900, 45), CLOCK))              # clock face
    # Drum, bulb narrower than the shaft, neck, lantern and spike.
    p.append((cyl(2900,1500,(tx,0,th)), CE_REN))                  # drum
    p.append((cyl(3100,300,(tx,0,th+1500)), CE_TRIM))             # drum cornice
    p.append((ellipsoid(3300,3300,3000,(tx,0,th+4000)), CE_DOME))  # bulbous onion
    p.append((cyl(800,800,(tx,0,th+6700)), CE_DOME))              # neck
    p.append((cyl(900,1000,(tx,0,th+7400)), CE_TRIM))             # lantern
    p.append((ellipsoid(1000,1000,500,(tx,0,th+8500)), CE_DOME))  # lantern cap
    p.append((cone(220,20,1500,(tx,0,th+8800)), CE_DOME))         # spike
    return "d","28000 x 16000 x 37300mm (D-CE)",p

def d_ce_02():  # panelak slab 60x14x26
    p=[]
    p.append((box(60000,14000,26000,(0,0,13000)), PANEL))
    for i in range(8):
        z=1600+i*3100
        p.append((box(60200,14200,200,(0,0,z)), PJOINT))        # floor joints
        p.append((box(60000,600,900,(0,7000,z+800)), PBALC))    # balcony band
    for xo in range(-27000,27001,6000):
        p.append((box(200,14200,26000,(xo,0,13000)), PJOINT))   # vertical joints
    # Two windows in every 6 m panel on every floor of both long faces, one in
    # each 3 m end panel; the gable ends stay blank, as on the real slabs. The
    # LOD0 window pass's 3.25 m storeys missed the 3.1 m joints and left only
    # the top floor glazed. Flat panes in the window sentinel blue (the
    # shader draws frames on them), 20 mm proud.
    def pane(xc, ys, zc, ww, wh):
        y = ys * (7000 + 20)
        pts = [(xc - ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc - wh / 2), (xc + ww / 2, y, zc + wh / 2), (xc - ww / 2, y, zc + wh / 2)]
        if ys > 0:
            pts.reverse()
        return cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in pts], close=True))
    for sx in (-1, 1):   # the blank gable ends: a cladding skin the window pass leaves alone
        p.append((box(100,14000,26000,(sx*30050,0,13000)), PANEL))
    centres = [-28500] + [c + s for c in range(-24000, 24001, 6000) for s in (-1500, 1500)] + [28500]
    for i in range(8):
        zc = 1600 + i * 3100 + 1500
        for ys in (1, -1):
            for xc in centres:
                p.append((pane(xc, ys, zc, 1600, 1500), OSM_COM_GLAZE))
    return "d","60000 x 14000 x 26000mm (D-CE)",p

def d_ce_03():  # riverside villa 16x14x14
    p=[]
    p.append((box(16000,14000,9000,(0,0,4500)), VILLA_ST))
    p.append((pyramid(17000,15000,9000,4000,0,0), VILLA_RF))    # hipped roof
    p.append((box(4000,4000,13000,(-6000,-5000,6500)), VILLA_ST))  # corner tower
    p.append((cone(2900,80,4000,(-6000,-5000,13000)), VILLA_RF))   # spirelet
    p.append((box(9000,2500,3200,(0,8000,1600)), VILLA_VER))    # veranda facing water
    return "d","16000 x 14000 x 14000mm (D-CE)",p

def d_ce_04():  # hydro weir house 40x12x12
    p=[]
    p.append((box(40000,12000,4000,(0,0,2000)), WEIR_CONC))     # weir sill
    for xo in (-13000,0,13000):
        p.append((box(2000,12000,5000,(xo,0,2500)), WEIR_CONC)) # piers
    p.append((box(40000,8000,4000,(0,0,8000)), WEIR_HOUSE))     # machine house
    p.append((gable(40000,8000,4000,11000,0,0,0), WEIR_GEAR))
    p.append((box(42000,1200,1200,(0,-5000,6500)), WEIR_GEAR))  # gantry
    return "d","40000 x 12000 x 12000mm (D-CE)",p

# --- D-IT ---
def d_it_01():  # po palazzo 30x18x22
    p=[]
    body=cq.Workplane("XY").box(30000,18000,20000).translate((0,0,10000))
    # ground-floor arcade (front +Y)
    for i in range(5):
        x=-12000+i*6000
        arch=(cq.Workplane("XZ").moveTo(x-2000,0).lineTo(x-2000,3500)
              .threePointArc((x,5000),(x+2000,3500)).lineTo(x+2000,0).close()
              .extrude(-4000).translate((0,9000+2000,0)))
        body=body.cut(arch)
    p.append((body, PAL_OCH))
    for z in (8000,12000,16000):                                # shuttered windows
        for i in range(5):
            x=-12000+i*6000
            p.append((box(1600,80,2600,(x,9020,z)), PAL_SHUT))
    p.append((box(31000,19000,1200,(0,0,20600)), PAL_CORN))     # deep cornice
    p.append((pyramid(31000,19000,21200,2500,0,0), CAST_RF))    # shallow hipped roof
    return "d","30000 x 18000 x 22000mm (D-IT)",p

def d_it_02():  # castello valentino 60x45x30
    p=[]
    p.append((box(60000,45000,18000,(0,0,9000)), CAST_BRK))
    for xo in (-27000,27000):
        for yo in (-19000,19000):
            p.append((box(9000,9000,26000,(xo,yo,13000)), CAST_ST))     # corner towers
            p.append((pyramid(9500,9500,26000,7000,xo,yo), CAST_RF))    # pavilion roofs
    p.append((pyramid(60000,45000,18000,9000,0,0), CAST_RF))            # main roof
    p.append((box(50000,8000,1500,(0,24000,750)), EMB_ST))             # river terrace
    return "d","60000 x 45000 x 30000mm (D-IT)",p

# ============================================================
# #712 slice 2c-2 — fills the D4 minimum-kit gaps (small shop,
# pure mid-rise office, orchard tree row) left from slice 2c-1,
# so `town` / `small-city` segments pick up a generic retail /
# commercial frontage alongside the regional heroes.
# ============================================================
def d_gb_07():  # small corner shop with awning 8x7x6
    p=[]
    p.append((box(8000,7000,5500,(0,0,2750)), TER_BRK))                # brick body
    p.append((gable(8000,7000,5500,6000,0,0,0), TER_SLATE))            # slate roof
    # ground-floor shopfront on +Y face (street)
    p.append((box(6400,80,2800,(0,3540,1400)), GLAZE_MOD))             # shopfront glazing
    p.append((box(6600,150,500,(0,3600,3000)), PUB_TRIM))              # fascia band
    p.append((box(6000,140,220,(0,3620,3200)), PUB_SIGN))              # sign band (painted)
    # retractable awning, tilted down over the pavement
    aw = box(5600,1800,80,(0,0,0)).rotate((0,0,0),(1,0,0),-14).translate((0,4400,2650))
    p.append((aw, PUB_SIGN))
    # upstairs sash windows
    for xo in (-2400, 0, 2400):
        p.append((box(900,80,1200,(xo,3580,4400)), GLAZE_MOD))
    p.append((cyl(350,1400,(3300,0,6000)), CHIM))                      # chimney
    return "d","8000 x 7000 x 6000mm (D-GB)",p

def d_us_07():  # mid-rise commercial office 28x18x40
    p=[]
    # Main shaft: light panel cladding, tall and narrow.
    p.append((box(28000,18000,38000,(0,0,19000)), BLOCK_MOD))
    # A glass pane in every 3 m bay between the mullions on every one of the
    # ten storeys, all four faces, in the window sentinel blue: the shader
    # frames, glazes and furnishes each one. The dark GLAZE_MOD bands it
    # had read as plain wall (no glass, no windows), and the LOD0 window
    # pass glazed only the storey above them.
    def pane(ax, sgn, u, zc, ww, wh):
        if ax == "y":
            y = sgn * (9000 + 20)
            pts = [(u - ww / 2, y, zc - wh / 2), (u + ww / 2, y, zc - wh / 2), (u + ww / 2, y, zc + wh / 2), (u - ww / 2, y, zc + wh / 2)]
            if sgn > 0:
                pts.reverse()
        else:
            x = sgn * (14000 + 20)
            pts = [(x, u - ww / 2, zc - wh / 2), (x, u + ww / 2, zc - wh / 2), (x, u + ww / 2, zc + wh / 2), (x, u - ww / 2, zc + wh / 2)]
            if sgn < 0:
                pts.reverse()
        return cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in pts], close=True))
    for i in range(10):
        z = 2200 + i*3600
        for sgn in (-1, 1):
            for u in range(-10500, 10501, 3000):
                p.append((pane("y", sgn, u, z, 2700, 2200), OSM_COM_GLAZE))
            for u in range(-6000, 6001, 3000):
                p.append((pane("x", sgn, u, z, 2700, 2200), OSM_COM_GLAZE))
    # Vertical mullion strips front and back.
    for xo in range(-12000, 12001, 3000):
        p.append((box(200,18300,38000,(xo,0,19000)), FRAME_STL))
    # Corner piers in a slightly different tone.
    for xo in (-13500,13500):
        for yo in (-8500,8500):
            p.append((box(1200,1200,38000,(xo,yo,19000)), FASCIA_MOD))
    # Low ground-floor lobby canopy.
    p.append((box(29000,2400,300,(0,10200,2800)), FASCIA_MOD))
    # Roof plant / mechanical cowl.
    p.append((box(18000,12000,2200,(0,0,39200)), FRAME_STL))
    return "d","28000 x 18000 x 40000mm (D-US)",p

def d_it_04():  # orchard tree row 16x3x5 (rural, Italian stone-fruit style)
    # A line of 5 clipped crowns on short trunks over a low trellis.
    # Tier D because it reads as an authored farm element, not a wild tree.
    p=[]
    trellis_h = 1200
    # Low stone/earth strip under the row.
    p.append((box(16000,1600,300,(0,0,150)), EMB_ST))
    # Wire trellis: two horizontal rails on posts every 4m.
    for xo in (-8000,-4000,0,4000,8000):
        p.append((box(120,120,trellis_h+400,(xo,0,(trellis_h+400)/2)), OAK_BARK))
    for z in (700,1500):
        p.append((box(16200,80,40,(0,0,z)), FRAME_STL))
    # Five fruit trees in a line (short clear trunk, dense rounded crown).
    for i, xo in enumerate((-7000,-3500,0,3500,7000)):
        p.append((cone(220,160,1800,(xo,0,300)), OAK_BARK))            # trunk
        p.append((ellipsoid(1600,1600,1400,(xo,0,3200)), OAK_FOL))     # main crown
        # One asymmetric secondary mass per tree so the row is not perfectly uniform.
        off = 600 if i % 2 == 0 else -600
        p.append((ellipsoid(1100,1100,900,(xo+off,200,3800)), OAK_FOL))
    return "d","16000 x 3000 x 5000mm (D-IT, orchard row)",p

def d_it_03():  # arcaded embankment 30x8x8
    # The arcade is cut into the lower walk's water face (+Y, the steps' side).
    # A workplane on XZ extrudes towards -Y: from y = 4100 by 3100 the arches
    # stand 3 m deep in the wall. Extruded from -4100 they missed the wall and
    # the Murazzi stood as a blank stone box (2027-01-01).
    walk=cq.Workplane("XY").box(30000,8000,4000).translate((0,0,2000))
    for i in range(6):
        x=-12500+i*5000
        arch=(cq.Workplane("XZ").moveTo(x-1400,300).lineTo(x-1400,2200)
              .threePointArc((x,3000),(x+1400,2200)).lineTo(x+1400,300).close()
              .extrude(3100).translate((0,4100,0)))
        walk=walk.cut(arch)
    p=[(walk, EMB_ST)]
    # Each niche's back wall dark, as the Murazzi's doors and shaded vaults
    # read from the river: lit like the wall, the cut arches barely showed.
    for i in range(6):
        x=-12500+i*5000
        back=(cq.Workplane("XZ").moveTo(x-1400,300).lineTo(x-1400,2200)
              .threePointArc((x,3000),(x+1400,2200)).lineTo(x+1400,300).close()
              .extrude(80).translate((0,1080,0)))
        p.append((back, BARN_RF))
    p.append((box(30000,8000,3000,(0,0,5500)), EMB_ST))         # upper promenade
    p.append((box(30000,400,900,(0,3800,7500)), EMB_BAL))       # balustrade
    for xo in range(-13000,13001,3000):                          # stairs to water
        p.append((box(2000,1500,300,(xo,4200,300)), EMB_ST))
    return "d","30000 x 8000 x 8000mm (D-IT)",p
