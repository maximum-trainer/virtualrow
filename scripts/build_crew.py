"""
Tier H crew & craft builder (issue #229): single scull + female/male rowers.
The rower is the high-definition llm-cad body in `crew_body.py` (issue #672).

Authored in METRES (the boat loader consumes true scale), up +Y, with the
rower facing +Z; the export turns the scull half a turn about Y so the
shipped GLB has the bow at +Z and the rower facing the stern (#721 VP-03).
Pivot at the hull's geometric centre at the waterline (Y=0).

Exports crewed GLBs to public/assets/boat/ with the node tree the slot requires
(public/assets/boat/README.md): Hull, Seat, Left/RightRigger, Left/RightOar,
Rower -> Rower_Torso / Rower_LeftArm / Rower_RightArm / Rower_LeftLeg /
Rower_RightLeg.  Renders a validation PNG and asserts the hull bounds.

The crew also carries four hairstyle siblings (Hair_Short / Hair_Long /
Hair_Buzz / Hair_Bun) and three hat siblings (Hat_Cap / Hat_Visor / Hat_Beanie
under a `Hat` parent). The renderer shows one hairstyle and at most one hat;
colouring is runtime-only (`src/lib/renderer/plan/crewPalette.ts`), so a
palette change does not touch the GLB. Issue #474 Phase 2.

Pass `--dry-run` to print the authored node tree without exporting a GLB; this
is the oracle AC8 asserts the generator against.
"""
import cadquery as cq
import sys, os, math, tempfile, argparse
from pathlib import Path
import numpy as np


def _parse_args(argv):
    parser = argparse.ArgumentParser(description="Build crewed scull GLBs for virtualrow.")
    parser.add_argument("out_boat", nargs="?", default="./boat",
                        help="Output directory for the GLBs (default: ./boat).")
    parser.add_argument("renders", nargs="?", default=None,
                        help="Output directory for the validation PNGs (default: <out_boat>/renders).")
    parser.add_argument("--dry-run", action="store_true",
                        help="Print the authored node tree per GLB; do not export GLBs or renders.")
    # #973 FR2 / D8-a — the HQ near-rung authored from the same CadQuery
    # source as LOD0, at a tighter OCCT angular tolerance, written to
    # `scull{,-male,-female}.lod0_hq.glb` beside the LOD0. Mirrors the flag
    # on `scripts/build_scenery.py`.
    parser.add_argument("--lod", choices=("lod0", "hq"), default="lod0",
                        help="Which LOD rung to author (default: lod0).")
    # #1015 — `--detail` mirrors the vocabulary llm-cad #53 adopted and
    # steers the LOD0 angular deflection only. `medium` (the default) is
    # byte-identical to the previous output and keeps the 450 KB cap; the
    # HQ rung keeps its fixed 0.15 rad from #973 Phase 2b-ii/2.
    parser.add_argument(
        "--detail",
        choices=("low", "medium", "high", "ultra"),
        default="medium",
        help="LOD0 mesh detail preset (default: medium).",
    )
    return parser.parse_args(argv)


_ARGS = _parse_args(sys.argv[1:])
DRY_RUN = _ARGS.dry_run
OUT_BOAT = Path(_ARGS.out_boat)
RENDERS = Path(_ARGS.renders) if _ARGS.renders else (OUT_BOAT / "renders")
LOD = _ARGS.lod
DETAIL = _ARGS.detail

# #973 D3-a sets HQ at OCCT 0.025 / 0.05 for the scenery kit; the scull is
# louder about angular at the same linear deflection because its hull is one
# long curve. With 0.05 the male / female HQ GLBs land near 2 MB each after
# meshopt, past the 1,200 KB HQ cap in D4-b. Settling at 0.15 angular (still
# 2.7x finer than LOD0's 0.40 medium) brings them to ~800 KB with hull
# curvature visibly denser than LOD0 at the near cone (#973 Phase 2b-ii/2).
# `medium` reproduces the pre-#1015 LOD0 pair; `high` halves it.
_LOD0_ANGULAR = {"low": 0.80, "medium": 0.40, "high": 0.20, "ultra": 0.10}
TESSELLATION_TOLERANCE = 0.025
TESSELLATION_ANGULAR_TOLERANCE = 0.15 if LOD == "hq" else _LOD0_ANGULAR[DETAIL]
# `.lod0_hq.glb` suffixes the filename when LOD is hq.
GLB_SUFFIX = ".lod0_hq.glb" if LOD == "hq" else ".glb"
if not DRY_RUN:
    OUT_BOAT.mkdir(parents=True, exist_ok=True)
    RENDERS.mkdir(parents=True, exist_ok=True)


