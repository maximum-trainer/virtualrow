"""Tier E: vegetation, its autumn variants, and the woodland blocks with their far rungs.

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .palette import (  # noqa: F401
    ALD_AUT,
    ALD_BARK,
    ALD_FOL,
    BARK_PLANE,
    BEECH_AUT,
    BEECH_BARK,
    BEECH_FOL,
    BIR_AUT,
    BIR_BARK,
    BIR_FOL,
    CYP,
    CYP_BARK,
    EWP_BARK,
    EWP_NDL,
    FMAP_AUT,
    FMAP_BARK,
    FMAP_FOL,
    GRASS,
    GRASS_DRY,
    HC_AUT,
    HC_BARK,
    HC_FOL,
    LEAF1,
    LEAF2,
    LIME_AUT,
    LIME_BARK,
    LIME_FOL,
    LOAK_BARK,
    LOAK_FOL,
    RAIN_BARK,
    RAIN_FOL,
    GUM_BARK,
    GUM_FOL,
    ZEL_BARK,
    ZEL_FOL,
    ACA_BARK,
    ACA_FOL,
    DGF_BARK,
    DGF_NDL,
    SPR_BARK,
    SPR_NDL,
    BCY_BARK,
    BCY_FOL,
    MAP_BARK,
    MAP_FOL,
    NL_REED,
    OAK_AUT,
    OAK_BARK,
    OAK_FOL,
    OLIVE_BARK,
    OLIVE_FOL,
    PALM_FR,
    PALM_TR,
    PLANE_AUT,
    PLANE_FOL,
    POLL_TR,
    POLL_WH,
    POP_AUT,
    POP_BARK,
    POP_FOL,
    REED_HEAD,
    RMAP_AUT,
    SCP_BARK,
    SCP_NDL,
    SILB_AUT,
    SILB_BARK,
    SILB_FOL,
    STPINE_BARK,
    STPINE_FOL,
    SYCA_AUT,
    SYCA_BARK,
    SYCA_FOL,
    WIL_AUT,
    WIL_BARK,
    WIL_FOL,
    WIL_TWIG,
    WOOD_SHADE,
    WOOD_TRUNK_BROAD,
    WOOD_TRUNK_CONIFER,
)
from .core import (  # noqa: F401
    _frustum,
    _hue,
    _lump,
    box,
    cone,
    ellipsoid,
)

# ============================================================
# TIER E - vegetation (stylized low-poly; flat colour)
# Trunk + crown as separate coloured parts (boolean-free).
#
# #1036 — the foliage dome must sit flush on the trunk at every LOD: the
# bottom of the main crown ellipsoid (z_centre - rz) has to be at or below
# the trunk top (trunk h), with a ~500 mm overlap so a tessellation gap or
# slight simplification at LOD1 never reveals sky between them. New tree
# recipes keep that rule; `tree_canopy_flush_invariant()` below asserts it
# at build time.
# ============================================================
def _trunk(h, r0, r1, bark, cx=0, cy=0):
    return (cone(r0, r1, h, (cx, cy, 0)), bark)

def e01():  # london plane 22m
    p=[_trunk(11000,450,320,BARK_PLANE)]  # #1036: lifted trunk top to crown bottom + 500
    p.append((ellipsoid(6500,6500,5000,(0,0,15500)), PLANE_FOL))
    p.append((ellipsoid(4000,4000,3200,(2500,1500,12500)), PLANE_FOL))
    p.append((ellipsoid(4000,4000,3200,(-2500,-1200,13000)), PLANE_FOL))
    return "e","H 22000mm (London plane)",p

def _willow_trunk(bark):
    # A twelve-sided tapered prism: the round cone tessellated to 650-950
    # triangles, more than the whole crown, and kept the bare e22 over the
    # LOD1 threshold with no LOD1 the builder could accept.
    taper=math.degrees(math.atan((600-450)/4200))
    return (cq.Workplane("XY").polygon(12,2*600).extrude(4200,taper=taper).val(), bark)

def _willow_crown(colour):
    # A weeping willow is a dome with a curtain hanging from its rim almost
    # to the water; the two ellipsoids it was read as a round blob
    # (silhouette, 2026-12-23). Sixteen overlapping tapered eight-sided
    # drapes, wide at the rim and flaring a little outward, alternate in
    # length for a scalloped hem; ~30 triangles each, against ~800 for an
    # ellipsoid.
    parts=[]
    n=16
    for i in range(n):
        az=i*360.0/n
        length=6800 if i%2==0 else 6000
        taper=math.degrees(math.atan((1300-750)/length))
        drape=cq.Workplane("XY").polygon(8,2600).extrude(length,taper=taper).val()
        drape=drape.rotate((0,0,0),(1,0,0),180)                          # wide end up, hanging down
        drape=drape.rotate((0,0,0),(0,1,0),-4)                           # flare the hem a little outward (+X)
        drape=drape.translate((4700,0,8400)).rotate((0,0,0),(0,0,1),az)
        parts.append(drape)
    # The dome on its own: inside one compound with the drapes it was
    # tessellated as coarsely as the whole crown.
    return [(ellipsoid(5600,5600,3000,(0,0,8400)), colour), (cq.Compound.makeCompound(parts), colour)]

def e02():  # weeping willow 14m
    p=[_willow_trunk(WIL_BARK)]  # #1036: trunk top meets crown bottom
    p.extend(_willow_crown(WIL_FOL))
    return "e","H 14000mm (weeping willow)",p

def e03():  # lombardy poplar 26m
    p=[_trunk(4000,400,250,POP_BARK)]
    p.append((ellipsoid(2400,2400,11500,(0,0,14000)), POP_FOL))     # narrow column
    return "e","H 26000mm (Lombardy poplar)",p

def e04():  # english oak 20m
    p=[_trunk(9000,800,600,OAK_BARK)]  # #1036: trunk now reaches crown bottom
    p.append((ellipsoid(6500,6500,4500,(0,0,13000)), OAK_FOL))
    p.append((ellipsoid(4200,4200,3200,(3500,2000,10500)), OAK_FOL))
    p.append((ellipsoid(4200,4200,3200,(-3200,-2500,11000)), OAK_FOL))
    return "e","H 20000mm (English oak)",p

def e05():  # red maple 18m
    p=[_trunk(6500,500,360,MAP_BARK)]  # #1036
    p.append((ellipsoid(4200,4200,5500,(0,0,11500)), MAP_FOL))
    return "e","H 18000mm (red maple)",p

def e06():  # white birch 16m (clump of 3)
    p=[]
    for cx,cy,r in [(0,0,220),(-700,400,180),(600,-300,170)]:
        p.append(_trunk(16000,r,120,BIR_BARK,cx,cy))
        p.append((ellipsoid(2200,2200,3000,(cx,cy,12500)), BIR_FOL))
    return "e","H 16000mm (white birch)",p

def e07():  # eastern white pine 28m (tiered whorls)
    p=[_trunk(6000,600,300,EWP_BARK)]
    z=6000
    for r in (5200,4300,3400,2500,1500):
        p.append((cone(r,0,4500,(0,0,z)), EWP_NDL))
        z+=4400
    return "e","H 28000mm (eastern white pine)",p

def e08():  # scots pine 20m (bare trunk, flat crown)
    p=[_trunk(13800,500,320,SCP_BARK)]  # #1036: trunk meets flat crown bottom
    p.append((ellipsoid(5000,5000,2200,(0,0,15500)), SCP_NDL))
    p.append((ellipsoid(3200,3200,1600,(1500,0,17500)), SCP_NDL))
    return "e","H 20000mm (Scots pine)",p

def e09():  # alder scrub 6m (multi-stem shrub)
    p=[]; random.seed(4)
    for i in range(5):
        a=math.radians(i*72); x=400*math.cos(a); y=400*math.sin(a)
        p.append(_trunk(4000,150,90,ALD_BARK,x,y))
    p.append((ellipsoid(2600,2600,2400,(0,0,4200)), ALD_FOL))
    p.append((ellipsoid(1800,1800,1600,(1200,600,3000)), ALD_FOL))
    return "e","H 6000mm (alder scrub)",p

def e10():  # italian cypress 15m
    p=[_trunk(2400,240,160,CYP_BARK)]                               # #1185 FR3: short trunk
    p.append((cone(1300,200,13800,(0,0,1200)), CYP))                 # tight evergreen column
    return "e","H 15000mm (Italian cypress)",p

def e11():  # reed bed clump 2.5m
    # A fan of stems leaning out from a tight base, leaf blades arching off
    # them and a buff plume nodding at each tip. Was sixteen 20 mm upright
    # sticks: invisible past a few metres (silhouette, 2026-12-23). Stems
    # and blades are one part, the plumes another, so the clump stays two
    # meshes; tapered four-sided stems and flat blades keep it cheap.
    random.seed(7)
    def place(solid, bx, by, az, tilt):
        return solid.rotate((0,0,0),(0,1,0),tilt).rotate((0,0,0),(0,0,1),az).translate((bx,by,0))
    stems=[]; plumes=[]
    for i in range(16):
        az=random.uniform(0,360); rb=random.uniform(0,320)
        bx=rb*math.cos(math.radians(az)); by=rb*math.sin(math.radians(az))
        tilt=3+14*rb/320+random.uniform(-3,3)                           # outer stems lean further
        L=random.uniform(1900,2550)
        stem=cq.Workplane("XY").rect(36,36).workplane(offset=L).rect(12,12).loft().val()
        stems.append(place(stem,bx,by,az,tilt))
        plume=cq.Workplane("XY").rect(95,50).workplane(offset=480).rect(16,12).loft().val()
        plume=plume.rotate((0,0,0),(0,1,0),35).translate((0,0,L-40))      # nods outward
        plumes.append(place(plume,bx,by,az,tilt))
        if i%4!=3:                                                      # a blade off three stems in four
            h=random.uniform(450,1300); rise=random.uniform(55,70); spin=random.uniform(-60,60)
            ex,ez=0.0,h
            for seg,(bl,w,elev) in enumerate([(450,55,rise),(420,40,rise-75)]):  # rises, then arches over
                blade=box(bl,w,8,(bl/2,0,0)).rotate((0,0,0),(0,1,0),-elev).translate((ex,0,ez))
                ex+=bl*math.cos(math.radians(elev)); ez+=bl*math.sin(math.radians(elev))
                stems.append(place(blade.rotate((0,0,0),(0,0,1),spin),bx,by,az,tilt))
    p=[(cq.Compound.makeCompound(stems), NL_REED), (cq.Compound.makeCompound(plumes), REED_HEAD)]
    return "e","H 2500mm (reed bed clump)",p

def e12():  # pollarded willow 5m
    # A stout trunk, a swollen knuckle where it is cut back each year, and a
    # broom of whips fanning up and out from it. The whips were 60 mm
    # sticks standing straight up, lost from the bank (silhouette,
    # 2026-12-23); now 22 tapered six-sided whips leaning out 8-38 degrees,
    # fused into one part so they cost one mesh.
    trunk=cq.Workplane("XY").polygon(10,2*560).extrude(2300,taper=math.degrees(math.atan(110/2300))).val()
    p=[(trunk, POLL_TR)]                                                 # stumpy trunk
    p.append((ellipsoid(780,780,480,(0,0,2380)), POLL_TR))               # knuckle head
    random.seed(8)
    whips=[]
    for i in range(22):
        az=i*360.0/22+random.uniform(-6,6)
        r=random.uniform(150,520)
        tilt=8+30*(r-150)/370+random.uniform(-4,4)                      # outer whips lean further
        length=random.uniform(2000,2700)
        whip=cq.Workplane("XY").polygon(6,2*75).extrude(length,taper=math.degrees(math.atan(45/length))).val()
        whip=whip.rotate((0,0,0),(0,1,0),tilt).translate((r,0,2550)).rotate((0,0,0),(0,0,1),az)
        whips.append(whip)
    p.append((cq.Compound.makeCompound(whips), POLL_WH))
    return "e","H 5000mm (pollarded willow)",p

def e13():  # mown bank grass patch (tile 8m)
    p=[(box(8000,2000,120,(0,0,60)), GRASS)]
    p.append((box(8000,120,180,(0,-1000,90)), GRASS_DRY))         # mown edge
    return "e","8000 x 2000 x 150mm (mown grass, tiles)",p

def e14():  # autumn leaf litter scatter
    p=[]; random.seed(11)
    for i in range(28):
        x=random.uniform(-1400,1400); y=random.uniform(-1400,1400)
        col=LEAF1 if i%2 else LEAF2
        leaf=box(random.uniform(120,220),random.uniform(120,220),12,(x,y,6))
        p.append((leaf, col))
    return "e","3000 x 3000mm scatter (autumn leaves)",p

def e15():  # palm tree ~12m
    # A leaning, tapering trunk, a frond boss, and twelve
    # fronds in two whorls. Each frond is three broad blades that rise, arch
    # over and droop, so the crown reads as a palm's fountain rather than the
    # six stiff sticks it was (silhouette, 2026-12-23).
    import math
    H,LEAN=10800,3.0
    # A tapered ten-sided prism: a palm's ringed trunk reads faceted, and a
    # round cone tessellated to ~1,000 triangles, most of the model, too many
    # to simplify into an LOD1 without losing the frond tips.
    taper=math.degrees(math.atan((380-230)/H))
    trunk=cq.Workplane("XY").polygon(10,2*380).extrude(H,taper=taper).val()
    p=[(trunk.rotate((0,0,0),(0,1,0),LEAN), PALM_TR)]                    # one leaning, tapering trunk
    x=H*math.sin(math.radians(LEAN)); z=H*math.cos(math.radians(LEAN))
    top=(x,0,z)
    p.append((ellipsoid(650,650,800,(x,0,z+150)), PALM_FR))       # frond boss
    fronds=[]
    for whorl,(count,rise,phase) in enumerate([(7,45.0,0.0),(5,15.0,36.0)]):
        for i in range(count):
            az=phase+i*360.0/count+(7.0 if i%2 else -7.0)
            ex,ez=0.0,0.0
            for seg,(L,w,drop) in enumerate([(2200,850,0.0),(2000,780,38.0),(1700,520,78.0)]):
                elev=rise-drop
                blade=box(L,w,60,(L/2,0,0))
                blade=blade.rotate((0,0,0),(0,1,0),-elev)               # +Y rotation droops; up is negative
                blade=blade.translate((ex,0,ez))
                ex+=L*math.cos(math.radians(elev)); ez+=L*math.sin(math.radians(elev))
                blade=blade.rotate((0,0,0),(0,0,1),az).translate((top[0],top[1],top[2]+200))
                fronds.append(blade)
    # One part for the 36 blades: as separate meshes they cost 3.6x the bytes.
    p.append((cq.Compound.makeCompound(fronds), PALM_FR))
    return "e","H 12000mm (palm)",p

# #891 Wave 1 — six more deciduous and three evergreen species (D1-b).
# Same (trunk + ellipsoid crown) recipe the e01..e10 builders use.
def e16():  # European beech 22m — rounded dense
    p=[_trunk(11000,520,340,BEECH_BARK)]  # #1036
    p.append((ellipsoid(6200,6200,5000,(0,0,15500)), BEECH_FOL))
    p.append((ellipsoid(4000,4000,3200,(2600,1500,13000)), BEECH_FOL))
    p.append((ellipsoid(4000,4000,3200,(-2500,-1300,13200)), BEECH_FOL))
    return "e","H 22000mm (European beech)",p

def e17():  # horse chestnut 20m — domed crown
    p=[_trunk(9000,560,400,HC_BARK)]
    p.append((ellipsoid(6800,6800,4800,(0,0,13500)), HC_FOL))
    p.append((ellipsoid(4200,4200,3000,(3000,1800,11500)), HC_FOL))
    return "e","H 20000mm (horse chestnut)",p

def e18():  # lime / linden 22m — heart crown
    p=[_trunk(10800,480,320,LIME_BARK)]  # #1036
    p.append((ellipsoid(5800,5800,5200,(0,0,15500)), LIME_FOL))
    p.append((ellipsoid(3400,3400,2600,(2600,1500,12500)), LIME_FOL))
    p.append((ellipsoid(3400,3400,2600,(-2500,-1500,12800)), LIME_FOL))
    return "e","H 22000mm (lime / linden)",p

def e19():  # silver birch 18m — airy pendulous clump of 2
    p=[]
    for cx,cy,r in [(0,0,260),(-800,500,200)]:
        p.append(_trunk(17000,r,140,SILB_BARK,cx,cy))
        p.append((ellipsoid(2600,2600,3400,(cx,cy,14000)), SILB_FOL))
    return "e","H 18000mm (silver birch)",p

def e20():  # field maple 14m — compact rounded
    p=[_trunk(7600,360,240,FMAP_BARK)]  # #1036
    p.append((ellipsoid(3800,3800,3400,(0,0,10500)), FMAP_FOL))
    return "e","H 14000mm (field maple)",p

def e24():  # American sycamore 24m — broad spreading, peeling bark
    p=[_trunk(11800,620,420,SYCA_BARK)]  # #1036
    p.append((ellipsoid(7200,7200,5200,(0,0,16500)), SYCA_FOL))
    p.append((ellipsoid(4600,4600,3400,(3500,2000,13500)), SYCA_FOL))
    p.append((ellipsoid(4600,4600,3400,(-3400,-2200,14000)), SYCA_FOL))
    return "e","H 24000mm (American sycamore)",p

def e27():  # live oak 14m — broad low spread (evergreen)
    p=[_trunk(5000,900,620,LOAK_BARK)]
    p.append((ellipsoid(7800,7800,3600,(0,0,8500)), LOAK_FOL))
    p.append((ellipsoid(5000,5000,2600,(3600,1800,7500)), LOAK_FOL))
    p.append((ellipsoid(5000,5000,2600,(-3400,-2000,7800)), LOAK_FOL))
    return "e","H 14000mm (live oak)",p

def e28():  # Mediterranean stone pine 16m — umbrella parasol (evergreen)
    p=[_trunk(12000,500,320,STPINE_BARK)]
    p.append((ellipsoid(6200,6200,1800,(0,0,13800)), STPINE_FOL))
    p.append((ellipsoid(3800,3800,1200,(1600,900,15000)), STPINE_FOL))
    return "e","H 16000mm (Mediterranean stone pine)",p

def e29():  # olive 7m — silvered rounded (evergreen)
    p=[]; random.seed(23)
    # Gnarled multi-stem base (3 trunks leaning out).
    for i in range(3):
        a=math.radians(i*120); x=250*math.cos(a); y=250*math.sin(a)
        p.append(_trunk(3500,220,150,OLIVE_BARK,x,y))
    p.append((ellipsoid(2800,2800,2000,(0,0,5000)), OLIVE_FOL))
    p.append((ellipsoid(1800,1800,1400,(1200,700,4200)), OLIVE_FOL))
    return "e","H 7000mm (olive)",p

def e32():  # rain tree 18m — tropical umbrella, far wider than tall (evergreen)
    # Samanea saman, the shade tree of tropical riverbanks: a short trunk
    # forking low into a domed, flat-bottomed crown about 28 m across.
    p=[_trunk(6000,1000,700,RAIN_BARK)]
    p.append((ellipsoid(13000,13000,3600,(0,0,13800)), RAIN_FOL))
    p.append((ellipsoid(7000,7000,2600,(6200,2400,12000)), RAIN_FOL))
    p.append((ellipsoid(7000,7000,2600,(-6000,-2800,12300)), RAIN_FOL))
    return "e","H 18000mm (rain tree)",p

def e34():  # river red gum 24m — Australian riverbank eucalypt (evergreen)
    # Eucalyptus camaldulensis: a thick pale trunk that forks into a few
    # heavy limbs, and an open crown of separate leaf clumps with sky
    # between them, unlike the dense domes of the European broadleaves.
    p=[_trunk(15000,800,360,GUM_BARK)]
    for x,y,z,rx,rz in [(0,0,20500,3600,2000),(4300,1600,17500,3000,1700),(-3900,-1900,18200,3200,1800),
                        (1200,-4300,15800,2600,1500),(-2000,3800,21500,2400,1400)]:
        p.append((ellipsoid(rx,rx*0.85,rz,(x,y,z)), GUM_FOL))
    return "e","H 24000mm (river red gum)",p

def e35():  # Japanese zelkova 20m — East Asian riverside tree, vase-shaped
    # Zelkova serrata (keyaki): a short trunk splitting into many upswept
    # limbs, so the crown is a vase, narrow below and broad and rounded on
    # top, unlike the round European domes.
    p=[_trunk(9000,600,380,ZEL_BARK)]
    p.append((ellipsoid(6200,6200,3000,(0,0,16500)), ZEL_FOL))
    p.append((ellipsoid(4200,4200,2600,(0,0,12500)), ZEL_FOL))
    p.append((ellipsoid(2400,2400,2200,(0,0,9800)), ZEL_FOL))
    for a in range(4):
        x=3800*math.cos(math.radians(a*90+30)); y=3800*math.sin(math.radians(a*90+30))
        p.append((ellipsoid(2600,2600,1900,(x,y,17200)), ZEL_FOL))
    return "e","H 20000mm (Japanese zelkova)",p

def e36():  # umbrella thorn 10m — southern African acacia, flat-topped
    # Vachellia tortilis: a short trunk that forks low into a few spreading
    # limbs under one thin, flat canopy far wider than the tree is tall.
    p=[_trunk(5600,380,220,ACA_BARK)]
    p.append((ellipsoid(7200,7200,1100,(0,0,8600)), ACA_FOL))
    p.append((ellipsoid(4200,4200,800,(3600,1500,8000)), ACA_FOL))
    p.append((ellipsoid(4000,4000,800,(-3500,-1800,8200)), ACA_FOL))
    return "e","H 10000mm (umbrella thorn)",p

def e33():  # douglas fir 36m — Pacific Northwest riverbank conifer
    # A clear lower trunk, then a narrow cone of drooping tiers: each tier a
    # cone whose skirt hangs below the next one's, so the outline is ragged
    # rather than one smooth spike (as e07's whorls, but taller and slimmer).
    p=[_trunk(30000,800,260,DGF_BARK)]
    z=7000
    for r in (4300,4000,3600,3200,2700,2200,1700,1200):
        p.append((cone(r,0,5600,(0,0,z)), DGF_NDL))
        z+=3500
    p.append((cone(600,0,3600,(0,0,z)), DGF_NDL))  # the leader
    return "e","H 36000mm (Douglas fir)",p

def e37():  # norway spruce 30m — Scandinavian / central European conifer
    # Branches from near the ground: thirteen drooping tiers, each skirt
    # hanging over the next, narrowing to a slim spire. Lower and denser
    # than the Douglas fir (e33), whose trunk is clear for 7 m.
    p=[_trunk(26000,550,180,SPR_BARK)]
    z=1800
    r=3300
    for k in range(13):
        p.append((cone(r,0,3800,(0,0,z)), SPR_NDL))
        z+=1900; r*=0.875
    p.append((cone(450,0,3200,(0,0,z)), SPR_NDL))  # the leader
    return "e","H 30000mm (Norway spruce)",p

def e38():  # bald cypress 25m — US South river and bayou tree
    # A buttressed, flaring foot and a straight trunk under a flat-topped,
    # irregular crown of feathery layers spread to one side and the other.
    # The trunk first: the build hangs the crown's limbs off the first part.
    p=[_trunk(20000,420,220,BCY_BARK)]
    p.append((cone(1700,420,2600,(0,0,0)), BCY_BARK))  # the flared buttress
    random.seed(38)
    for (x,y,z,rx,rz) in ((0,0,21500,5200,1500),(2600,-1400,18800,3600,1300),(-2900,1200,17600,3700,1300),(1000,2600,15600,3000,1100),(-1500,-2600,14600,2800,1000),(3400,1600,13200,2200,900)):
        ry=rx*random.uniform(0.75,0.95)
        p.append((ellipsoid(rx,ry,rz,(x,y,z)), BCY_FOL))
    return "e","H 25000mm (bald cypress)",p

def e22():  # Weeping willow (bare winter) 14m — pendulous bare branches
    p=[_willow_trunk(WIL_BARK)]  # #1036: match e02
    p.extend(_willow_crown(WIL_TWIG))
    return "e","H 14000mm (weeping willow, bare winter)",p

def e01_autumn():  # London plane 22m (autumn)
    p=[_trunk(11000,450,320,BARK_PLANE)]  # #1036: match e01 trunk height
    p.append((ellipsoid(6500,6500,5000,(0,0,15500)), PLANE_AUT))
    p.append((ellipsoid(4000,4000,3200,(2500,1500,12500)), PLANE_AUT))
    p.append((ellipsoid(4000,4000,3200,(-2500,-1200,13000)), PLANE_AUT))
    return "e","H 22000mm (London plane, autumn)",p

def e02_autumn():  # Weeping willow 14m (autumn)
    p=[_willow_trunk(WIL_BARK)]  # #1036: match e02
    p.extend(_willow_crown(WIL_AUT))
    return "e","H 14000mm (weeping willow, autumn)",p

def e03_autumn():  # Lombardy poplar 26m (autumn)
    p=[_trunk(4000,400,250,POP_BARK)]
    p.append((ellipsoid(2400,2400,11500,(0,0,14000)), POP_AUT))
    return "e","H 26000mm (Lombardy poplar, autumn)",p

def e04_autumn():  # English oak 20m (autumn)
    p=[_trunk(9000,800,600,OAK_BARK)]  # #1036: match e04
    p.append((ellipsoid(6500,6500,4500,(0,0,13000)), OAK_AUT))
    p.append((ellipsoid(4200,4200,3200,(3500,2000,10500)), OAK_AUT))
    p.append((ellipsoid(4200,4200,3200,(-3200,-2500,11000)), OAK_AUT))
    return "e","H 20000mm (English oak, autumn)",p

def e05_autumn():  # Red maple 18m (autumn)
    p=[_trunk(6500,500,360,MAP_BARK)]  # #1036: match e05
    p.append((ellipsoid(4200,4200,5500,(0,0,11500)), RMAP_AUT))
    return "e","H 18000mm (red maple, autumn)",p

def e06_autumn():  # White birch 16m clump of 3 (autumn)
    p=[]
    for cx,cy,r in [(0,0,220),(-700,400,180),(600,-300,170)]:
        p.append(_trunk(16000,r,120,BIR_BARK,cx,cy))
        p.append((ellipsoid(2200,2200,3000,(cx,cy,12500)), BIR_AUT))
    return "e","H 16000mm (white birch, autumn)",p

def e09_autumn():  # Alder scrub 6m (autumn)
    p=[]; random.seed(4)
    for i in range(5):
        a=math.radians(i*72); x=400*math.cos(a); y=400*math.sin(a)
        p.append(_trunk(4000,150,90,ALD_BARK,x,y))
    p.append((ellipsoid(2600,2600,2400,(0,0,4200)), ALD_AUT))
    p.append((ellipsoid(1800,1800,1600,(1200,600,3000)), ALD_AUT))
    return "e","H 6000mm (alder scrub, autumn)",p

def e16_autumn():  # European beech 22m (autumn)
    p=[_trunk(11000,520,340,BEECH_BARK)]  # #1036: match e16
    p.append((ellipsoid(6200,6200,5000,(0,0,15500)), BEECH_AUT))
    p.append((ellipsoid(4000,4000,3200,(2600,1500,13000)), BEECH_AUT))
    p.append((ellipsoid(4000,4000,3200,(-2500,-1300,13200)), BEECH_AUT))
    return "e","H 22000mm (European beech, autumn)",p

def e17_autumn():  # Horse chestnut 20m (autumn)
    p=[_trunk(9000,560,400,HC_BARK)]
    p.append((ellipsoid(6800,6800,4800,(0,0,13500)), HC_AUT))
    p.append((ellipsoid(4200,4200,3000,(3000,1800,11500)), HC_AUT))
    return "e","H 20000mm (horse chestnut, autumn)",p

def e18_autumn():  # Lime / linden 22m (autumn)
    p=[_trunk(10800,480,320,LIME_BARK)]  # #1036: match e18
    p.append((ellipsoid(5800,5800,5200,(0,0,15500)), LIME_AUT))
    p.append((ellipsoid(3400,3400,2600,(2600,1500,12500)), LIME_AUT))
    p.append((ellipsoid(3400,3400,2600,(-2500,-1500,12800)), LIME_AUT))
    return "e","H 22000mm (lime / linden, autumn)",p

def e19_autumn():  # Silver birch 18m clump of 2 (autumn)
    p=[]
    for cx,cy,r in [(0,0,260),(-800,500,200)]:
        p.append(_trunk(17000,r,140,SILB_BARK,cx,cy))
        p.append((ellipsoid(2600,2600,3400,(cx,cy,14000)), SILB_AUT))
    return "e","H 18000mm (silver birch, autumn)",p

def e20_autumn():  # Field maple 14m (autumn)
    p=[_trunk(7600,360,240,FMAP_BARK)]  # #1036: match e20
    p.append((ellipsoid(3800,3800,3400,(0,0,10500)), FMAP_AUT))
    return "e","H 14000mm (field maple, autumn)",p

def e24_autumn():  # American sycamore 24m (autumn)
    p=[_trunk(11800,620,420,SYCA_BARK)]  # #1036: match e24
    p.append((ellipsoid(7200,7200,5200,(0,0,16500)), SYCA_AUT))
    p.append((ellipsoid(4600,4600,3400,(3500,2000,13500)), SYCA_AUT))
    p.append((ellipsoid(4600,4600,3400,(-3400,-2200,14000)), SYCA_AUT))
    return "e","H 24000mm (American sycamore, autumn)",p

# --- woodland blocks -----------------------------------------------------
# A wood is too many trees to place one by one. A block is a 48 m square of
# them as ONE model: near the boat (LOD0) sixteen separate trees with
# trunks, and from 120 m (the authored LOD1, `LOD1_MODELS`) the same sixteen
# crowns as one canopy with a dark understorey and no trunks. The crowns
# stand in the same places in both, so a wood breaks into trees as the boat
# comes up to it without anything moving.
WOOD_BLOCK = 48000.0

def _wood_layout(seed, conifer):
    """Sixteen trees on a jittered 4 x 4 lattice: (x, y, height, crown radius, leaf colour, turn)."""
    rng = random.Random(seed)
    cell = WOOD_BLOCK / 4
    base = [SCP_NDL, EWP_NDL] if conifer else [OAK_FOL, PLANE_FOL, "#46733A"]
    trees = []
    for j in range(4):
        for i in range(4):
            x = -WOOD_BLOCK / 2 + (i + 0.5 + rng.uniform(-0.3, 0.3)) * cell
            y = -WOOD_BLOCK / 2 + (j + 0.5 + rng.uniform(-0.3, 0.3)) * cell
            h = rng.uniform(19000, 27000) if conifer else rng.uniform(15000, 22000)
            r = rng.uniform(3300, 4300) if conifer else rng.uniform(5200, 7200)
            colour = _hue(rng.choice(base), rng.uniform(-0.12, 0.14))
            trees.append((x, y, h, r, colour, rng.uniform(0, 45)))
    return trees

def _wood_block(seed, conifer):
    rng = random.Random(seed + 1)
    leaf, trunks = {}, []
    for x, y, h, r, colour, turn in _wood_layout(seed, conifer):
        if conifer:
            trunks.append(_frustum(260, 120, 0.5 * h, (x, y, 0), n=5))
            z = 0.2 * h
            for k, share in enumerate((1.0, 0.72, 0.42)):
                tier_h = 0.36 * h
                leaf.setdefault(colour if k != 1 else _hue(colour, -0.08), []).append(
                    _frustum(r * share, 0.06 * r, tier_h, (x, y, z), n=7))
                z += 0.25 * h
        else:
            trunks.append(_frustum(380, 240, 0.5 * h, (x, y, 0), n=5))
            crown_h = 0.62 * h
            leaf.setdefault(colour, []).append(_lump(r, crown_h, (x, y, h - crown_h), n=8, turn=turn))
            for k in range(3):
                a = rng.uniform(0, 2 * math.pi); cr = r * rng.uniform(0.5, 0.62)
                leaf.setdefault(_hue(colour, 0.12 if k == 0 else -0.1), []).append(
                    _lump(cr, 1.2 * cr, (x + 0.62 * r * math.cos(a), y + 0.62 * r * math.sin(a), h - crown_h * rng.uniform(0.55, 0.95)),
                          n=6, turn=rng.uniform(0, 60)))
    p = [(cq.Compound.makeCompound(trunks), WOOD_TRUNK_CONIFER if conifer else WOOD_TRUNK_BROAD)]
    for colour, shapes in leaf.items():
        p.append((cq.Compound.makeCompound(shapes), colour))
    return p

def _wood_block_far(seed, conifer):
    """The block from 120 m: one crown a tree and the shade beneath them."""
    leaf = {}
    for x, y, h, r, colour, turn in _wood_layout(seed, conifer):
        if conifer:
            leaf.setdefault(colour, []).append(_frustum(1.05 * r, 0.06 * r, 0.9 * h, (x, y, 0.1 * h), n=6))
        else:
            crown_h = 0.74 * h
            leaf.setdefault(colour, []).append(_lump(1.1 * r, crown_h, (x, y, h - crown_h), n=6, turn=turn))
    # The understorey: nothing is seen between the trunks of a wood from
    # afar. Low and well inside the outer crowns, which hang over it.
    inset = WOOD_BLOCK - 15000
    p = [(box(inset, inset, 5000, (0, 0, 2500)), WOOD_SHADE)]
    for colour, shapes in leaf.items():
        p.append((cq.Compound.makeCompound(shapes), colour))
    return p

def e30():  # broadleaved woodland block 48x48x22
    return "e", "48000 x 48000 x 22000mm (woodland block, broadleaved)", _wood_block(3001, False)

def e31():  # coniferous woodland block 48x48x27
    return "e", "48000 x 48000 x 27000mm (woodland block, coniferous)", _wood_block(3101, True)

def e30_far():
    return "e", "48000 x 48000 x 22000mm (woodland block, broadleaved, far)", _wood_block_far(3001, False)

def e31_far():
    return "e", "48000 x 48000 x 27000mm (woodland block, coniferous, far)", _wood_block_far(3101, True)
