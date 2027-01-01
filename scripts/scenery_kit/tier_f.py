"""Tier F: the generic biome kit (bank edges, landforms, scatter, water dressing, infrastructure, backdrop).

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import bisect, sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .config import HQ
from .palette import (  # noqa: F401
    ALGAE2,
    BENCH_END,
    BENCH_SLAT,
    BIN,
    BLACK,
    BLUFF,
    BOARDS,
    BOLLARD,
    BRAMBLE,
    BR_STEM,
    BUOY_YEL,
    CANOPY,
    CAP,
    CLIFF,
    CONCRETE,
    COPING,
    CRUISER_CAN,
    CRUISER_TRIM,
    DEADFALL,
    DINGHY_GUN,
    DINGHY_INT,
    DITCH,
    DRIFT,
    FERN,
    FIELD,
    FLAG_RED,
    FLW_P,
    FLW_W,
    FLW_Y,
    FOAM,
    GRASS,
    GRASSLIP,
    GRAVEL,
    GRILLE,
    GUANO,
    HEDGE,
    HEDGEROW,
    HILLFAR,
    HULL_WHITE,
    INSUL,
    ISLBASE,
    ISLCAN,
    JOINTS,
    LAMP_COL,
    LANTERN,
    LICHEN,
    LILY,
    LILY_FL,
    MARRAM,
    MOSS,
    MUD,
    MUDWET,
    NL_PILE,
    PEBBLE2,
    POST_GREY,
    PYLON,
    REED,
    REED_HEAD,
    ROCK,
    ROOT,
    RUST,
    SAND,
    SCREE,
    SCRUBG,
    SHADOW,
    SHEET_STEEL,
    SHINGLE,
    SILT,
    SKYLINE,
    SOIL,
    SPLIT,
    STAIN,
    STONE_WALL,
    STRAND,
    STRATA,
    STREAMER,
    TELE,
    TIMBER,
    TREELINE,
    VERGE,
    WEED,
    WEEDMAT,
    WETBAND,
    WETSAND,
    WHITE,
    WIRE,
)
from .core import (  # noqa: F401
    box,
    cone,
    cyl,
    ellipsoid,
    strut,
)

# ============================================================
# TIER F - generic biome kit (bank edges + scatter)
# ============================================================
def f01():
    # earth-cut bank, tiles at 8m
    parts=[]
    bank=(cq.Workplane("XZ").polyline([(0,0),(8000,0),(8000,2500),(6000,2500),(3000,800),(0,800),(0,0)]).close()
          .extrude(3000)).translate((-4000,0,0)).rotate((0,0,0),(0,0,1),0)
    # orient so face towards +Y; build as profile in XZ extruded along Y
    bank=(cq.Workplane("YZ").polyline([(0,0),(0,2500),(1200,2500),(2200,900),(3000,400),(3000,0),(0,0)]).close()
          .extrude(8000).translate((-4000,-1500,0)))
    parts.append((bank, SOIL))
    lip=cq.Workplane("XY").box(8000,1400,180).translate((0,-800,2500))
    parts.append((lip, GRASSLIP))
    roots=None
    for xo in range(-3500,3501,900):
        rt=cq.Workplane("XY").box(60,500,120).translate((xo,-100,2350))
        roots=rt if roots is None else roots.union(rt)
    parts.append((roots, ROOT))
    return "f", "8000 x 3000 x 2500mm (tiles)", parts

def f02():
    # shingle shelf
    parts=[]
    shelf=(cq.Workplane("YZ").polyline([(0,0),(0,300),(6000,1000),(6000,0),(0,0)]).close()
           .extrude(8000).translate((-4000,-3000,0)))
    parts.append((shelf, SHINGLE))
    wet=cq.Workplane("XY").box(8000,1500,120).translate((0,-2400,240))
    parts.append((wet, WETBAND))
    return "f", "8000 x 6000 x 1000mm (tiles)", parts

def f03():
    # reed margin (#1184 FR3 laptop review): a low sedge mat, not a silt
    # wedge. The mat rises to 150 mm and tapers to nothing at the water and
    # the bank side, so pieces read as one fringe whichever way the bank
    # rolls; it runs 8.4 m so 7 m spacing overlaps every joint. Stems are
    # a green/tan mix, a few tipped, a third with seed heads. 54 stems
    # keep the GLB near the old 240 KB (the exporter writes a primitive per face).
    parts=[]
    mat=(cq.Workplane("YZ").polyline([(-2500,0),(-1500,120),(1500,150),(2500,0)]).close()
         .extrude(8400).translate((-4200,0,0)))
    parts.append((mat, MOSS))
    import random; random.seed(3)
    green=None; tan=None; heads=None
    for i in range(54):
        x=random.uniform(-4000,4000); y=random.uniform(-2200,1800)
        h=random.uniform(900,1800)
        r=cq.Workplane("XY").rect(50,50).extrude(h).translate((x,y,60))
        tilt=random.uniform(-12,12)
        if abs(tilt)>4:
            r=r.rotate((x,y,60),(1,0,0),tilt)
        if i%3==0:
            tan=r if tan is None else tan.union(r)
            hd=cq.Workplane("XY").rect(80,80).workplane(offset=260).rect(14,14).loft().translate((x,y,60+h))
            if abs(tilt)>4:
                hd=hd.rotate((x,y,60),(1,0,0),tilt)
            heads=hd if heads is None else heads.union(hd)
        else:
            green=r if green is None else green.union(r)
    parts.append((green, GRASS))
    parts.append((tan, REED))
    parts.append((heads, REED_HEAD))
    return "f", "8400 x 5000 x 1900mm (tiles)", parts

def f04():
    # masonry canal wall
    parts=[]
    wall=cq.Workplane("XY").box(8000,800,2500).translate((0,0,1250))
    parts.append((wall, STONE_WALL))
    parts.append((cq.Workplane("XY").box(8000,1000,250).translate((0,0,2500+125)), COPING))
    parts.append((cq.Workplane("XY").box(8000,820,250).translate((0,0,300)), ALGAE2))
    # weep holes
    weeps=None
    for xo in range(-3000,3001,1000):
        w=cq.Workplane("XZ").circle(60).extrude(-820).translate((xo,410,700))
        weeps=w if weeps is None else weeps.union(w)
    parts.append((weeps, BLACK))
    return "f", "8000 x 800 x 2500mm (tiles)", parts

def f18():
    parts=[]
    import random; random.seed(1)
    blades=None; tips=None
    for i in range(9):
        ang=i*40+random.uniform(-8,8); r=60+(i%3)*70
        x=r*math.cos(math.radians(ang)); y=r*math.sin(math.radians(ang))
        h=380+(i%4)*60
        lean=random.uniform(-40,40)
        b=cq.Workplane("XY").rect(16,7).extrude(h).translate((x,y,0)).rotate((x,y,0),(1,0,0),lean/5)
        blades=b if blades is None else blades.union(b)
    parts.append((blades, GRASS))
    return "f", "500 x 500 x 600mm", parts

def f20():
    parts=[]
    import random; random.seed(2)
    stems=None
    for i in range(12):
        x=random.uniform(-400,400); y=random.uniform(-400,400)
        h=random.uniform(1900,2500)
        s=cq.Workplane("XY").rect(22,22).extrude(h).translate((x,y,0))
        stems=s if stems is None else stems.union(s)
    parts.append((stems, REED))
    heads=None
    random.seed(2)
    for i in range(12):
        x=random.uniform(-400,400); y=random.uniform(-400,400)
        h=random.uniform(1900,2500)
        hd=cq.Workplane("XY").rect(40,40).workplane(offset=350).rect(8,8).loft().translate((x,y,h))
        heads=hd if heads is None else heads.union(hd)
    parts.append((heads, REED_HEAD))
    return "f", "1200 x 1200 x 2500mm", parts

def f21():
    parts=[]
    b1=cq.Workplane("XY").box(800,600,500).edges().fillet(90).translate((-300,-200,250-40))
    b2=cq.Workplane("XY").box(600,500,400).edges().fillet(70).translate((400,100,200-30))
    b3=cq.Workplane("XY").box(400,350,300).edges().fillet(55).translate((0,400,150-20))
    parts.append((b1.union(b2).union(b3), ROCK))
    moss=cq.Workplane("XY").box(760,120,60).translate((-300,-260,470))
    parts.append((moss, MOSS))
    return "f", "1800 x 1400 x 900mm", parts

def f25():
    # bramble scrub mound
    parts=[]
    import random; random.seed(5)
    mound=cq.Workplane("XY").sphere(1000)
    from OCP.gp import gp_GTrsf
    from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
    gt=gp_GTrsf(); gt.SetValue(3,3,0.7); gt.SetValue(1,1,1.0)
    m=cq.Shape(BRepBuilderAPI_GTransform(mound.val().wrapped,gt,True).Shape()).translate((0,0,300))
    parts.append((m, BRAMBLE))
    stems=None
    for i in range(10):
        ang=random.uniform(0,360); r=random.uniform(200,900)
        x=r*math.cos(math.radians(ang)); y=r*math.sin(math.radians(ang))
        s=cq.Workplane("XY").rect(15,15).extrude(random.uniform(600,1300)).translate((x,y,0)).rotate((x,y,0),(1,0,0),random.uniform(-25,25))
        stems=s if stems is None else stems.union(s)
    parts.append((stems, BR_STEM))
    return "f", "2000 x 2000 x 1400mm", parts

def f33():
    parts=[]
    posts=None
    for xo in (-1500,1500):
        p=cq.Workplane("XY").box(80,80,1200).translate((xo,0,600))
        posts=p if posts is None else posts.union(p)
    rails=None
    for z in (300,600,1000):
        rl=cq.Workplane("XY").box(3000,60,40).translate((0,0,z))
        rails=rl if rails is None else rails.union(rl)
    parts.append((posts.union(rails), TIMBER))
    return "f", "3000 x 100 x 1200mm (tiles)", parts

def f37():
    parts=[]
    # Each end: a side panel that carries the seat, and a post behind the
    # backrest that carries its slats.
    ends=None
    for xo in (-800,800):
        e=cq.Workplane("XY").box(50,500,420).translate((xo,0,210))
        e=e.union(cq.Workplane("XY").box(50,40,860).translate((xo,-242.5,430)))
        ends=e if ends is None else ends.union(e)
    parts.append((ends, BENCH_END))
    slats=None
    for i in range(5):
        s=cq.Workplane("XY").box(1600,60,25).translate((0,-200+i*100,430))
        slats=s if slats is None else slats.union(s)
    for i in range(4):
        s=cq.Workplane("XY").box(1600,25,60).translate((0,-210,520+i*100))
        slats=slats.union(s)
    parts.append((slats, BENCH_SLAT))
    return "f", "1650 x 512 x 860mm", parts

# --- Tier F1 bank edges ---
def f05():  # steel sheet piling 8x0.5x3
    p=[]
    for i in range(17):                                            # corrugated ribs
        x=-4000+i*500
        d=250 if i%2 else 400
        p.append((box(480,d,3000,(x,0,1500)), SHEET_STEEL))
    p.append((box(8000,600,300,(0,0,3050)), CAP))                  # capping beam
    p.append((box(8000,500,400,(0,0,300)), RUST))                  # rust bloom waterline
    return "f","8000 x 500 x 3000mm (tiles)",p

def f06():  # sandy foreshore 8x8x1.2
    p=[]
    wedge=(cq.Workplane("YZ").polyline([(0,0),(0,400),(8000,1200),(8000,0),(0,0)]).close()
           .extrude(8000).translate((-4000,-4000,0)))
    p.append((wedge, SAND))
    p.append((box(8000,1600,120,(0,-3200,240)), WETSAND))          # wet sand
    random.seed(21)
    tufts=None
    for i in range(14):
        x=random.uniform(-3800,3800); y=random.uniform(2500,3800)
        t=cq.Workplane("XY").rect(30,30).extrude(random.uniform(300,500)).translate((x,y,1000))
        tufts=t if tufts is None else tufts.union(t)
    p.append((tufts, MARRAM))                                      # marram on dune lip
    return "f","8000 x 8000 x 1200mm (tiles)",p

def f07():  # boulder shore 8x4x2
    p=[]; random.seed(22)
    for i in range(9):
        x=random.uniform(-3600,3600); y=random.uniform(-1600,1600)
        r=random.uniform(400,800)
        p.append((ellipsoid(r,r*0.8,r*0.7,(x,y,r*0.5)), ROCK))
    p.append((box(8000,3800,300,(0,-1000,250)), WEED))             # weed below water
    p.append((box(8000,1200,120,(0,1400,900)), LICHEN))            # lichen above water
    return "f","8000 x 4000 x 2000mm (tiles)",p

def f08():  # timber pile revetment 8x1x1.8
    p=[]
    for x in range(-3800,3801,600):
        p.append((box(180,180,1800,(x,-300,900)), NL_PILE))        # piles
    for z in (600,1200,1700):
        p.append((box(8000,120,300,(0,0,z)), BOARDS))              # horizontal boards
    p.append((box(8000,1000,150,(0,0,1800)), GRASS))               # grass over top
    return "f","8000 x 1000 x 1800mm (tiles)",p

def f09():  # stepped concrete embankment 8x3x2.5
    p=[]
    for i in range(3):
        p.append((box(8000,3000-i*900,800,(0,-i*450,400+i*800)), CONCRETE))  # treads
    for x in range(-3500,3501,1000):
        p.append((box(150,60,700,(x,1400,2600)), JOINTS))          # expansion joints / handrail sockets
    return "f","8000 x 3000 x 2500mm (tiles)",p

# --- Tier F2 landform masses ---
def f10():  # rolling meadow ridge 60x40x12
    p=[]
    p.append((ellipsoid(20000,22000,12000,(-14000,0,-4000)), GRASS))
    p.append((ellipsoid(18000,20000,11000,(16000,0,-3000)), GRASS))
    # No hedge line on the crest: a straight 60 m bar at 10.5 m cannot follow
    # two domes that peak at 8 m and dip between them, and it floated over
    # the hill wherever real terrain set one down (gfx lab, course 1).
    return "f","60000 x 40000 x 12000mm (tiles)",p

def f11():  # wooded hillside 80x50x30
    p=[]; random.seed(31)
    for i in range(9):
        x=random.uniform(-35000,35000); y=random.uniform(-20000,20000)
        r=random.uniform(9000,15000)
        col=CANOPY if (x<10000 or y<8000) else SHADOW   # two clearings implied by gaps
        p.append((ellipsoid(r,r,r*0.75,(x,y,r*0.4)), col))
    p.append((ellipsoid(42000,26000,6000,(0,0,-2000)), SHADOW))    # base slope mass
    return "f","80000 x 50000 x 30000mm (tiles)",p

def f12():  # steep bluff 60x25x25
    p=[]
    mass=(cq.Workplane("YZ").polyline([(0,0),(0,25000),(12000,25000),(25000,3000),(25000,0),(0,0)]).close()
          .extrude(60000).translate((-30000,-12500,0)))
    p.append((mass, BLUFF))
    for z in (8000,14000,20000):
        p.append((box(60000,600,800,(0,-9000,z)), STRATA))         # strata bands
    p.append((ellipsoid(30000,6000,3000,(0,8000,1500)), SCREE))    # scree at toe
    return "f","60000 x 25000 x 25000mm",p

def f13():  # cliff face 40x15x40
    p=[]
    p.append((box(40000,15000,40000,(0,0,20000)), CLIFF))
    for x in range(-18000,18001,4000):                             # columnar jointing
        p.append((box(400,15200,40000,(x,0,20000)), STRATA))
    for x in range(-16000,16001,7000):                             # guano streaks upper third
        p.append((box(1500,200,12000,(x,7600,32000)), GUANO))
    return "f","40000 x 15000 x 40000mm",p

def f14():  # polder flat 100x60x1.5
    p=[]
    p.append((box(100000,60000,1500,(0,0,750)), FIELD))
    p.append((box(100000,2000,1400,(0,-28000,350)), DITCH))        # drainage ditch
    for x in range(-48000,48001,6000):                             # fence line
        p.append((box(150,150,1200,(x,26000,2100)), NL_PILE))
    return "f","100000 x 60000 x 1500mm (tiles)",p

def f15():  # mid-channel sandbank 30x8x1.2
    p=[]
    p.append((ellipsoid(15000,4000,1200,(0,0,300)), GRAVEL))
    p.append((ellipsoid(3000,2500,2500,(11000,0,1200)), SCRUBG))   # willow scrub at one end
    return "f","30000 x 8000 x 1200mm (sits in water)",p

def f16():  # wooded river island 45x20x18
    p=[]
    p.append((ellipsoid(22000,10000,4000,(0,0,0)), ISLBASE))       # earth base
    random.seed(33)
    for i in range(6):
        x=random.uniform(-16000,16000); y=random.uniform(-6000,6000)
        r=random.uniform(5000,8000)
        p.append((ellipsoid(r,r,r*0.8,(x,y,r*0.5+2000)), ISLCAN))
    p.append((strut((18000,3000,1500),(24000,6000,800),400), DRIFT))  # fallen tree upstream tip
    return "f","45000 x 20000 x 18000mm (sits in water)",p

def f17():  # tidal mudflat 30x12x0.8
    p=[]
    p.append((box(30000,12000,600,(0,0,300)), MUD))
    for x in range(-12000,12001,6000):                             # drainage channels
        p.append((box(400,12000,300,(x,0,500)), MUDWET))
    p.append((box(30000,600,200,(0,5000,650)), STRAND))            # strand line of debris
    return "f","30000 x 12000 x 800mm (tiles)",p

# --- Tier F3 ground scatter ---
def f19():  # flower meadow patch 0.8x0.8x0.5
    p=[]; random.seed(41); base=None
    for i in range(12):
        x=random.uniform(-350,350); y=random.uniform(-350,350)
        s=cq.Workplane("XY").rect(14,14).extrude(random.uniform(350,480)).translate((x,y,0))
        base=s if base is None else base.union(s)
    p.append((base, GRASS))
    random.seed(41)
    cols=[FLW_Y,FLW_P,FLW_W]
    for i in range(12):
        x=random.uniform(-350,350); y=random.uniform(-350,350)
        h=random.uniform(350,480)
        p.append((ellipsoid(45,45,35,(x,y,h)), cols[i%3]))         # flower heads
    return "f","800 x 800 x 500mm",p

def f22():  # shingle scatter 2x2x0.12
    p=[]; random.seed(42); a=None; b=None
    for i in range(40):
        x=random.uniform(-950,950); y=random.uniform(-950,950)
        r=random.uniform(40,90)
        peb=ellipsoid(r,r*0.8,r*0.4,(x,y,r*0.2))
        if i%2: a=peb if a is None else a.fuse(peb)
        else:   b=peb if b is None else b.fuse(peb)
    p.append((a, SHINGLE)); p.append((b, PEBBLE2))
    return "f","2000 x 2000 x 120mm",p

def f23():  # driftwood log 3.5x0.5x0.5
    p=[(strut((-1750,0,250),(1750,0,300),250), DRIFT)]             # main log
    p.append((strut((200,0,300),(900,600,600),90), DRIFT))         # stub branches
    p.append((strut((-400,0,280),(-700,-500,520),80), DRIFT))
    p.append((ellipsoid(260,260,260,(1750,0,300)), SPLIT))         # split end
    return "f","3500 x 500 x 500mm",p

def f24():  # deadfall branch pile 2.5x1.5x0.8
    p=[]; random.seed(43)
    for i in range(10):
        x1=random.uniform(-1000,1000); y1=random.uniform(-600,600)
        x2=x1+random.uniform(-800,800); y2=y1+random.uniform(-500,500)
        z1=random.uniform(0,200); z2=random.uniform(200,700)
        p.append((strut((x1,y1,z1),(x2,y2,z2),random.uniform(50,90)), DEADFALL))
    return "f","2500 x 1500 x 800mm",p

def f26():  # fern clump 0.9x0.9x0.7
    p=[]
    for i in range(8):
        a=math.radians(i*45); x=math.cos(a)*120; y=math.sin(a)*120
        frond=box(70,25,650,(x,y,0)).rotate((x,y,0),(math.cos(a+1.57),math.sin(a+1.57),0),35)
        p.append((frond, FERN))
    return "f","900 x 900 x 700mm",p

# --- Tier F4 water-surface dressing ---
def f27():  # lily-pad raft 3x2.5x0.15
    p=[]; random.seed(51); pads=None
    for i in range(14):
        x=random.uniform(-1400,1400); y=random.uniform(-1150,1150)
        r=random.uniform(250,450)
        pad=cyl(r,80,(x,y,0))
        pads=pad if pads is None else pads.fuse(pad)
    p.append((pads, LILY))
    for (x,y) in [(300,200),(-500,-300)]:
        p.append((ellipsoid(120,120,200,(x,y,180)), LILY_FL))      # flower buds
    return "f","3000 x 2500 x 150mm (on water)",p

def f28():  # floating weed mat 4x3x0.08
    p=[]; random.seed(52); mat=None
    for i in range(10):
        x=random.uniform(-1600,1600); y=random.uniform(-1200,1200)
        r=random.uniform(500,900)
        blob=cyl(r,60,(x,y,0))
        mat=blob if mat is None else mat.fuse(blob)
    p.append((mat, WEEDMAT))
    return "f","4000 x 3000 x 80mm (on water)",p

def f29():  # weed streamer 1.5x0.4x1.2
    p=[(box(200,400,1200,(0,0,600)).rotate((0,0,0),(0,1,0),28), STREAMER)]
    return "f","1500 x 400 x 1200mm (submerged)",p

def f30():  # foam line 6x0.6x0.03 (near-white; scene sets opacity)
    p=[]
    arc=(cq.Workplane("XY").moveTo(-3000,-200).threePointArc((0,200),(3000,-200))
         .threePointArc((0,140),(-3000,-200)).close().extrude(30))
    p.append((arc, FOAM))
    return "f","6000 x 600 x 30mm (on water)",p

def f31():  # moored dinghy 3.6x1.4x0.9
    p=[]
    hull=(cq.Workplane("XY").box(3600,1400,900).edges("|Z").fillet(500)
          .edges(">Z").fillet(150).translate((0,0,450)))
    hull=hull.cut(cq.Workplane("XY").box(2800,900,700).translate((0,0,650)))
    p.append((hull, HULL_WHITE))
    gun=cq.Workplane("XY").box(3600,1400,120).edges("|Z").fillet(500).translate((0,0,780))
    p.append((gun, DINGHY_GUN))                                    # gunwale
    p.append((box(2400,700,120,(0,0,300)), DINGHY_INT))            # interior sole
    p.append((strut((-1000,0,850),(1400,300,850),50), DINGHY_INT)) # shipped oar
    p.append((ellipsoid(200,200,180,(2400,0,150)), BUOY_YEL))      # mooring buoy
    return "f","3600 x 1400 x 900mm (on water)",p

def f32():  # moored cabin cruiser 8x2.6x2.8
    p=[]
    hull=(cq.Workplane("XY").box(8000,2600,1400).edges("|Z").fillet(700)
          .edges(">Z").fillet(250).translate((0,0,700)))
    p.append((hull, HULL_WHITE))
    p.append((box(4000,2200,1000,(-500,0,1900)), HULL_WHITE))      # cabin
    p.append((box(3600,2000,600,(-500,0,2500)), CRUISER_CAN))      # canopy
    for x in (-3000,-1000,1000,3000):                              # fenders
        p.append((ellipsoid(200,150,300,(x,1350,900)), CRUISER_TRIM))
    return "f","8000 x 2600 x 2800mm (on water)",p

# `kit-moored-hulls`: the moored dinghy and cabin cruiser were boxes with
# rounded corners sitting on the water, crates in the margin (silhouette,
# 2026-12-23). With SCENERY_MOORED=1 they are lofted hulls, the coach
# launch's stations (`kit-launch-hull`) scaled to each boat: a transom, a
# V bottom, flared sides and a sheer rising to a raked stem, with some hull
# below the waterline. Served from backdrop/moored/ behind the flag.
MOORED_NATURAL = os.environ.get("SCENERY_MOORED") == "1"


def _scaled_hull(sx, sy, sz, grow=0.0, lift=0.0):
    from .tier_a import _LAUNCH_STATIONS
    wp = None
    prev = 0.0
    for x, hb, shz, cb, cz, kz in _LAUNCH_STATIONS:
        x, hb, cb = x * sx, hb * sy, cb * sy
        shz, cz, kz = shz * sz, cz * sz, kz * sz
        hb2 = hb + grow if hb > 100 else hb
        pts = [(-hb2, shz + lift), (-(cb + grow * 0.6), cz), (0, kz), (cb + grow * 0.6, cz), (hb2, shz + lift)]
        wp = (cq.Workplane("YZ").workplane(offset=x) if wp is None else wp.workplane(offset=x - prev))
        wp = wp.polyline(pts).close()
        prev = x
    return wp.loft(ruled=False, combine=True)


def _f31_natural():  # moored dinghy 3.6x1.4, an open boat
    p=[]
    S=(3600/5200, 1400/1740, 0.62)
    open_top=cq.Workplane("XY").box(2500,1100,800).translate((-350,0,620))   # floor at 220, clear of the fine bow
    p.append((_scaled_hull(*S).cut(open_top), HULL_WHITE))
    gun=(_scaled_hull(*S, grow=25, lift=10)
         .cut(_scaled_hull(*S, grow=25, lift=10).translate((0,0,-90)))
         .cut(_scaled_hull(*S, grow=-70, lift=200)).cut(open_top))
    p.append((gun, DINGHY_GUN))                                      # gunwale rubbing strake
    p.append((box(2400,700,40,(-150,0,240)), DINGHY_INT))           # floorboards
    p.append((box(220,1080,40,(300,0,430)), DINGHY_INT))            # thwart
    p.append((box(220,1000,40,(-1300,0,430)), DINGHY_INT))          # stern sheets
    p.append((strut((-1000,-200,470),(1400,250,560),45), DINGHY_INT)) # shipped oar
    p.append((ellipsoid(200,200,180,(2400,0,150)), BUOY_YEL))        # mooring buoy
    return "f","3600 x 1400 x 900mm (on water)",p


def _f32_natural():  # moored cabin cruiser 8x2.6x2.8
    p=[]
    S=(8000/5200, 2600/1740, 1.35)
    p.append((_scaled_hull(*S), HULL_WHITE))
    strake=(_scaled_hull(*S, grow=35, lift=15)
            .cut(_scaled_hull(*S, grow=35, lift=15).translate((0,0,-140)))
            .cut(_scaled_hull(*S, grow=-120, lift=400)))
    p.append((strake, CRUISER_TRIM))                                  # rubbing strake
    cabin=cq.Workplane("XY").rect(4000,2000).workplane(offset=900).rect(3700,1700).loft().translate((-700,0,1200))
    p.append((cabin, HULL_WHITE))                                     # cabin, tumbled-home sides
    p.append((box(3000,1740,320,(-600,0,1650)), CRUISER_CAN))         # window band
    p.append((box(3200,1500,120,(-1100,0,2160)), CRUISER_CAN))        # canopy roof
    for x in (-2400,600):                                             # fenders
        # An eight-sided cylinder: an ellipsoid tessellated to ~25k triangles on HQ.
        p.append((cq.Workplane("XY").polygon(8,300).extrude(520).translate((x,1240,600)).val(), CRUISER_TRIM))
    return "f","8000 x 2600 x 2800mm (on water)",p


if MOORED_NATURAL:
    f31 = _f31_natural
    f32 = _f32_natural


# `kit-bank-plants`: the fern clump was eight straight slabs in an X, the
# bramble a smooth ellipsoid half sunk, and the hedgerow a smooth filleted box (silhouette, 2026-12-23). With
# SCENERY_PLANTS=1 the fern is a crown of arching fronds and the hedge a
# block with a lumpy, uneven top. Faceted lofts, not ellipsoids, which
# tessellate to tens of thousands of triangles on HQ. Served from
# backdrop/plants/ behind the flag.
PLANTS_NATURAL = os.environ.get("SCENERY_PLANTS") == "1"


def _f26_natural():  # fern clump 0.9x0.9x0.7
    # Each frond one ruled loft through four sections along an arching path
    # (broad in the middle, tapering to the tip): flat facets, ~30 triangles
    # a frond (a smooth loft tessellated to ~220).
    random.seed(26)
    fronds=[]
    for i in range(11):
        az=i*360.0/11+random.uniform(-10,10)
        rise=random.uniform(62,74); k=random.uniform(0.85,1.1)
        pts=[(30.0,0.0)]; dirs=[]
        for L,elev in ((240*k,rise),(230*k,rise-35),(200*k,rise-80)):
            x,z=pts[-1]; dirs.append(elev)
            pts.append((x+L*math.cos(math.radians(elev)), z+L*math.sin(math.radians(elev))))
        elevs=[dirs[0], (dirs[0]+dirs[1])/2, (dirs[1]+dirs[2])/2, dirs[2]]
        wires=[]
        for (x,z),e,w,t in zip(pts,elevs,(45,110,95,22),(10,10,9,6)):
            nx,nz=-math.sin(math.radians(e)),math.cos(math.radians(e))
            corners=[(x+sy*0+sn*nx*t/2, sy*w/2, z+sn*nz*t/2) for sy,sn in ((-1,-1),(1,-1),(1,1),(-1,1))]
            wires.append(cq.Wire.makePolygon([cq.Vector(*c) for c in corners], close=True))
        frond=cq.Solid.makeLoft(wires, True)
        fronds.append(frond.rotate(cq.Vector(0,0,0),cq.Vector(0,0,1),az))
    p=[(cq.Compound.makeCompound(fronds), FERN)]
    return "f","900 x 900 x 700mm",p


def _f25_natural():  # bramble scrub mound 2x2x1.4
    # A tangle of uneven lumps with canes arching out of it to the ground.
    # Was a smooth ellipsoid sunk 0.4 m into the ground with ten upright
    # sticks. Faceted lofts, as the hedge's crown.
    random.seed(25)
    lumps=[]
    for cx,cy,w,h in ((0,0,1500,1000),(-520,260,1050,820),(480,-300,1100,880),(250,480,900,700),(-380,-430,850,620)):
        w*=random.uniform(0.92,1.08); h*=random.uniform(0.9,1.1)
        # four sections closing to a near point: a rounded dome, not a plateau
        lump=(cq.Workplane("XY").polygon(7,w).workplane(offset=h*0.4).polygon(7,w*0.92)
              .workplane(offset=h*0.35).polygon(7,w*0.62).workplane(offset=h*0.25).polygon(7,w*0.12)
              .loft(ruled=True).val())
        lumps.append(lump.rotate((0,0,0),(0,0,1),random.uniform(0,50)).translate((cx,cy,0)))
    canes=[]
    for i in range(14):
        az=i*360.0/14+random.uniform(-12,12)
        r0=random.uniform(250,550); up=random.uniform(900,1250); out=random.uniform(950,1150)
        # rises out of the tangle, arches over and comes down at the edge
        pts=[(r0,0,up*0.55),(r0+out*0.45,0,up),(out,0,30)]
        for (x0,_,z0),(x1,_,z1) in zip(pts,pts[1:]):
            L=math.hypot(x1-x0,z1-z0); e=math.degrees(math.atan2(z1-z0,x1-x0))
            cane=box(L,30,30,(L/2,0,0)).rotate((0,0,0),(0,1,0),-e).translate((x0,0,z0))
            canes.append(cane.rotate((0,0,0),(0,0,1),az))
    p=[(cq.Compound.makeCompound(lumps), BRAMBLE), (cq.Compound.makeCompound(canes), BR_STEM)]
    return "f","2000 x 2000 x 1400mm",p


def _rock(cx, cy, w, h, seed, sink=60, z0=0):
    """An irregular faceted stone: a ruled loft through four jittered
    polygons, sunk `sink` below `z0`, widest a third of the way up and
    narrowing to a small crown."""
    rnd=random.Random(seed)
    n=rnd.choice((7,8,9))
    base=[rnd.uniform(0.8,1.1) for _ in range(n)]
    spin=rnd.uniform(0,math.pi)
    def ring(scale, z, jitter, dx=0, dy=0):
        pts=[]
        for i in range(n):
            a=spin+i*2*math.pi/n
            r=w*0.5*scale*base[i]*rnd.uniform(1-jitter,1+jitter)
            pts.append(cq.Vector(cx+dx+r*math.cos(a), cy+dy+r*math.sin(a)*0.8, z))
        return cq.Wire.makePolygon(pts, close=True)
    wires=[ring(0.9,z0-sink,0.05), ring(1.0,z0+h*0.35,0.08,w*0.04,0), ring(0.78,z0+h*0.72,0.1,w*0.06,w*0.03), ring(0.3,z0+h,0.15,w*0.08,w*0.04)]
    return cq.Solid.makeLoft(wires, True)


def _f21_natural():  # boulder cluster 1.8x1.4x0.9
    # Five faceted stones of uneven size, settled into the ground, with a
    # patch of moss on the largest. Were three filleted boxes, which read as
    # crates.
    # Flat facets gain nothing from a finer mesh: the build's .glb ships as
    # the lod1 and lod0_hq rungs too (backdrop/plants).
    stones=[_rock(-300,-200,880,560,211),_rock(420,120,640,420,212),_rock(0,430,440,320,213),
            _rock(-720,260,300,200,214),_rock(650,-380,260,170,215)]
    # A low cap on the big stone's crown, a little wider than the stone at
    # that height so it shows as a lid of moss.
    moss=_rock(-270,-200,560,140,211,sink=0,z0=450)
    return "f","1800 x 1400 x 900mm",[(cq.Compound.makeCompound(stones), ROCK),(moss, MOSS)]


def _lily_pad(x, y, r, notch_deg, seed):
    """A thin round leaf with the V slit to its stalk, 15 mm thick."""
    rnd=random.Random(seed)
    a0=rnd.uniform(0,2*math.pi); half=math.radians(notch_deg)/2
    pts=[(x,y)]
    n=9
    for i in range(n+1):
        a=a0+half+i*(2*math.pi-2*half)/n
        rr=r*rnd.uniform(0.96,1.03)
        pts.append((x+rr*math.cos(a), y+rr*math.sin(a)))
    return cq.Workplane("XY").polyline(pts).close().extrude(15)


def _lily_flower(x, y, r):
    """An open flower: two flat eight-pointed stars of petals, the upper
    smaller and turned half a petal, on a short stem."""
    def star(rr, z, h, turn):
        pts=[]
        for k in range(16):
            a=turn+k*math.pi/8; q=rr if k%2==0 else rr*0.42
            pts.append((x+q*math.cos(a), y+q*math.sin(a)))
        return cq.Workplane("XY").polyline(pts).close().extrude(h).translate((0,0,z))
    return star(r,15,30,0).union(star(r*0.65,45,30,math.pi/8)).val()


def _f27_natural():  # lily-pad raft 3x2.5x0.1
    # Eighteen thin leaves of mixed size, each with its narrow slit,
    # touching and overlapping a little as a raft does,
    # and two open flowers. Were fused discs 80 mm thick (pucks) with two
    # 0.4 m ellipsoid buds.
    rnd=random.Random(51); pads=[]; placed=[]
    while len(pads)<18:
        x=rnd.uniform(-1300,1300); y=rnd.uniform(-1050,1050)
        if (x/1300)**2+(y/1050)**2>1: continue            # an oval raft
        r=rnd.uniform(120,300)
        if any((x-px)**2+(y-py)**2<(0.75*(r+pr))**2 for px,py,pr in placed): continue
        placed.append((x,y,r))
        pads.append(_lily_pad(x,y,r,rnd.uniform(12,20),510+len(pads)).val())
    flowers=[_lily_flower(300,200,120),_lily_flower(-500,-300,100)]
    return "f","3000 x 2500 x 100mm (on water)",[(cq.Compound.makeCompound(pads), LILY),(cq.Compound.makeCompound(flowers), LILY_FL)]


def _f35_natural():  # hedgerow section 6x1.2x1.8
    random.seed(35)
    body=cq.Workplane("XY").box(6000,1150,1450).edges("|X").chamfer(200).translate((0,0,725))
    lumps=[]
    for k in range(10):
        x=-2700+k*600+random.uniform(-80,80)
        if 1600 < x < 2800: continue                                  # the stile gap
        w=min(random.uniform(900,1150), 2*(2980-abs(x)))               # inside the 6 m tile, so tiles meet cleanly
        h=random.uniform(280,480)
        lump=(cq.Workplane("XY").polygon(7,w).workplane(offset=h*0.55).polygon(7,w*0.82)
              .workplane(offset=h*0.45).polygon(7,w*0.35).loft(ruled=True).val())  # a rounded crown
        lumps.append(lump.rotate((0,0,0),(0,0,1),random.uniform(0,50)).translate((x,random.uniform(-60,60),1380)))
    body=body.union(cq.Workplane("XY").add(cq.Compound.makeCompound(lumps)))
    body=body.cut(cq.Workplane("XY").box(1000,1400,2400).translate((2200,0,1000)))  # stile gap
    return "f","6000 x 1200 x 1800mm (tiles)",[(body, HEDGEROW)]


# --- Tier F5 universal infrastructure ---
def f34():  # wire stock fence 3x0.05x1.1
    p=[]
    for x in (-1500,0,1500):
        p.append((box(90,90,1100,(x,0,550)), NL_PILE))             # split posts
    for z in (300,600,900):
        p.append((strut((-1500,0,z),(1500,0,z),25), WIRE))         # wire strands
    p.append((strut((-1500,0,1080),(1500,0,1080),20), WIRE))       # barbed top
    return "f","3000 x 50 x 1100mm (tiles)",p

def f35():  # hedgerow section 6x1.2x1.8
    p=[]
    body=cq.Workplane("XY").box(6000,1200,1800).edges("|X").fillet(300).translate((0,0,900))
    body=body.cut(cq.Workplane("XY").box(1000,1400,2000).translate((2200,0,900)))  # stile gap
    p.append((body, HEDGEROW))
    return "f","6000 x 1200 x 1800mm (tiles)",p

def f36():  # towpath section 8x2.5x0.1
    p=[]
    p.append((box(8000,1500,100,(0,0,50)), GRAVEL))
    for yo in (-1150,1150):
        p.append((box(8000,700,120,(0,yo,60)), VERGE))             # mown verge either side
    return "f","8000 x 2500 x 100mm (tiles)",p

def f38():  # riverside lamp post 0.5x0.5x4.6
    # A period embankment lamp: an octagonal plinth, a tapered column with a
    # collar, and a four-sided lantern under a pyramid cap and finial. Was a
    # plain cone with a box on a strut. Placed by town-furniture.
    def octo(r, z0, h, r_top=None):
        lo=[cq.Vector(r*math.cos(i*math.pi/4+math.pi/8), r*math.sin(i*math.pi/4+math.pi/8), z0) for i in range(8)]
        rt=r if r_top is None else r_top
        hi=[cq.Vector(rt*math.cos(i*math.pi/4+math.pi/8), rt*math.sin(i*math.pi/4+math.pi/8), z0+h) for i in range(8)]
        return cq.Solid.makeLoft([cq.Wire.makePolygon(lo, close=True), cq.Wire.makePolygon(hi, close=True)], True)
    def square(r_lo, r_hi, z0, h):
        w=lambda r,z: cq.Wire.makePolygon([cq.Vector(sx*r, sy*r, z) for sx,sy in ((1,1),(-1,1),(-1,-1),(1,-1))], close=True)
        return cq.Solid.makeLoft([w(r_lo,z0), w(r_hi,z0+h)], True)
    iron=[octo(230,0,250,190), octo(190,250,120,90), octo(90,370,3350,55),   # plinth, shoulder, column
          octo(95,3720,60), octo(60,3780,80),                                 # collar, neck
          square(150,190,4100,40), square(200,15,4140,300), octo(18,4440,120)] # lantern cap, roof, finial
    glass=[square(110,165,3860,240)]                                          # the lantern's panes
    return "f","500 x 500 x 4600mm",[(cq.Compound.makeCompound(iron), LAMP_COL),(cq.Compound.makeCompound(glass), LANTERN)]

def f39():  # litter bin dia0.5x1.05
    # A cast-iron street bin: a slightly tapered octagonal body with two hoop
    # bands and a rim, and a pointed lid raised on four short posts so the
    # slot for litter shows beneath it. Was a cylinder under an ellipsoid on
    # a post. Placed by town-furniture.
    def octo(r, z0, h, r_top=None):
        rt=r if r_top is None else r_top
        ring=lambda q,z: cq.Wire.makePolygon([cq.Vector(q*math.cos(k*math.pi/4+math.pi/8), q*math.sin(k*math.pi/4+math.pi/8), z) for k in range(8)], close=True)
        return cq.Solid.makeLoft([ring(r,z0), ring(rt,z0+h)], True)
    parts=[octo(215,0,860,240), octo(235,140,45), octo(250,700,45), octo(258,860,40)]  # body, bands, rim
    for k in range(4):
        a=k*math.pi/2+math.pi/4
        parts.append(cq.Solid.makeBox(30,30,90,cq.Vector(200*math.cos(a)-15, 200*math.sin(a)-15, 900)))
    parts.append(octo(262,990,30))                     # lid's edge
    parts.append(octo(262,1020,110,45))                # its pointed top
    parts.append(octo(40,1130,30))                     # knob
    return "f","dia 520 x 1160mm",[(cq.Compound.makeCompound(parts), BIN)]

def f40():  # lattice electricity pylon 8x8x40
    p=[]; H=40000
    legs=[(-4000,-4000),(4000,-4000),(4000,4000),(-4000,4000)]
    top=[(-1000,-1000),(1000,-1000),(1000,1000),(-1000,1000)]
    for (lx,ly),(tx,ty) in zip(legs,top):
        p.append((strut((lx,ly,0),(tx,ty,H),200), PYLON))          # legs taper in
    for z in range(4000,H,6000):                                   # bracing rings + X-braces
        f=1-z/H
        c=[(x*(1+3*f)/4*4,y*(1+3*f)/4*4) for (x,y) in top]
        c=[(x*(0.25+0.75*f)*4,y*(0.25+0.75*f)*4) for (x,y) in [(-1000,-1000),(1000,-1000),(1000,1000),(-1000,1000)]]
        for a,b in zip(c,c[1:]+c[:1]):
            p.append((strut((a[0],a[1],z),(b[0],b[1],z),120), PYLON))
    for z,arm in ((30000,7000),(36000,5500)):                      # crossarms
        p.append((box(arm*2,600,600,(0,0,z)), PYLON))
        for xo in (-arm,arm):
            p.append((strut((xo,0,z),(xo,0,z-1500),80), INSUL))    # insulator strings
    return "f","8000 x 8000 x 40000mm",p

# `kit-pylon` (docs/graphics-roadmap.md) — the lattice pylon read as
# scaffolding at range: four straight legs, horizontal rings only (the
# "X-braces" of its comment were never drawn) and two thin box arms. With
# SCENERY_PYLON=1 it is a transmission tower: legs that pull in hard to a
# waist and run on as a narrow body, X-bracing in every panel of every
# face, three tiers of truss cross-arms (top and bottom chords meeting at
# the tip, the middle tier widest), insulator strings at each tip and an
# earth-wire peak. Square bars, not round tubes: steel angle, and a third
# of the triangles a round strut costs. Same 8 x 8 x 40 m envelope.
PYLON_BRACED = os.environ.get("SCENERY_PYLON") in ("1", "lod1")
# The far rung (SCENERY_PYLON=lod1, written by hand as `.lod1.glb`): the
# arms' centre ties go, which no one sees at that range, so it stays under
# the kit LOD1's triangles (the square bars leave the simplifier nothing).
PYLON_FAR = os.environ.get("SCENERY_PYLON") == "lod1"


def _bar(p1, p2, w=160):
    """A square steel bar from p1 to p2 (mm): six faces, twelve triangles."""
    v = np.array(p2, float) - np.array(p1, float)
    L = float(np.linalg.norm(v))
    d = v / L
    side = np.cross(d, [0.0, 0.0, 1.0])
    if np.linalg.norm(side) < 1e-6:
        side = np.array([1.0, 0.0, 0.0])
    side = side / np.linalg.norm(side)
    plane = cq.Plane(origin=tuple(float(c) for c in p1), xDir=tuple(float(c) for c in side), normal=tuple(float(c) for c in d))
    return cq.Workplane(plane).rect(w, w).extrude(L).val()


def _f40_braced():
    p = []
    H = 36000                                    # top of the body
    WAIST = 22000                                # where the legs stop pulling in
    def half(z):                                 # body half-width at height z
        if z <= WAIST:
            f = z / WAIST
            return 4000 + (1300 - 4000) * (f ** 0.8)
        return 1300 + (900 - 1300) * (z - WAIST) / (H - WAIST)
    levels = [0, 4500, 9000, 13000, 17000, 22000, 26000, 31000, 36000]
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    for sx, sy in corners:                       # legs, segment by segment
        for z0, z1 in zip(levels, levels[1:]):
            p.append((_bar((sx * half(z0), sy * half(z0), z0), (sx * half(z1), sy * half(z1), z1), 260), PYLON))
    for z0, z1 in zip(levels, levels[1:]):       # every panel of every face: a ring and an X
        h0, h1 = half(z0), half(z1)
        for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
            a0, b0 = (ax * h0, ay * h0, z0), (bx * h0, by * h0, z0)
            a1, b1 = (ax * h1, ay * h1, z1), (bx * h1, by * h1, z1)
            p.append((_bar(a1, b1, 140), PYLON))
            p.append((_bar(a0, b1, 110), PYLON))
            p.append((_bar(b0, a1, 110), PYLON))
    for z, reach in ((26000, 5600), (31000, 6600), (36000, 5600)):   # truss cross-arms
        h = half(z)
        for sx in (-1, 1):
            tip = (sx * reach, 0, z)
            for sy in (-1, 1):
                p.append((_bar((sx * h, sy * h, z), tip, 150), PYLON))          # bottom chords
                p.append((_bar((sx * h, sy * h, z + 1600), tip, 120), PYLON))   # top chords
            if not PYLON_FAR:
                p.append((_bar((sx * h, 0, z), tip, 110), PYLON))               # centre tie
            p.append((_bar(tip, (sx * reach, 0, z - 2200), 140), INSUL))         # insulator string
    hp = half(H)                                 # earth-wire peak
    for sx, sy in corners:
        p.append((_bar((sx * hp, sy * hp, H), (0, 0, 40000), 140), PYLON))
    return "f", "8000 x 8000 x 40000mm", p


if PYLON_BRACED:
    f40 = _f40_braced


def f41():  # telegraph pole dia0.3x9
    p=[(cyl(150,9000,(0,0,0)), TELE)]
    p.append((box(2400,150,150,(0,0,8200)), TELE))                 # crossarm
    for xo in range(-1000,1001,400):
        p.append((cyl(70,180,(xo,0,8350)), INSUL))                 # 6 insulators
    return "f","dia 300 x 9000mm",p

def f42():  # culvert outfall 2x1.5x1.5
    p=[]
    head=cq.Workplane("XY").box(2000,600,1500).translate((0,0,750))
    head=head.cut(cq.Workplane("XY").box(700,700,700).translate((0,300,600)))
    p.append((head, CONCRETE))
    p.append((cyl(350,600,(0,0,600)).rotate((0,0,600),(1,0,0),90).translate((0,0,0)), GRILLE))  # pipe/grille
    p.append((box(700,60,700,(0,320,600)), GRILLE))                # grille face
    p.append((box(1400,300,700,(0,500,150)), STAIN))              # staining below
    return "f","2000 x 1500 x 1500mm",p

def f43():  # mooring bollard dia0.3x0.7
    p=[(cyl(150,600,(0,0,300)), BOLLARD)]
    p.append((ellipsoid(220,220,120,(0,0,700)), BOLLARD))          # flared cast top
    return "f","dia 300 x 700mm",p

def f44():  # navigation marker 0.6x0.08x2
    p=[(box(80,80,2000,(0,0,1000)), POST_GREY)]
    p.append((box(600,40,600,(0,20,1900)), WHITE))                 # board
    p.append((box(400,60,120,(0,0,1900)), FLAG_RED))               # arrow bar
    return "f","600 x 80 x 2000mm",p

# --- Tier F6 distant backdrop ---
def f45():  # distant treeline strip 100x6x18
    p=[]; random.seed(61); strip=None
    for i in range(20):
        x=-48000+i*5000; r=random.uniform(7000,10000)
        blob=ellipsoid(3000,3000,r,(x,0,r*0.5))
        strip=blob if strip is None else strip.fuse(blob)
    p.append((strip, TREELINE))
    return "f","100000 x 6000 x 18000mm (backdrop, tiles)",p

def f46():  # far hill ridge 200x60x45
    p=[]
    p.append((ellipsoid(70000,30000,45000,(-50000,0,-15000)), HILLFAR))
    p.append((ellipsoid(80000,30000,38000,(60000,0,-12000)), HILLFAR))
    return "f","200000 x 60000 x 45000mm (backdrop, tiles)",p

def f48():
    # grass margin (`bank-grass`): the uncut fringe a towpath keeps along
    # the waterline, as the f03 reed margin is laid: a 4.2 m strip, so 3.6 m
    # spacing overlaps every joint. Blades only, the f18 tuft's 16 x 7 mm
    # sticks, 300 to 900 mm, leaning; the leaf-card build turns each into
    # a blade card. Denser and taller toward the water (+Y).
    parts=[]
    import random; random.seed(48)
    blades=None
    for i in range(48):
        x=random.uniform(-2100,2100); y=random.uniform(-500,450)
        h=random.uniform(300,600)+(y+500)/950*random.uniform(0,300)
        b=cq.Workplane("XY").rect(16,7).extrude(h).translate((x,y,0))
        tilt=random.uniform(-14,14)
        if abs(tilt)>3:
            b=b.rotate((x,y,0),(1,0,0),tilt)
        blades=b if blades is None else blades.union(b)
    parts.append((blades, GRASS))
    return "f", "4200 x 1000 x 900mm (tiles)", parts

def _grass_margin_variant(seed, tussocks, low):
    # `margin-variants`: the grass margin's strip with another lie, so a run
    # of bank is not one 4.2 m strip repeated every 3.6 m. `tussocks` blades
    # gather round a few uneven centres (gaps between); `low` keeps them
    # short with a handful of tall stalks. Same blade sticks and extent as f48.
    import random
    rng = random.Random(seed)
    centres = [(rng.uniform(-1900, 1900), rng.uniform(-350, 300), rng.uniform(0.6, 1.3)) for _ in range(tussocks)]
    blades = None
    for i in range(48):
        cx, cy, k = centres[i % len(centres)]
        x = max(-2100, min(2100, cx + rng.gauss(0, 380)))
        y = max(-500, min(450, cy + rng.gauss(0, 160)))
        if low:
            h = rng.uniform(220, 420) if i % 9 else rng.uniform(650, 880)
        else:
            h = min(880, (rng.uniform(300, 600) + (y + 500) / 950 * rng.uniform(0, 300)) * k)
        b = cq.Workplane("XY").rect(16, 7).extrude(h).translate((x, y, 0))
        tilt = rng.uniform(-14, 14)
        if abs(tilt) > 3:
            b = b.rotate((x, y, 0), (1, 0, 0), tilt)
        blades = b if blades is None else blades.union(b)
    return [(blades, GRASS)]


def f48_grass_margin_b():
    return "f", "4200 x 1000 x 900mm (tiles)", _grass_margin_variant(4801, 6, False)


def f48_grass_margin_c():
    return "f", "4200 x 1000 x 900mm (tiles)", _grass_margin_variant(4802, 9, True)


def f49():
    # grassy berm (`bank-berm`): the low grass bank a river keeps at its
    # edge, so flat land does not meet the water flush. An 8 m tile laid end
    # to end (7.6 m spacing overlaps the joints). The water side is -Y (the
    # axis swap turns it to +Z, which placement faces at the water): a toe
    # 0.25 m under the water, a wet-earth band to 0.15 m, a grass slope to a
    # rounded 0.6 m crest and a long back slope sinking under the ground.
    # Keep the profile in step with BERM_PROFILE_M in waterlineMargin.ts.
    parts=[]
    earth=[(-1500,-250),(-1100,150),(-1000,150),(-800,-250)]
    grass=[(-1000,150),(-700,420),(-350,560),(0,600),(400,570),
           (1100,380),(2000,120),(2600,-100),(2600,-250),(-800,-250)]
    def strip(pts):
        return (cq.Workplane("YZ").polyline(pts).close().extrude(8000)
                .translate((-4000,0,0)))
    parts.append((strip(earth), WETBAND))
    parts.append((strip(grass), GRASSLIP))
    return "f", "8000 x 4100 x 600mm (tiles)", parts

def f47():  # distant town skyline 100x20x35
    p=[]; random.seed(62)
    for i in range(16):
        x=-46000+i*6000; h=random.uniform(12000,35000); w=random.uniform(3500,5500)
        p.append((box(w,8000,h,(x,0,h/2)), SKYLINE))
    return "f","100000 x 20000 x 35000mm (backdrop, tiles)",p


# `kit-ridges` (docs/graphics-roadmap.md) — the mid-row backdrop hills were
# ellipsoids: from two kilometres a rower saw smooth grey domes. With
# SCENERY_RIDGES=1 they are ruled lofts through jagged cross-sections
# instead: a fractal crest line (midpoint displacement, seeded) that is
# highest at the middle section and falls away to the front and back, so the
# silhouette is a ridgeline and the faceted slopes catch the light. Without
# the variable the build is unchanged.
RIDGES = os.environ.get("SCENERY_RIDGES") == "1"


CREST_TAPER = 0.15


def _crest(n, seed, rough, peaks):
    """A crest line of n + 1 heights in [0, 1]: peaks (x in [0, 1], height) shaped by midpoint displacement."""
    rng = random.Random(seed)
    xs = [i / n for i in range(n + 1)]
    # Rounded peaks (a raised cosine), so the hills roll rather than spike.
    base = [max(h * 0.5 * (1.0 + math.cos(math.pi * min(1.0, abs(x - px) / w))) for px, h, w in peaks) for x in xs]
    noise = [0.0] * (n + 1)
    step, amp = n, rough
    while step > 1:
        half = step // 2
        for i in range(half, n, step):
            noise[i] = (noise[i - half] + noise[i + half]) / 2 + rng.uniform(-amp, amp)
        step, amp = half, amp * 0.55
    # Both ends fall to the ground over the outer CREST_TAPER of the crest
    # (a raised cosine): a crest that stopped at half its height ended in a
    # vertical cliff, a streaked grey slab on the horizon (reports/gfx/surv10).
    taper = [0.5 * (1.0 - math.cos(math.pi * min(1.0, min(x, 1.0 - x) / CREST_TAPER))) for x in xs]
    return [max(0.02, min(1.0, b + d * (0.25 + b)) * t) for b, d, t in zip(base, noise, taper)]


def _ridge(width, depth, height, seed, peaks, rough=0.22, n=48, sections=((-1.0, 0.06), (-0.45, 0.62), (0.0, 1.0), (0.5, 0.55), (1.0, 0.05))):
    """A ridge `width` x `depth` x `height` mm, crest along x, lofted through `sections` (y as a share of depth / 2, height share)."""
    crest = _crest(n, seed, rough, peaks)
    wires = []
    for k, (ys, hs) in enumerate(sections):
        y = ys * depth / 2
        # Each section wanders a little along the crest, so the slopes are not ruled planes.
        jitter = random.Random(seed * 31 + k)
        top = [cq.Vector(-width / 2 + width * i / n, y, max(1.0, height * hs * c * jitter.uniform(0.85, 1.1)))
               for i, c in enumerate(crest)]
        pts = [cq.Vector(width / 2, y, 0.0), cq.Vector(-width / 2, y, 0.0)] + top
        wires.append(cq.Wire.makePolygon(pts, close=True))
    return cq.Workplane().add(cq.Solid.makeLoft(wires, ruled=True))


# A ridge keeps its kit model's size (the ellipsoid it replaces): it is a
# change of shape, not of height. The far row falls back to these hills where
# there is no relief data, and a ridge built half again as tall and narrower
# stood as an alpine range over a flat Dutch canal (gfx lab, course 277).
# The loft's section jitter lifts the crest up to 10 %, so the nominal
# heights sit that far under the kit's tops (30 m and 8 m);
# `src/__tests__/ridgeBuildEnvelope.test.ts` holds the shipped rungs to them.
def _f46_ridges():  # far hill ridge 250x60x27, a crest line
    p = []
    p.append((_ridge(250000, 60000, 27000, 46, ((0.22, 0.8, 0.6), (0.58, 1.0, 0.6), (0.9, 0.62, 0.5)), rough=0.05, n=40), HILLFAR))
    return "f", "250000 x 60000 x 27000mm (backdrop, tiles)", p


def _f10_ridges():  # rolling meadow ridge 66x40x7, a gentle crest line
    p = []
    p.append((_ridge(66000, 40000, 7000, 10, ((0.3, 0.9, 0.8), (0.72, 1.0, 0.8)), rough=0.05, n=24), GRASS))
    return "f", "66000 x 40000 x 7000mm (tiles)", p


if RIDGES:
    f46 = _f46_ridges
    f10 = _f10_ridges


# After every recipe it replaces: f35 is defined below the plant recipes.
if PLANTS_NATURAL:
    f21 = _f21_natural
    f27 = _f27_natural
    f25 = _f25_natural
    f26 = _f26_natural
    f35 = _f35_natural


def _rock_noise(seed):
    """Smooth value noise over a plane, 0 to 1."""
    rng = random.Random(seed)
    grid = [[rng.random() for _ in range(64)] for _ in range(64)]
    def at(x, y):
        i, j = math.floor(x), math.floor(y)
        u, v = x - i, y - j
        u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
        g = lambda a, b: grid[a % 64][b % 64]
        return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v
    return at


def _triangles(tris):
    """Triangles as one shape, the way they face kept."""
    faces = []
    for a, b, c in tris:
        a, b, c = (cq.Vector(*p) for p in (a, b, c))
        if (b - a).cross(c - a).Length < 100:                       # a sliver
            continue
        faces.append(cq.Face.makeFromWires(cq.Wire.makePolygon([a, b, c], close=True)))
    return cq.Workplane().add(cq.Compound.makeCompound(faces))


WEAR_MM = 620.0


def _rock_wall(cols, risers, seed=55, thick=(1700, 4200), blocks=5200):
    # The rock on a stretch of cliff 20 m along and 16 high: beds of limestone
    # tilted along the face, each a slab standing out or back from the next,
    # broken across by joints, some blocks fallen away. Front is +Y.
    # It lies on a wall of the terrain that leans back 0.4 m a metre
    # (`CLIFF_LEAN` in cliffs.ts), whose foot is 2 m behind its front, and is
    # let into it at both sides and along its edge: there the hill's own rock
    # and turf show. Copies stand 14 m apart, so the middle of one covers the
    # sides of the next. All tilt one way, as beds do.
    width, depth, height = 20000.0, 10000.0, 16000.0
    w, foot, lean, dip = width / 2, depth / 2 - 2000.0, 0.4, 0.62
    rng = random.Random(seed)
    chips, swell = _rock_noise(seed), _rock_noise(seed + 2)
    of = lambda *key: random.Random(str((seed,) + key)).random()
    # Where the beds part, by their height at the middle.
    parts = [-dip * w - 2000.0]
    while parts[-1] < height + dip * w:
        parts.append(parts[-1] + rng.uniform(*thick))
    joints = []
    for _ in parts:
        line = [-w - rng.uniform(0, blocks)]
        while line[-1] < w + blocks:
            line.append(line[-1] + blocks * rng.uniform(0.4, 1.6))
        joints.append(line)
    ease = lambda t: max(0.0, min(1.0, t)) ** 2 * (3 - 2 * max(0.0, min(1.0, t)))

    def crest(x):
        """Lower at the sides: where a cliff runs out, the wall falls away under them."""
        return height - 6500 * ease((abs(x) - 4200) / (w - 4200))

    def out(bed, x, z, t):
        """How far the rock stands out of the wall, `t` of the way up its bed."""
        line = joints[bed]
        # Joints cross the beds, so they lean as well.
        along = x + 0.5 * z - 4000
        k = max(0, max((i for i, at in enumerate(line) if at <= along), default=0))
        u = min(1.0, max(0.0, (along - line[k]) / (line[min(k + 1, len(line) - 1)] - line[k] or 1)))
        y = 1500 * of("bed", bed) ** 1.3 - 250 + 700 * (swell(x / 6000 + 5, z / 6000) - 0.5)
        y += 650 * (of("turn", bed, k) - 0.5) * (u - 0.5) + 500 * (of("tilt", bed, k) - 0.35) * (t - 0.5)
        if of("fallen", bed, k) > 0.76:
            y -= 900
        y += 170 * (chips(x / 900, z / 900) - 0.5) + 90 * (chips(x / 350 + 7, z / 350) - 0.5)
        y = max(-500.0, min(1950.0, y))
        # Let into the wall at the sides and under the turf of its edge.
        side, edge = ease((w - abs(x)) / 4600), ease((crest(x) - z) / (2200 + 2600 * swell(x / 2600, 3.3)))
        return min(-2200 + (y + 2200) * side, -1500 + (y + 1500) * edge)

    # Weather takes the edges first: the rock is what stands out on average
    # round a point, so slabs end in a round and not in a blade.
    ring = [(0.0, 0.0, 2.0)] + [(math.cos(k * math.pi / 4), math.sin(k * math.pi / 4), 1.0) for k in range(8)] + [(0.5 * math.cos(k * math.pi / 2 + 0.4), 0.5 * math.sin(k * math.pi / 2 + 0.4), 1.5) for k in range(4)]
    def worn(x, z):
        total = weights = 0.0
        for dx, dz, weight in ring:
            px, pz = max(-w, min(w, x + dx * WEAR_MM)), max(0.0, z + dz * WEAR_MM)
            level = pz - dip * px
            bed = max(0, min(len(parts) - 2, bisect.bisect_right(parts, level) - 1))
            total += weight * out(bed, px, pz, (level - parts[bed]) / (parts[bed + 1] - parts[bed]))
            weights += weight
        return total / weights

    # Its rows lie close together on either side of a bed's edge, where the round is.
    steps = {1: (0.0, 0.5), 2: (0.0, 0.14, 0.5, 0.86), 4: (0.0, 0.1, 0.24, 0.5, 0.76, 0.9)}[risers]
    rows = [(bed, t) for bed in range(len(parts) - 1) for t in steps]
    grid = []
    for i in range(cols + 1):
        x = -w + width * i / cols
        if 0 < i < cols:
            x += rng.uniform(-0.3, 0.3) * width / cols
        column = []
        for bed, t in rows:
            z = parts[bed] + (parts[bed + 1] - parts[bed]) * t + dip * x + 260 * (chips(x / 2600 + 3, bed * 2.7) - 0.5)
            z = max(0.0, min(crest(x), z))
            column.append((x, foot - lean * z + worn(x, z), z))
        grid.append(column)
    rock = []
    for i in range(cols):
        for r in range(len(rows) - 1):
            # Seen from the front +X is on the left.
            a, b, c, e = grid[i + 1][r], grid[i][r], grid[i][r + 1], grid[i + 1][r + 1]
            rock += [(a, b, c), (a, c, e)] if math.dist(a, c) < math.dist(b, e) else [(a, b, e), (b, c, e)]
    return [(_triangles(rock), CLIFF)]


def _rock_face(far=False, **shape):
    # One stretch of a mapped cliff, repeated along its line and stretched to its height.
    detail = (10, 1) if far else (64, 4) if HQ else (30, 2)
    return _rock_wall(*detail, **shape)


def f55():  # tilted beds of rock 20x10x16 (`terrain-cliffs`)
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face()


def f55_far():
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face(far=True)


def f58():  # the same rock in thin beds, much of it fallen
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face(seed=81, thick=(1200, 2900), blocks=3800)


def f58_far():
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face(far=True, seed=81, thick=(1200, 2900), blocks=3800)


def f59():  # the same rock, in great slabs
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face(seed=23, thick=(2800, 5600), blocks=7600)


def f59_far():
    return "f", "20000 x 10000 x 16000mm (overlapping)", _rock_face(far=True, seed=23, thick=(2800, 5600), blocks=7600)


def _worn(tri, middle, seed, n, girth):
    """One side of a block in n x n, its corners and edges worn round and its face uneven."""
    lumps = _rock_noise(seed)
    def at(u, v):
        w = n - u - v
        p = [(tri[0][k] * w + tri[1][k] * u + tri[2][k] * v) / n for k in range(3)]
        # What stands out farther than the block is wide on average goes first.
        far = math.dist(p, middle)
        keep = 1 - 0.62 * max(0.0, far - 0.86 * girth) / far
        dent = 0.08 * lumps(p[0] / 330 + p[2] / 410, p[1] / 330 - p[2] / 290)
        return tuple(m + (x - m) * keep * (1.06 - dent) for x, m in zip(p, middle))
    out = []
    for u in range(n):
        for v in range(n - u):
            out.append((at(u, v), at(u + 1, v), at(u, v + 1)))
            if u + v < n - 1:
                out.append((at(u + 1, v), at(u + 1, v + 1), at(u, v + 1)))
    return out


def _broken_rock(blocks, sheet):
    # What has come off the face: angular blocks on a slope of small stuff,
    # low in front (+Y) and heaped to 2.5 m behind.
    from scipy.spatial import ConvexHull
    rng = random.Random(57)
    width, depth, rise = 12000.0, 5400.0, 2400.0
    ground = lambda x, y: rise * (0.5 - y / depth) * max(0.0, 1 - (2 * abs(x) / width) ** 4) - 250
    scree, rock = [], []
    lumps = _rock_noise(57)
    at = lambda i, j: (lambda x, y: (x, y, ground(x, y) + (420 * lumps(x / 900, y / 900) if 0 < i < sheet and 0 < j < 4 else -300)))(
        width * (i / sheet - 0.5), depth * (0.5 - j / 4))
    for i in range(sheet):
        for j in range(4):
            a, b, c, e = at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)
            scree += [(a, c, b), (a, e, c)]
    for k in range(blocks):
        big = k < blocks * 0.4
        r = rng.uniform(850, 1500) if big else rng.uniform(330, 800)
        x = (-0.5 + (k % 7 + rng.random()) / 7) * width * 0.88
        y = rng.uniform(-depth * 0.4, depth * 0.1) if big else rng.uniform(-depth * 0.2, depth * 0.4)
        long, deep, tall = rng.uniform(0.8, 1.35), rng.uniform(0.7, 1.1), rng.uniform(0.55, 0.95)
        turn, tip = rng.uniform(0, math.pi), rng.uniform(-0.4, 0.4)
        # A box with its corners knocked off, and a break across three sides.
        points = [(sx * rng.uniform(0.55, 1), sy * rng.uniform(0.55, 1), sz * rng.uniform(0.6, 1)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
        points += [(rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4), 1.08), (1.1, rng.uniform(-0.4, 0.4), rng.uniform(-0.3, 0.3)), (rng.uniform(-0.4, 0.4), 1.1, rng.uniform(-0.3, 0.3))]
        placed = []
        for px, py, pz in points:
            px, py, pz = px * long * r * 0.8, py * deep * r * 0.8, pz * tall * r * 0.8
            py, pz = py * math.cos(tip) - pz * math.sin(tip), py * math.sin(tip) + pz * math.cos(tip)
            placed.append((x + px * math.cos(turn) - py * math.sin(turn), y + px * math.sin(turn) + py * math.cos(turn), ground(x, y) + r * rng.uniform(0.28, 0.42) + pz))
        middle = [sum(p[k] for p in placed) / len(placed) for k in range(3)]
        girth = sum(math.dist(p, middle) for p in placed) / len(placed)
        finer = (4 if big else 3) if HQ else 2 if big and blocks > 5 else 1
        for t in ConvexHull(placed).simplices:
            a, b, c = (placed[m] for m in t)
            u, v = [b[m] - a[m] for m in range(3)], [c[m] - a[m] for m in range(3)]
            out = (u[1] * v[2] - u[2] * v[1]) * (a[0] - middle[0]) + (u[2] * v[0] - u[0] * v[2]) * (a[1] - middle[1]) + (u[0] * v[1] - u[1] * v[0]) * (a[2] - middle[2])
            rock += _worn((a, b, c) if out > 0 else (a, c, b), middle, k, finer, girth)
    return [(_triangles(rock), CLIFF), (_triangles(scree), STRATA)]


def f57():  # fallen blocks 12x5.4x3.5 (`terrain-cliffs`)
    # At the foot of a rock face, and where a steep shore meets the water.
    return "f", "12000 x 5400 x 3500mm (overlapping)", _broken_rock(19, 10)


def f57_far():
    return "f", "12000 x 5400 x 3500mm (overlapping)", _broken_rock(5, 4)


def f56():  # masonry foundation 10x10x10 (`terrain-heightmap`)
    # Stands under a building on a slope, stretched to its footprint and down
    # to the lowest ground under it. Plain, as it is stretched every way.
    return "f", "10000 x 10000 x 10000mm (stretched)", [(box(10000, 10000, 10000, (0, 0, 5000)), STRATA)]


def f50():  # distant townscape strip 100x20x14 (`ring-townscape`)
    # A village or suburb seen across the water: two staggered rows of
    # two-storey houses under red-brown gable roofs, tree crowns between and
    # behind them. The far ring put the f47 high-rise skyline (12-35 m
    # blocks) behind every residential or village shore; this is the low
    # town for those. Light: the ring places one every 90 m on both banks.
    return "f", "100000 x 20000 x 14000mm (backdrop, tiles)", _townscape(49, ((-4000, 8), (5000, 6)), (7000, 10000), (5500, 7000), 16)


def f50_townscape_strip_b():
    # `townscape-variants`: a leafy suburb, fewer and wider houses among more trees.
    return "f", "100000 x 20000 x 14000mm (backdrop, tiles)", _townscape(149, ((-4000, 6), (5000, 5)), (9000, 12000), (5200, 6400), 24)


def f50_townscape_strip_c():
    # `townscape-variants`: a close-built terrace, narrow three-storey houses, few trees.
    return "f", "100000 x 20000 x 14000mm (backdrop, tiles)", _townscape(249, ((-4000, 11), (5000, 9)), (5500, 7500), (8000, 9500), 8)


def _townscape(seed, rows, width, wall, crowns_n):
    from .core import _frustum, gable
    from .tier_r import _compound
    p = []
    rng = random.Random(seed)
    walls = ["#d8d4cc", "#a89e8e", "#c8bc9a"]
    roofs = ["#8a4a2e", "#6e5a42"]
    crowns = ["#3e6b32", "#3a5238"]
    wall_parts = {c: [] for c in walls}
    roof_parts = {c: [] for c in roofs}
    crown_parts = {c: [] for c in crowns}
    for row, (y0, n) in enumerate(rows):
        xs = [-46000 + (92000 / (n - 1)) * i + rng.uniform(-1500, 1500) for i in range(n)]
        for x in xs:
            w, d = rng.uniform(*width), rng.uniform(7000, 9000)
            wall_h = rng.uniform(*wall) + row * 600
            rise = rng.uniform(2800, 3800)
            y = y0 + rng.uniform(-800, 800)
            wall_parts[rng.choice(walls)].append(box(w, d, wall_h, (x, y, wall_h / 2)))
            # Ridge along the strip or across it, as a street's houses turn.
            roof = gable(w + 600, d + 600, wall_h, wall_h + rise, x, y, 0)
            if rng.random() < 0.35:
                roof = roof.rotate((x, y, 0), (x, y, 1), 90)
            roof_parts[rng.choice(roofs)].append(roof)
    step = 102400 / crowns_n
    for i in range(crowns_n):                             # crowns between and behind the houses
        x = -48000 + i * step + rng.uniform(-1500, 1500)
        y = rng.choice((1000, 9500)) + rng.uniform(-1000, 1000)
        r, h = rng.uniform(3000, 4500), rng.uniform(9000, 13000)
        c = rng.choice(crowns)
        crown_parts[c].append(_frustum(r, r * 0.35, h * 0.45, (x, y, h * 0.55), n=6))
        crown_parts[c].append(_frustum(r, r * 0.6, h * 0.3, (x, y, h * 0.55), direction=(0, 0, -1), n=6))
    for group in (wall_parts, roof_parts, crown_parts):
        for colour, solids in group.items():
            if solids:
                p.append((_compound(solids), colour))
    return p


# --- `regional-reeds`: the waterline fringe by climate ---------------------
# f03 is a northern Phragmites fringe, and it lined every course in the world.
# These keep its 8.4 m sedge mat, so pieces still overlap at every joint, and
# change what stands in it: giant cane in the Mediterranean and the deserts,
# cattails in North America, papyrus in the tropics, tussock sedge in
# Australia (src/lib/scenery/regionalReeds.ts). Kit colours only.

def _fringe_mat():
    return (cq.Workplane("YZ").polyline([(-2500,0),(-1500,120),(1500,150),(2500,0)]).close()
            .extrude(8400).translate((-4200,0,0)))

def _stem(x, y, h, w, tilt, base=60):
    r = cq.Workplane("XY").rect(w, w).extrude(h).translate((x, y, base))
    return r.rotate((x, y, base), (1, 0, 0), tilt) if abs(tilt) > 4 else r

def _join(a, b):
    return b if a is None else a.union(b)

def f03_cane():
    """Giant cane (Arundo): tall sage stems in a dense wall, a strap leaf off
    each, a buff plume on a few."""
    from .palette import MARRAM
    import random; random.seed(31)
    parts = [(_fringe_mat(), MOSS)]
    stems = leaves = plumes = None
    for i in range(36):
        x = random.uniform(-4000, 4000); y = random.uniform(-1800, 1400)
        h = random.uniform(2400, 3800); tilt = random.uniform(-8, 8)
        stems = _join(stems, _stem(x, y, h, 70, tilt))
        z = 60 + h * random.uniform(0.45, 0.8); side = random.choice((-1, 1))
        leaf = (cq.Workplane("XY").box(90, 700, 20).translate((x, y + side * 330, z))
                .rotate((x, y, z), (1, 0, 0), side * 25))
        leaves = _join(leaves, leaf)
        if i % 4 == 0:
            plumes = _join(plumes, cq.Workplane("XY").rect(160, 160).workplane(offset=600).rect(20, 20).loft()
                           .translate((x, y, 60 + h)))
    parts += [(stems, MARRAM), (leaves, GRASS), (plumes, REED_HEAD)]
    return "f", "8400 x 5000 x 4400mm (tiles)", parts

def f03_cattail():
    """Cattails (Typha): flat green blades, and brown cigar heads on stalks."""
    from .palette import MUDWET
    import random; random.seed(37)
    parts = [(_fringe_mat(), MOSS)]
    blades = stalks = heads = None
    for i in range(60):
        x = random.uniform(-4000, 4000); y = random.uniform(-2200, 1800)
        h = random.uniform(1000, 1900); tilt = random.uniform(-14, 14)
        blades = _join(blades, (cq.Workplane("XY").rect(70, 18).extrude(h).translate((x, y, 60))
                                .rotate((x, y, 60), (1, 0, 0), tilt)))
        if i % 3 == 0:
            sh = h + random.uniform(-100, 250)
            stalks = _join(stalks, _stem(x + 60, y, sh, 30, 0))
            heads = _join(heads, cq.Workplane("XY").box(90, 90, 300).translate((x + 60, y, 60 + sh - 260)))
    parts += [(blades, GRASS), (stalks, REED), (heads, MUDWET)]
    return "f", "8400 x 5000 x 2200mm (tiles)", parts

def f03_papyrus():
    """Papyrus: bare green stems, each crowned with a flat umbel."""
    from .palette import HEDGE
    import random; random.seed(41)
    parts = [(_fringe_mat(), MOSS)]
    stems = umbels = None
    for i in range(32):
        x = random.uniform(-4000, 4000); y = random.uniform(-1800, 1500)
        h = random.uniform(1500, 2700); tilt = random.uniform(-10, 10)
        stems = _join(stems, _stem(x, y, h, 45, tilt))
        umbel = (cq.Workplane("XY").rect(60, 60).workplane(offset=260).rect(620, 620).loft()
                 .translate((x, y, 60 + h - 40)))
        if abs(tilt) > 4:
            umbel = umbel.rotate((x, y, 60), (1, 0, 0), tilt)
        umbels = _join(umbels, umbel)
    parts += [(stems, GRASS), (umbels, HEDGE)]
    return "f", "8400 x 5000 x 3000mm (tiles)", parts

def f03_tussock():
    """Tussock sedge (Lomandra, Carex): low fountains of fine leaves, sage
    and straw, in clumps along the water. Each clump is three crossed fans
    with a ragged, spiky top edge."""
    from .palette import MARRAM
    import math, random; random.seed(43)
    parts = [(_fringe_mat(), MOSS)]
    sage, straw = [], []
    for i in range(18):
        x = random.uniform(-3500, 3500); y = random.uniform(-1900, 1500)
        h = random.uniform(600, 1100); w = random.uniform(450, 700)
        spikes = [(0, 0), (-w, h * 0.75), (-w * 0.35, h * 0.8), (0, h), (w * 0.35, h * 0.8), (w, h * 0.75)]
        turn = random.uniform(0, 60)
        for k in range(3):
            fan = (cq.Workplane("XZ").polyline(spikes).close().extrude(20).translate((0, 10, 0))
                   .rotate((0, 0, 0), (0, 0, 1), turn + k * 60).translate((x, y, 40)).val())
            (straw if i % 3 == 0 else sage).append(fan)
    # A compound, not a union: crossed fans fused cut each other into slivers.
    parts += [(cq.Compound.makeCompound(sage), MARRAM), (cq.Compound.makeCompound(straw), REED)]
    return "f", "8400 x 5000 x 1200mm (tiles)", parts


# ---------------------------------------------------------------------------
# `garden-boundaries` — what stands between a riverside home and the water,
# by region (src/lib/scenery/gardenBoundaries.ts). One 6 m tile each, along
# X, in the tier's own swatches.
# ---------------------------------------------------------------------------

def f51():  # clipped garden hedge 6x0.8x1.3
    p = []
    body = cq.Workplane("XY").box(6000, 800, 1300).edges("|X").chamfer(220).translate((0, 0, 650))
    p.append((body, "#3E6B32"))
    # A darker crown along the top: clipped hedges are lit on the top, shaded beneath.
    p.append((box(5960, 520, 120, (0, 0, 1240)), "#3a5238"))
    return "f", "6000 x 800 x 1300mm (tiles)", p


def f52():  # white picket fence 6x0.1x1.0
    p = []
    for xo in (-2950, 0, 2950):
        p.append((box(100, 100, 1050, (xo, 0, 525)), "#F2F2F0"))
    for z in (300, 750):
        p.append((box(6000, 30, 90, (0, 30, z)), "#F2F2F0"))
    for i in range(24):
        x = -2875 + i * 250
        picket = cq.Workplane("XZ").polyline([(-40, 80), (40, 80), (40, 880), (0, 980), (-40, 880)]).close().extrude(-22).translate((x, 45, 0))
        p.append((picket.val(), "#F2F2F0"))
    return "f", "6000 x 100 x 1050mm (tiles)", p


def f53():  # rendered garden wall with stone coping 6x0.4x1.1
    p = []
    p.append((box(6000, 300, 950, (0, 0, 475)), "#d8d4cc"))
    p.append((box(6000, 400, 120, (0, 0, 1010)), "#a89e8e"))
    for xo in (-2850, 2850):
        p.append((box(400, 400, 1150, (xo, 0, 575)), "#a89e8e"))
    return "f", "6000 x 400 x 1150mm (tiles)", p


def f54():  # timber paling fence 6x0.1x1.8
    p = []
    p.append((box(6000, 40, 1700, (0, 30, 950)), "#8B7355"))
    for xo in (-2950, 0, 2950):
        p.append((box(100, 100, 1850, (xo, -40, 925)), "#6e5a42"))
    for z in (400, 1500):
        p.append((box(6000, 50, 90, (0, -15, z)), "#6e5a42"))
    return "f", "6000 x 100 x 1850mm (tiles)", p