def hx(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16)/255, int(h[2:4], 16)/255, int(h[4:6], 16)/255)

def col(h):
    r, g, b = hx(h); return cq.Color(r, g, b)

def ellipsoid(rx, ry, rz, center=(0, 0, 0)):
    from OCP.gp import gp_GTrsf
    from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
    m = max(rx, ry, rz)
    s = cq.Workplane("XY").sphere(m)
    gt = gp_GTrsf(); gt.SetValue(1, 1, rx/m); gt.SetValue(2, 2, ry/m); gt.SetValue(3, 3, rz/m)
    return cq.Shape(BRepBuilderAPI_GTransform(s.val().wrapped, gt, True).Shape()).translate(center)

def box(w, d, h, c=(0, 0, 0)):
    return cq.Workplane("XY").box(w, d, h).val().translate(c)

def cyl(r, h, c=(0, 0, 0)):
    return cq.Solid.makeCylinder(r, h).translate(c)

def strut(p1, p2, r):
    v = np.array(p2, float) - np.array(p1, float); L = float(np.linalg.norm(v))
    if L < 1e-6: return cyl(r, r, p1)
    d = cq.Vector(float(v[0]/L), float(v[1]/L), float(v[2]/L))
    return cq.Solid.makeCylinder(r, L, cq.Vector(float(p1[0]), float(p1[1]), float(p1[2])), d)

# --- palette ---
DECK="#E8E4D8"; UNDER="#1E2A33"; COCK="#2A2A28"
SEAT="#3E4348"; RAIL="#C8CCD0"; GATE="#1A1A1A"
OAR_BLADE="#C8102E"
GRIP="#2E6B4A"; SHOE="#22262A"; BOWBALL="#F2F2F0"
# #1142 FR5 — stroke coach housing and its reflective LCD.
MONITOR="#1C1E21"; LCD="#C9D1C4"
HQ = LOD == "hq"

# Pivot offset from hull centre (right side; mirror X for left). The gate sits
# about 15 cm above the seat top (0.195 m), as on a real scull, so the hands
# can hold the handles at a natural height (#672). It was 0.15 m, below the
# seat, which left the hands floating ~19 cm above the oar.
OARLOCK = (0.30, 0.34, 0.50)
# The oar slopes down outboard so the blade sits at the waterline while the
# handle rises to the hands, about 10 degrees on a real scull.
OAR_DROOP_DEG = 10.0

# --- sculling geometry, from the real thing (issue #232) ---
# A single scull is rigged to a span of 158-162 cm between the pin centres;
# 160 cm is the common setting, so each gate sits 80 cm off the centreline.
# The model had them at 85 cm, a 170 cm span, which is wider than the rig is
# ever set.
GATE_OFFSET = 0.80
# A sculling oar measures 284-290 cm overall with the inboard set at 87-89 cm,
# leaving about 198 cm outboard of the pin. The model's inboard was right at
# 88 cm, but its outboard reached 257 cm — a 345 cm oar, 20% longer than any
# scull is rowed with, and the blades swept correspondingly wide.
OAR_INBOARD = 0.88
OAR_OUTBOARD = 1.98
# #1142 FR1 — hatchet (cleaver) sculling blades: an asymmetric spoon about
# 0.48 m along the oar and 0.23 m across, most of it below the shaft line so
# the loom sits at the surface when the blade is buried. The pre-#1142 model
# was a 46 x 18 cm rectangle, which read as a flat red paddle from the chase
# camera. Blade width is the vertical measure while the blade is squared.
BLADE_LENGTH = 0.48
BLADE_WIDTH = 0.23
BLADE_THICKNESS = 0.014
# Outline in (along the blade from the throat, up from the shaft line), metres:
# the top edge runs nearly straight from the throat to the tip, the bottom
# edge starts further out and bellies down, the tip is near-square. Measured
# by `boatAssetDimensions.test.ts` (#1142 AC "Blade dimensions").
HATCHET_OUTLINE = (
    (0.000, 0.018), (0.120, 0.042), (0.300, 0.056), (0.455, 0.060),
    (0.480, 0.040), (0.480, -0.130), (0.462, -0.162), (0.400, -0.170),
    (0.260, -0.160), (0.150, -0.120), (0.060, -0.060), (0.000, -0.016),
)
# #1142 FR1 — the loom is carbon; `oarShaft` picks still recolour it (#650).
OAR_SHAFT = "#2B2D30"


def hatchet_blade(sign):
    """#1142 FR1 — the hatchet spoon in the oar's frame: x along the oar
    (outboard is +X for the right oar), y up, thin in z. The tip sits at the
    oar's outboard end."""
    x0 = OAR_OUTBOARD - BLADE_LENGTH
    pts = [(sign * (x0 + u), v) for (u, v) in HATCHET_OUTLINE]
    if sign < 0:
        pts = list(reversed(pts))
    wp = cq.Workplane("XY").workplane(offset=-BLADE_THICKNESS / 2)
    return wp.polyline(pts).close().extrude(BLADE_THICKNESS).val()


def oar_assembly(name, sign):
    """One sculling oar in its own local frame; pivot (gate) at the origin.
    +X is outboard for the right oar; the whole node is placed at the gate and
    the scene rotates it about Y."""
    a = cq.Assembly(name=name)
    # loom: handle inboard (-X) to blade outboard (+X), through the gate at x=0
    shaft_end = OAR_OUTBOARD - BLADE_LENGTH * 0.85   # the loom runs into the blade throat
    shaft = strut((sign*-OAR_INBOARD, 0, 0), (sign*shaft_end, 0, 0), 0.018)
    a.add(shaft, name=f"{name}_Shaft", color=col(OAR_SHAFT))
    # Spoon, squared — the working position. The scene sweeps each oar about Y
    # and rolls it about its own axis to feather (#1129), so the blade is built
    # squared: length along the oar (X), width standing up (Y), thin fore-aft
    # (Z) (#232). #1142 FR1: an asymmetric hatchet outline, not a rectangle.
    a.add(hatchet_blade(sign), name=f"{name}_Blade", color=col(OAR_BLADE))
    if HQ:
        # A sleeve and button at the gate and a rubber grip on the handle.
        a.add(strut((sign*-0.12, 0, 0), (sign*0.14, 0, 0), 0.024), name=f"{name}_Sleeve", color=col(GATE))
        a.add(strut((sign*-0.035, 0, 0), (sign*-0.02, 0, 0), 0.04), name=f"{name}_Button", color=col(GATE))
        a.add(strut((sign*-OAR_INBOARD, 0, 0), (sign*-(OAR_INBOARD - 0.13), 0, 0), 0.022),
              name=f"{name}_Grip", color=col(GRIP))
    # collar/button at the gate
    a.add(cyl(0.028, 0.04, (sign*-0.02, 0, -0.02)), name=f"{name}_Collar", color=col(GATE))
    return a


# The rower itself — body, head, hairstyles and hats — is the high-definition
# llm-cad model in `crew_body.py` (issue #672). This file keeps the boat.
from crew_body import rower_assembly, MALE, FEMALE, HAIRSTYLES, HATS  # noqa: E402


def scull_hull():
    """The bare rig: Hull, Seat, riggers, oars. Returns a fresh Assembly."""
    a = cq.Assembly(name="scull")
    # hull — fine racing shell (smooth lofted ellipsoid), deck above the waterline
    hull = ellipsoid(0.14, 0.10, 4.05, (0, 0.02, 0))
    a.add(hull, name="Hull", color=col(DECK))
    a.add(ellipsoid(0.135, 0.06, 3.9, (0, -0.05, 0)), name="Hull_Underside", color=col(UNDER))
    # open cockpit recess amidships
    a.add(box(0.16, 0.02, 1.2, (0, 0.11, 0.0)), name="Cockpit", color=col(COCK))
    # #1142 FR2 — the foot-stretcher: an angled foot plate on two bars to the
    # gunwales. The plate stands where the rower's shoes are (crew_body.py).
    a.add(box(0.26, 0.20, 0.012, (0, 0.20, 0.99)).rotate((0, 0.20, 0.99), (1, 0.20, 0.99), -42),
          name="FootStretcher", color=col(GATE))
    for side, sx in (("L", -1), ("R", 1)):
        a.add(strut((sx * 0.125, 0.10, 0.90), (sx * 0.125, 0.27, 1.06), 0.008),
              name=f"Stretcher_Bar_{side}", color=col(RAIL))
    # #1142 FR5 — the stroke coach, a SpeedCoach-sized monitor on a stem from
    # the top of the foot plate, its screen turned up toward the rower's eye.
    # `Monitor_Screen` is its own node so the engine can give it a live
    # texture (uv computed at load, `strokeMonitor.ts`).
    mon_c = (0.0, 0.40, 0.95)
    monitor_tilt = 35
    a.add(strut((0, 0.28, 1.05), (mon_c[0], mon_c[1] - 0.03, mon_c[2] + 0.02), 0.008), name="Monitor_Stem", color=col(GATE))
    a.add(box(0.13, 0.08, 0.028, mon_c).rotate(mon_c, (mon_c[0] + 1, mon_c[1], mon_c[2]), monitor_tilt),
          name="Monitor_Body", color=col(MONITOR))
    screen_c = (mon_c[0], mon_c[1], mon_c[2] - 0.0145)
    a.add(box(0.10, 0.058, 0.002, screen_c).rotate(mon_c, (mon_c[0] + 1, mon_c[1], mon_c[2]), monitor_tilt),
          name="Monitor_Screen", color=col(LCD))
    # sliding seat
    seat = cq.Assembly(name="Seat")
    seat.add(box(0.28, 0.03, 0.30, (0, 0.18, 0.0)), name="Seat_Pan", color=col(SEAT))
    seat.add(box(0.30, 0.02, 0.02, (0, 0.15, 0.12)), name="Seat_RailF", color=col(RAIL))
    seat.add(box(0.30, 0.02, 0.02, (0, 0.15, -0.12)), name="Seat_RailB", color=col(RAIL))
    if HQ:
        for i, (sx, sz) in enumerate(((-0.11, 0.1), (0.11, 0.1), (-0.11, -0.1), (0.11, -0.1))):
            seat.add(strut((sx - 0.012, 0.15, sz), (sx + 0.012, 0.15, sz), 0.022), name=f"Seat_Wheel{i+1}", color=col(GATE))
    a.add(seat)
    # #1142 FR2 — the slide: two tracks the seat wheels run on.
    for side, sx in (("L", -0.11), ("R", 0.11)):
        a.add(box(0.02, 0.012, 0.78, (sx, 0.128, 0.12)), name=f"Track_{side}", color=col(RAIL))
    if HQ:
        # The fittings a sculler sees from the seat: shoes on the stretcher,
        # the breakwater and bow number, the bow ball and the fin.
        for side, sx in (("L", -0.11), ("R", 0.11)):
            a.add(box(0.09, 0.05, 0.25, (sx * 0.7, 0.17, 0.87)).rotate((sx * 0.7, 0.17, 0.87), (sx * 0.7 + 1, 0.17, 0.87), -42),
                  name=f"Shoe_{side}", color=col(SHOE))
        for side, sx in (("L", -1), ("R", 1)):
            a.add(strut((0, 0.125, -0.95), (sx * 0.125, 0.105, -0.66), 0.006), name=f"Breakwater_{side}", color=col(RAIL))
        a.add(box(0.11, 0.09, 0.004, (0, 0.165, -2.95)), name="BowNumber", color=col(BOWBALL))
        a.add(cq.Workplane("XY").sphere(0.022).val().translate((0, 0.02, -4.06)), name="BowBall", color=col(BOWBALL))
        a.add(box(0.004, 0.10, 0.16, (0, -0.135, 2.75)), name="Fin", color=col(GATE))
    # #1142 FR2 — a back-mounted wing rigger: one tube arching behind the
    # slide from gate to gate, on a foot at each gunwale, with a brace from
    # each gate forward to the hull. Replaces the two straight stays a side.
    # Each half is its side's rigger node, so the picker's `riggers` slot and
    # the node contract (`LeftRigger`/`RightRigger`) are unchanged.
    ox, oy, oz = OARLOCK
    wing_z = -0.55
    for side, s in (("Left", -1), ("Right", 1)):
        rig = cq.Assembly(name=f"{side}Rigger")
        wing = [(s * GATE_OFFSET, oy, oz), (s * 0.62, oy - 0.03, 0.14),
                (s * 0.36, oy - 0.07, wing_z + 0.06), (0.0, oy - 0.09, wing_z)]
        for k in range(len(wing) - 1):
            rig.add(strut(wing[k], wing[k + 1], 0.016), name=f"{side}Rig_Stay{k + 1}", color=col(RAIL))
        rig.add(strut((s * 0.36, oy - 0.07, wing_z + 0.06), (s * 0.13, 0.10, wing_z + 0.06), 0.012),
                name=f"{side}Rig_Stay4", color=col(RAIL))
        rig.add(strut((s * GATE_OFFSET, oy, oz), (s * 0.13, 0.10, oz + 0.20), 0.010),
                name=f"{side}Rig_Stay5", color=col(RAIL))
        rig.add(cyl(0.03, 0.10, (s*GATE_OFFSET, oy-0.05, oz)), name=f"{side}Gate", color=col(GATE))
        if HQ:
            rig.add(strut((s*GATE_OFFSET, oy-0.06, oz), (s*GATE_OFFSET, oy+0.11, oz), 0.007), name=f"{side}Gate_Pin", color=col(RAIL))
        a.add(rig)
    # oars, each placed at its gate
    for side, s in (("Left", -1), ("Right", 1)):
        oar = oar_assembly(f"{side}Oar", s)
        # Rotate about +Z so the outboard end drops: -X (left) and +X (right)
        # outboard need opposite signs.
        oar.loc = cq.Location(cq.Vector(s*GATE_OFFSET, oy, oz), cq.Vector(0, 0, 1), -s * OAR_DROOP_DEG)
        a.add(oar)
    return a


def render_glb(glb_path, name):
    import matplotlib; matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection
    import trimesh
    scene = trimesh.load(str(glb_path))
    meshes = scene.dump() if hasattr(scene, 'dump') else [scene]
    tess = []
    allv = []
    for m in meshes:
        v = np.array(m.vertices); f = np.array(m.faces)
        if len(v) == 0: continue
        c = (0.6, 0.6, 0.62)
        try:
            bc = m.visual.material.baseColorFactor
            c = (bc[0]/255, bc[1]/255, bc[2]/255) if max(bc[:3]) > 1 else (bc[0], bc[1], bc[2])
        except Exception:
            pass
        tess.append((v, f, c)); allv.append(v)
    allv = np.vstack(allv); mins = allv.min(0); maxs = allv.max(0)
    ctr = (mins+maxs)/2; span = (maxs-mins).max()/2*1.1
    views = [("Front", 8, -88), ("Right", 8, 2), ("Top", 89, -90), ("Iso", 24, -52)]
    light = np.array([0.4, 0.5, 0.75]); light /= np.linalg.norm(light)
    fig, axes = plt.subplots(1, 4, figsize=(22, 5.5), subplot_kw={'projection': '3d'})
    fig.suptitle(name, fontsize=15, fontweight='bold')
    for ax, (lbl, el, az) in zip(axes, views):
        for v, f, c in tess:
            polys = v[f]
            n = np.cross(polys[:, 1]-polys[:, 0], polys[:, 2]-polys[:, 0])
            nn = np.linalg.norm(n, axis=1, keepdims=True); nn[nn == 0] = 1; n /= nn
            inten = 0.5 + 0.5*np.abs(n @ light)
            fc = np.column_stack([np.clip(inten*c[0], 0, 1), np.clip(inten*c[1], 0, 1), np.clip(inten*c[2], 0, 1), np.ones(len(inten))])
            ax.add_collection3d(Poly3DCollection(polys, facecolors=fc, edgecolors='none'))
        ax.set_xlim(ctr[0]-span, ctr[0]+span); ax.set_ylim(ctr[1]-span, ctr[1]+span); ax.set_zlim(ctr[2]-span, ctr[2]+span)
        ax.set_box_aspect((1, 1, 1)); ax.view_init(elev=el, azim=az); ax.set_title(lbl, fontsize=10)
        ax.set_xlabel('X (beam)'); ax.set_ylabel('Y (up)'); ax.set_zlabel('Z (bow)')
    plt.tight_layout()
    p = RENDERS / f"{name}.png"; fig.savefig(str(p), dpi=135, facecolor='#f4f5f6', bbox_inches='tight'); plt.close(fig)
    print(f"  PNG:  {p}")


def _authored_node_names(assembly):
    """Walk the authored CadQuery assembly and return every node name in order.

    This is the oracle for AC8's --dry-run listing: it reports what the GLB
    SHOULD carry before the glTF export runs, so the test does not have to
    load a GLB to check structural expectations.
    """
    names = []
    for nm, _sub in assembly.traverse():
        names.append(nm)
    return names


def _print_node_tree(assembly, label):
    print(f"=== node tree: {label} ===")
    for name in _authored_node_names(assembly):
        print(f"  {name}")


def export_and_validate(assembly, filename, name):
    # #973 D8-a — HQ writes alongside LOD0, sharing the Phase 1 node tree
    # and the Phase 2 appearance surface.
    if filename.endswith(".glb"):
        filename = filename[: -len(".glb")] + GLB_SUFFIX
    glb = OUT_BOAT / filename
    # The GLTF exporter bakes a -90deg X-rotation (CadQuery Z-up -> glTF Y-up).
    # We author in the scene's own frame (up +Y, length +Z, beam +X), so wrap the
    # assembly in a +90deg X-rotation that cancels the exporter's, leaving our
    # authored coordinates intact in the GLB (hull horizontal, deck up).
    #
    # The boat is authored with the rower facing +Z (rig space, the frame
    # `crewStroke.ts` mirrors). A sculler faces the stern, and the scene's bow
    # is +Z, so the same node also turns the scull half a turn about the
    # authored up axis (#721 VP-03). The hull is symmetric fore and aft, so
    # only the crew, seat, stretcher, riggers and oars visibly change ends.
    root = cq.Assembly(name="scull_root")
    unflip = cq.Location(cq.Vector(0, 0, 0), cq.Vector(1, 0, 0), 90)
    face_stern = cq.Location(cq.Vector(0, 0, 0), cq.Vector(0, 1, 0), 180)
    root.add(assembly, loc=unflip * face_stern)
    # Tolerance tuned to the OCCT 7.8+ meshing defaults so a regenerated GLB
    # lands near the 376 KB the Phase 1 commit set on OCCT 7.7 (NFR2 cap is
    # 460 KB). 0.006 / 0.15 (the OCCT 7.7 setting) inflates the hull mesh
    # ~6x on 7.8+; 0.025 / 0.40 brings it back to ~370 KB with every
    # Hair_<Style> and Hat_<Style> variant included. #474 Phase 2.
    # #973 D3-a — HQ (--lod hq) tightens angular to 0.05 for hull/oarlock
    # silhouette in the near cone, inside the 1,200 KB HQ cap.
    root.export(
        str(glb),
        tolerance=TESSELLATION_TOLERANCE,
        angularTolerance=TESSELLATION_ANGULAR_TOLERANCE,
    )
    # node names present in the GLB
    import trimesh
    scene = trimesh.load(str(glb))
    nodes = set(scene.graph.nodes)
    required = {"Hull", "Seat", "LeftRigger", "RightRigger", "LeftOar", "RightOar",
                "Rower", "Rower_Torso", "Rower_LeftArm", "Rower_RightArm",
                "Rower_LeftLeg", "Rower_RightLeg"}
    crewed = "Rower" in " ".join(nodes) or any(g.startswith("Rower") for g in nodes)
    # Appearance-era crew nodes (#474 Phase 2 FR5 / FR6): every hairstyle and
    # every hat must be present as a sibling, otherwise the renderer has no
    # geometry to toggle to.
    appearance_nodes = (
        {f"Hair_{style}" for style in HAIRSTYLES}
        | {f"Hat_{hat}" for hat in HATS}
        | {"Hairstyles", "Hat"}
    )
    check = required if crewed else {n for n in required if not n.startswith("Rower")}
    if crewed:
        check = check | appearance_nodes
    missing = sorted(n for n in check if not any(n == g or g.startswith(n) for g in nodes))
    # hull bounds — measure the tessellated mesh (analytical sphere bbox over-reports)
    hull_shape = None
    for nm, sub in assembly.traverse():
        if nm == "Hull":
            hull_shape = sub.obj
    with tempfile.NamedTemporaryFile(suffix='.stl', delete=False) as f:
        tmp = f.name
    cq.exporters.export(hull_shape, tmp, cq.exporters.ExportTypes.STL, tolerance=0.002, angularTolerance=0.1)
    import trimesh as _tm
    hm = _tm.load(tmp, force='mesh'); os.unlink(tmp)
    ext = hm.bounds[1] - hm.bounds[0]
    Wx, Hy, Lz = float(ext[0]), float(ext[1]), float(ext[2])
    ok_len = 8.0 <= Lz <= 8.4; ok_beam = 0.25 <= Wx <= 0.35; ok_h = 0.15 <= Hy <= 0.25
    # orientation check on the EXPORTED GLB: hull must lie horizontal (length
    # along scene Z, up along Y), not stand on end.
    scene2 = _tm.load(str(glb))
    gb = scene2.bounds  # world-space
    gext = gb[1] - gb[0]
    orient_ok = gext[2] > 3.0 and gext[1] < 2.0   # Z (length) large, Y (up) small
    print(f"  GLB:  {glb}")
    print(f"  hull L={Lz:.2f} beam={Wx:.3f} height={Hy:.3f}  bounds ok: L={ok_len} beam={ok_beam} h={ok_h}")
    print(f"  GLB extent X={gext[0]:.2f} Y(up)={gext[1]:.2f} Z(len)={gext[2]:.2f}  orient ok: {orient_ok}")
    print(f"  required nodes present: {not missing}" + (f"  MISSING={missing}" if missing else ""))
    render_glb(glb, name)
    return not missing and ok_len and ok_beam and ok_h


if __name__ == "__main__":
    if DRY_RUN:
        # AC8: print the authored node tree for every GLB this script WOULD
        # export, without touching the filesystem. The tree is the oracle the
        # structural tests check the real GLBs against.
        bare = scull_hull()
        _print_node_tree(bare, "scull")
        male = scull_hull(); male.add(rower_assembly(MALE))
        _print_node_tree(male, "scull-male")
        female = scull_hull(); female.add(rower_assembly(FEMALE))
        _print_node_tree(female, "scull-female")
        print("dry-run: no GLBs written")
    else:
        print("=== bare scull ===")
        export_and_validate(scull_hull(), "scull.glb", "scull")

        print("=== male crew ===")
        a = scull_hull(); a.add(rower_assembly(MALE))
        export_and_validate(a, "scull-male.glb", "scull-male")

        print("=== female crew ===")
        a = scull_hull(); a.add(rower_assembly(FEMALE))
        export_and_validate(a, "scull-female.glb", "scull-female")
        print("done")
