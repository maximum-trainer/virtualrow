"""
Colour-aware batch builder for virtualrow scenery assets (issue #216).
Each model is a list of (cadquery object, hex colour) parts.
Exports coloured GLB + STEP, renders a coloured multi-view PNG.
All dims in mm; Z=0 at waterline contact; +Y faces water; centred on X/Y.
"""
import cadquery as cq
import sys, os, math, traceback, tempfile, random
from pathlib import Path
import numpy as np

# #973 FR1 / D3-a — the HQ near-rung is authored from the same CadQuery
# source as LOD0, at a tighter OCCT deflection pair, and written to
# `<name>.lod0_hq.glb` beside the LOD0 so `generate-scenery-manifest.mjs`
# attaches it to the parent entry (see FR2 + FR3 in #973). Any other `--lod`
# value (default `lod0`) keeps the historic tolerance and filename.
#
# #1015 — the LOD0 pair is set by `--detail {low,medium,high,ultra}`,
# mirroring the vocabulary llm-cad #53 adopted; `medium` reproduces the
# earlier output byte-for-byte and stays the default, because a `high`
# LOD0 put Willowbrook at 3.1 M triangles on the `high` tier (budget
# 750 K). The smooth silhouettes live in the HQ near-rung instead, which
# keeps its fixed (0.025, 0.05) pair and is drawn on extra-high inside
# 40 m only.
#
# Parsed off argv before OUTPUT_DIR / ONLY so the caller can pass either
# flag anywhere:
#   scripts/build_scenery.py <out> [<id>...] [--lod {lod0,hq}] [--detail {low,medium,high,ultra}]
_argv = list(sys.argv[1:])
if "--lod" in _argv:
    _i = _argv.index("--lod")
    LOD = _argv[_i + 1] if _i + 1 < len(_argv) else "lod0"
    del _argv[_i : _i + 2]
else:
    LOD = "lod0"
if LOD not in ("lod0", "hq", "lod1"):
    print(f"error: --lod must be lod0, hq or lod1, got {LOD!r}", file=sys.stderr)
    sys.exit(2)

# `medium` (the default) is byte-identical to the LOD0 pair used since
# #973; `ultra` on LOD0 lands at the HQ pair. Values are OCCT linear / angular deflection, mm and radians.
_DETAIL_LOD0 = {
    "low":    (0.2,   0.4),
    "medium": (0.1,   0.2),
    "high":   (0.05,  0.1),
    "ultra":  (0.025, 0.05),
}
if "--detail" in _argv:
    _i = _argv.index("--detail")
    DETAIL = _argv[_i + 1] if _i + 1 < len(_argv) else "medium"
    del _argv[_i : _i + 2]
else:
    DETAIL = "medium"
if DETAIL not in _DETAIL_LOD0:
    print(
        f"error: --detail must be one of {sorted(_DETAIL_LOD0)}, got {DETAIL!r}",
        file=sys.stderr,
    )
    sys.exit(2)

# #1040 FR1 — opt-in per-vertex ambient-occlusion bake. Writes the custom
# glTF attribute `_AO` (SCALAR, UNSIGNED_BYTE, normalized) alongside the
# existing POSITION / NORMAL / TEXCOORD_0 accessors; the engine applies
# it as `shade *= mix(1.0, ao, aoStrength)` (loader in glbLoader.ts,
# mix in sceneryMesh.wgsl). Kept off by default so the pre-#1040 build
# is byte-identical: CI runs `--bake-ao` once a kit refresh lands.
#
# Samples per vertex balance noise vs time; 16 is the floor that keeps
# trunk / eave / arch creases from reading as speckle. The ray origin
# offsets the vertex slightly along its normal to dodge self-hits.
if "--bake-ao" in _argv:
    BAKE_AO = True
    _argv.remove("--bake-ao")
else:
    BAKE_AO = False
AO_SAMPLES = int(os.environ.get("SCENERY_AO_SAMPLES", "16"))
# #1040 FR1 — kit-schema version written into each GLB's `asset.extras`
# so the loader can tell baked rungs from pre-#1040 ones at a glance.
# Bump when the baked attribute set changes.
KIT_SCHEMA_VERSION = 2 if BAKE_AO else 1

# #973 D3-a — the tier-E / tier-D-ready OCCT 7.8+ pair for HQ stays fixed.
# For LOD0 the pair comes from the --detail preset; `medium` reproduces
# the pre-#1015 output.
if LOD == "hq":
    TESSELLATION_TOLERANCE = 0.025
    TESSELLATION_ANGULAR_TOLERANCE = 0.05
else:
    TESSELLATION_TOLERANCE, TESSELLATION_ANGULAR_TOLERANCE = _DETAIL_LOD0[DETAIL]

# `.lod0_hq` suffixes the GLB filename when LOD is hq; LOD0 writes `<name>.glb`.
# `--lod lod1` builds only the models with an authored far form (LOD1_MODELS).
GLB_SUFFIX = {"hq": ".lod0_hq.glb", "lod1": ".lod1.glb"}.get(LOD, ".glb")

OUTPUT_DIR = Path(_argv[0]) if len(_argv) > 0 else Path("./output")
ONLY = set(_argv[1:]) if len(_argv) > 1 else None

# STEP files are CAD provenance, not web assets: vite copies public/ into dist
# verbatim, so a .step written beside the .glb is shipped to every browser that
# cannot read it. Keep the sources outside the served tree (issue #232).
CAD_OUTPUT_DIR = Path(os.environ.get("SCENERY_CAD_DIR", "./assets-src/scenery"))

# The multi-view renders are provenance too, and they were the larger half of
# the problem: 133 PNGs, 39 MB, written beside the GLBs and shipped to every
# browser that loads one 90 kB model (issue #332). Nothing in the app or the
# docs ever referenced them.
RENDERS_DIR = Path(os.environ.get("SCENERY_RENDERS_DIR", "./assets-src/scenery/renders"))

for d in (OUTPUT_DIR, RENDERS_DIR, CAD_OUTPUT_DIR):
    d.mkdir(parents=True, exist_ok=True)


def hx(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def to_shape(obj):
    """Accept a Workplane or Shape, return a Shape."""
    return obj.val() if isinstance(obj, cq.Workplane) else obj


# --- geometry helpers (Tier D/E) -----------------------------------------
def ellipsoid(rx, ry, rz, center=(0, 0, 0)):
    from OCP.gp import gp_GTrsf
    from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
    m = max(rx, ry, rz)
    s = cq.Workplane("XY").sphere(m)
    gt = gp_GTrsf()
    gt.SetValue(1, 1, rx / m); gt.SetValue(2, 2, ry / m); gt.SetValue(3, 3, rz / m)
    sh = cq.Shape(BRepBuilderAPI_GTransform(s.val().wrapped, gt, True).Shape())
    return sh.translate(center)

def cone(rbase, rtop, h, center=(0, 0, 0)):
    return cq.Solid.makeCone(rbase, rtop, h).translate(center)

def cyl(r, h, center=(0, 0, 0)):
    return cq.Solid.makeCylinder(r, h).translate(center)

def box(w, d, h, center=(0, 0, 0)):
    return cq.Workplane("XY").box(w, d, h).val().translate(center)

def gable(w, d, wall_h, ridge_h, cx=0, cy=0, cz=0):
    prof = (cq.Workplane("XZ").moveTo(-w/2, wall_h).lineTo(0, ridge_h)
            .lineTo(w/2, wall_h).close().extrude(d))
    return prof.val().translate((cx, cy + d/2, cz))

def pyramid(w, d, base_z, apex_h, cx=0, cy=0):
    return (cq.Workplane("XY").rect(w, d).workplane(offset=apex_h).rect(4, 4)
            .loft().val().translate((cx, cy, base_z)))


def build_assembly(parts):
    a = cq.Assembly()
    for i, (obj, color_hex) in enumerate(parts):
        r, g, b = hx(color_hex)
        a.add(to_shape(obj), name=f"part{i}", color=cq.Color(r, g, b))
    return a


# Per-part tessellation override, keyed by id(part object): (linear, angular).
# The HQ tree detail registers its foliage here, so a crown is a few thousand
# triangles of leaf clumps instead of one 15 000-triangle smooth ellipsoid.
_PART_TOL = {}


def tessellate_part(obj):
    """Export a single part to STL and load vertices/faces via trimesh."""
    import trimesh
    lin, ang = _PART_TOL.get(id(obj), (TESSELLATION_TOLERANCE, TESSELLATION_ANGULAR_TOLERANCE))
    with tempfile.NamedTemporaryFile(suffix='.stl', delete=False) as f:
        tmp = f.name
    try:
        cq.exporters.export(to_shape(obj), tmp, cq.exporters.ExportTypes.STL,
                            tolerance=lin, angularTolerance=ang)
        m = trimesh.load(tmp, force='mesh')
        return np.array(m.vertices), np.array(m.faces)
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


def render_png(parts, name, dims_label=""):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    tess = []
    all_v = []
    for obj, color_hex in parts:
        v, f = tessellate_part(obj)
        if len(v) == 0 or len(f) == 0:
            continue
        tess.append((v, f, hx(color_hex)))
        all_v.append(v)
    if not all_v:
        print(f"  WARNING: nothing to render for {name}")
        return None
    allv = np.vstack(all_v)
    mins, maxs = allv.min(axis=0), allv.max(axis=0)
    center = (mins + maxs) / 2
    span = (maxs - mins).max() / 2 * 1.15
    if span == 0:
        span = 1.0

    views = [("Front", 8, -88), ("Right", 8, 2), ("Top", 89, -90), ("Iso", 26, -52)]
    light = np.array([0.4, 0.5, 0.75]); light = light / np.linalg.norm(light)

    fig, axes = plt.subplots(1, 4, figsize=(22, 5.5), subplot_kw={'projection': '3d'})
    fig.suptitle(f"{name}    {dims_label}", fontsize=15, fontweight='bold')

    for ax, (label, elev, azim) in zip(axes, views):
        for v, f, col in tess:
            polys = v[f]
            n = np.cross(polys[:, 1] - polys[:, 0], polys[:, 2] - polys[:, 0])
            nn = np.linalg.norm(n, axis=1, keepdims=True); nn[nn == 0] = 1
            n = n / nn
            inten = 0.45 + 0.55 * np.abs(n @ light)
            fc = np.column_stack([np.clip(inten * col[0], 0, 1),
                                  np.clip(inten * col[1], 0, 1),
                                  np.clip(inten * col[2], 0, 1),
                                  np.ones(len(inten))])
            pc = Poly3DCollection(polys, facecolors=fc, edgecolors='none')
            pc.set_sort_zpos(0)
            ax.add_collection3d(pc)
        ax.set_xlim(center[0] - span, center[0] + span)
        ax.set_ylim(center[1] - span, center[1] + span)
        ax.set_zlim(center[2] - span, center[2] + span)
        ax.set_box_aspect((1, 1, 1))
        ax.view_init(elev=elev, azim=azim)
        ax.set_title(label, fontsize=10)
        ax.set_xlabel('X'); ax.set_ylabel('Y'); ax.set_zlabel('Z (up)')
        ax.grid(True, alpha=0.3)

    plt.tight_layout()
    p = RENDERS_DIR / f"{name}.png"
    fig.savefig(str(p), dpi=140, bbox_inches='tight', facecolor='#f4f5f6')
    plt.close(fig)
    print(f"  PNG:  {p}")
    return p


def export_all(parts, name, tier):
    tier_dir = OUTPUT_DIR / f"tier-{tier}"
    tier_dir.mkdir(parents=True, exist_ok=True)
    cad_dir = CAD_OUTPUT_DIR / f"tier-{tier}"
    cad_dir.mkdir(parents=True, exist_ok=True)
    a = build_assembly(parts)
    glb = tier_dir / f"{name}{GLB_SUFFIX}"
    step = cad_dir / f"{name}.step"
    # #973 D3-a — tessellation deflection is set by the --lod flag.
    a.export(
        str(glb),
        tolerance=TESSELLATION_TOLERANCE,
        angularTolerance=TESSELLATION_ANGULAR_TOLERANCE,
    )
    a.export(str(step))
    print(f"  GLB:  {glb}")
    print(f"  STEP: {step}")
    _maybe_bake_ao(glb)


# #1040 FR1 — called right after each GLB is written. A no-op unless
# `--bake-ao` was passed on the command line; the baker is a separate
# module (`scripts/bake_ao.py`) so a GLB can also be re-baked without
# re-running the CAD build.
def _maybe_bake_ao(glb_path):
    if not BAKE_AO:
        return
    try:
        from bake_ao import bake  # type: ignore
    except ImportError:
        # The baker lives beside this script; add scripts/ to sys.path
        # when build_scenery.py was launched from the repo root.
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from bake_ao import bake  # type: ignore
    bake(str(glb_path), samples=AO_SAMPLES)
    print(f"  AO:   {glb_path} (kit-schema v{KIT_SCHEMA_VERSION}, {AO_SAMPLES} samples)")


# ----- #916 FR1: tier-e trees get UVs on their trunks + a bark texture -----
# CadQuery's Assembly.export() writes flat-colour primitives without UVs, so
# a separate GLB writer here re-tessellates each part, computes cylindrical
# UVs for the bark parts, and emits a glTF 2.0 container that references the
# bark KTX2 set via KHR_texture_basisu.  Mirrors the family contract in
# src/lib/scenery/barkMaterials.ts.

import json as _json  # noqa: E402
import struct as _struct  # noqa: E402

# Mapping of the per-species trunk hex (as used by the tier-E recipes above)
# to its bark family (see src/lib/scenery/barkMaterials.ts). Trunks of trees
# whose colour isn't listed here fall through to the flat-colour path.
BARK_HEX_TO_FAMILY = {
    "#9A8E70": "deciduous",  # BARK_PLANE (e01)
    "#6E5F4A": "deciduous",  # WIL_BARK (e02) / POLL_TR (e12)
    "#8A8578": "deciduous",  # POP_BARK (e03)
    "#5A4A3A": "deciduous",  # OAK_BARK (e04)
    "#6E6258": "deciduous",  # MAP_BARK (e05)
    "#EDEAE0": "birch",      # BIR_BARK (e06)
    "#4A423A": "coniferous", # EWP_BARK (e07)
    "#B06A3E": "coniferous", # SCP_BARK (e08)
    "#4E453C": "deciduous",  # ALD_BARK (e09)
    "#4E3F30": "coniferous", # CYP_BARK (e10, #1185 FR3)
    "#9A8464": "palm",       # PALM_TR (e15)
    # #891 Wave 1 — six more deciduous and three evergreen species (D1-b).
    "#5A4428": "deciduous",  # BEECH_BARK (e16)
    "#523820": "deciduous",  # HC_BARK (e17)
    "#564028": "deciduous",  # LIME_BARK (e18)
    "#EFE8DC": "birch",      # SILB_BARK (e19)
    "#5A3C24": "deciduous",  # FMAP_BARK (e20)
    "#E2D6C0": "deciduous",  # SYCA_BARK (e24)
    "#3E2C1A": "deciduous",  # LOAK_BARK (e27)
    "#5A3E22": "coniferous", # STPINE_BARK (e28)
    "#7A6A56": "deciduous",  # OLIVE_BARK (e29)
}

# Kit-tree ids that carry a bark family; mirrors KIT_TREE_BARK in
# src/lib/scenery/barkMaterials.ts. None → the tree has no trunk at all
# (reeds / mown grass tile / leaf-litter scatter), so no texture is written.
KIT_TREE_BARK = {
    "e01-london-plane": "deciduous",
    "e02-weeping-willow": "deciduous",
    "e03-lombardy-poplar": "deciduous",
    "e04-english-oak": "deciduous",
    "e05-red-maple": "deciduous",
    "e06-white-birch": "birch",
    "e07-eastern-white-pine": "coniferous",
    "e08-scots-pine": "coniferous",
    "e09-alder-scrub": "deciduous",
    "e10-italian-cypress": "coniferous",
    "e11-reed-bed-clump": None,
    "e12-pollarded-willow": "deciduous",
    "e13-mown-bank-grass": None,
    "e14-autumn-leaf-litter": None,
    "e15-palm": "palm",
    "e16-european-beech": "deciduous",
    "e17-horse-chestnut": "deciduous",
    "e18-lime-linden": "deciduous",
    "e19-silver-birch": "birch",
    "e20-field-maple": "deciduous",
    "e24-american-sycamore": "deciduous",
    "e27-live-oak": "deciduous",
    "e28-mediterranean-stone-pine": "coniferous",
    "e29-olive": "deciduous",
    # The woodland blocks: flat-coloured trunks (see MERGED_FLAT).
    "e30-woodland-block-broadleaved": None,
    "e31-woodland-block-coniferous": None,
    # #891 §1 — autumn-palette variants share the summer twin's bark.
    "e01-london-plane-autumn":      "deciduous",
    "e02-weeping-willow-autumn":    "deciduous",
    "e03-lombardy-poplar-autumn":   "deciduous",
    "e04-english-oak-autumn":       "deciduous",
    "e05-red-maple-autumn":         "deciduous",
    "e06-white-birch-autumn":       "birch",
    "e09-alder-scrub-autumn":       "deciduous",
    "e16-european-beech-autumn":    "deciduous",
    "e17-horse-chestnut-autumn":    "deciduous",
    "e18-lime-linden-autumn":       "deciduous",
    "e19-silver-birch-autumn":      "birch",
    "e20-field-maple-autumn":       "deciduous",
    "e24-american-sycamore-autumn": "deciduous",
    # #891 §1 — e22 is winter-only (bare willow): bark family is willow/deciduous.
    "e22-weeping-willow-bare-winter": "deciduous",
}
# Models written one primitive a colour with no bark texture. The engine
# keeps a textured model at LOD0 whatever the range (#846 FR5), and a
# woodland block lives by its LOD1.
MERGED_FLAT = {"e30-woodland-block-broadleaved", "e31-woodland-block-coniferous"}


def _cylindrical_uvs(verts):
    """Cylindrical projection around the part's own z-axis (CadQuery up-axis).

    Returns float32 (N, 2). u wraps once around the trunk from atan2(y, x);
    v repeats once every 2 m of height, which gives the bark a dense look
    on tall trunks without needing many vertices.  The verts come straight
    from STL tessellation in CadQuery's frame (mm, +Z up) — this function
    runs BEFORE the Y/Z axis swap, so x/y are the ground plane and z is
    the trunk axis as the part was authored.
    """
    cx = (verts[:, 0].min() + verts[:, 0].max()) * 0.5
    cy = (verts[:, 1].min() + verts[:, 1].max()) * 0.5
    zmin = verts[:, 2].min()
    dx = verts[:, 0] - cx
    dy = verts[:, 1] - cy
    u = np.arctan2(dy, dx) / (2.0 * np.pi) + 0.5
    v = (verts[:, 2] - zmin) / 2000.0  # 2 m per tile
    return np.stack([u, v], axis=1).astype(np.float32)


def _split_uv_seam(positions, normals, uvs, indices):
    """Give the triangles that straddle the cylinder's seam their own
    vertices on the far side of it (u + 1), so the bark wraps on round the
    trunk there instead of running backwards across one facet. Invisible on
    a trunk of two hundred facets, a smeared stripe on one of twenty.
    """
    faces = indices.reshape(-1, 3).copy()
    u = uvs[:, 0]
    add_p, add_n, add_uv = [], [], []
    moved = {}
    base = positions.shape[0]
    for f in range(faces.shape[0]):
        tri = faces[f]
        if u[tri].max() - u[tri].min() <= 0.5:
            continue
        for c in range(3):
            v = int(tri[c])
            if u[v] >= 0.5:
                continue
            if v not in moved:
                moved[v] = base + len(add_p)
                add_p.append(positions[v]); add_n.append(normals[v])
                add_uv.append((uvs[v, 0] + 1.0, uvs[v, 1]))
            faces[f, c] = moved[v]
    if not add_p:
        return positions, normals, uvs, indices
    return (np.concatenate([positions, np.asarray(add_p, dtype=np.float32)]),
            np.concatenate([normals, np.asarray(add_n, dtype=np.float32)]),
            np.concatenate([uvs, np.asarray(add_uv, dtype=np.float32)]),
            faces.reshape(-1).astype(np.uint32))


def _to_gltf_axes(verts):
    """CadQuery is +Z up; glTF is +Y up.  Map (x, y, z) → (x, z, -y) so the
    tree stands upright in the engine.  This is a 90° rotation about +X and
    preserves triangle winding, so indices do not need to change.
    """
    out = np.empty_like(verts)
    out[:, 0] = verts[:, 0]
    out[:, 1] = verts[:, 2]
    out[:, 2] = -verts[:, 1]
    return out


def _glb_pack_accessor(blob, arr, kind, comp_type, target):
    """Append `arr` (numpy array) to `blob` padded to 4 bytes; return
    (bufferView dict, accessor dict).

    kind: VEC3 / VEC2 / SCALAR. comp_type: 5126 (float32) / 5125 (uint32).
    target: 34962 (array buffer) / 34963 (element array buffer).
    """
    # 4-byte align the buffer view's start.
    while len(blob) % 4 != 0:
        blob.append(0)
    offset = len(blob)
    raw = arr.tobytes()
    blob.extend(raw)
    bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target}
    if kind in ("VEC3", "VEC2"):
        accessor = {
            "bufferView": -1,  # patched in caller
            "componentType": comp_type,
            "count": arr.shape[0],
            "type": kind,
        }
    else:
        accessor = {
            "bufferView": -1,
            "componentType": comp_type,
            "count": arr.size,
            "type": kind,
        }
    # Positions need min/max.
    if kind == "VEC3":
        accessor["min"] = [float(arr[:, 0].min()), float(arr[:, 1].min()), float(arr[:, 2].min())]
        accessor["max"] = [float(arr[:, 0].max()), float(arr[:, 1].max()), float(arr[:, 2].max())]
    return bv, accessor


def is_kit_leaf(name, tier, color_hex):
    """#1185 FR2 — is this part of a tier-e tree its foliage? Everything but
    the wood: a bark colour, a woodland block's flat trunks and shade, and
    the twigs of a bare winter tree. Mirrored for already-built GLBs by
    `scripts/tag-leaf-materials.mjs` (its WOOD list is checked against this)."""
    if tier != "e" or name not in KIT_TREE_BARK or "bare-winter" in name:
        return False
    hexc = color_hex.upper()
    return BARK_HEX_TO_FAMILY.get(hexc) is None and hexc not in KIT_WOOD_HEX


def export_textured_tree(parts, name, tier, bark_family):
    """Write a glTF 2.0 GLB for a tier-E tree with:
      - one textured primitive per bark part (or merged across parts) carrying
        cylindrical TEXCOORD_0 and a baseColorTexture → bark KTX2 via
        KHR_texture_basisu,
      - one flat primitive per non-bark part (positions + normals only).
    Also writes the matching STEP file via CadQuery for CAD provenance.
    """
    tier_dir = OUTPUT_DIR / f"tier-{tier}"
    tier_dir.mkdir(parents=True, exist_ok=True)
    cad_dir = CAD_OUTPUT_DIR / f"tier-{tier}"
    cad_dir.mkdir(parents=True, exist_ok=True)
    # STEP provenance via CadQuery (same as export_all).
    a = build_assembly(parts)
    step = cad_dir / f"{name}.step"
    a.export(str(step))

    import trimesh
    blob = bytearray()
    buffer_views = []
    accessors = []
    materials = []
    primitives = []

    # One material per unique part colour, including the (sole) textured one.
    # Textured material has baseColorTexture → image 0.
    material_cache: dict[tuple[tuple[float, float, float], bool], int] = {}

    def material_for(color_hex, textured):
        r, g, b = hx(color_hex)
        key = ((r, g, b), textured)
        if key in material_cache:
            return material_cache[key]
        # #1185 FR2 — say what the material is, so the engine need not guess
        # from its colour: `extras.leaf`, and a `leaf:` / `bark:` / `trunk:` name.
        leaf = (not textured) and is_kit_leaf(name, tier, color_hex)
        prefix = "bark" if textured else ("leaf" if leaf else "trunk")
        mat = {
            "pbrMetallicRoughness": {
                "baseColorFactor": [r, g, b, 1.0],
                "metallicFactor": 0.0,
                "roughnessFactor": 1.0,
            },
            "name": f"{prefix}:{color_hex}",
            "extras": {"leaf": leaf},
        }
        if textured:
            # Texture index 0 holds the bark image for this tree.
            mat["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 0}
        idx = len(materials)
        materials.append(mat)
        material_cache[key] = idx
        return idx

    def add_primitive(positions, normals, indices, uvs, color_hex, textured):
        pos_bv, pos_acc = _glb_pack_accessor(blob, positions, "VEC3", 5126, 34962)
        nrm_bv, nrm_acc = _glb_pack_accessor(blob, normals, "VEC3", 5126, 34962)
        idx_bv, idx_acc = _glb_pack_accessor(blob, indices, "SCALAR", 5125, 34963)
        pos_acc["bufferView"] = len(buffer_views); buffer_views.append(pos_bv)
        nrm_acc["bufferView"] = len(buffer_views); buffer_views.append(nrm_bv)
        idx_acc["bufferView"] = len(buffer_views); buffer_views.append(idx_bv)
        attrs = {"POSITION": len(accessors)}
        accessors.append(pos_acc)
        attrs["NORMAL"] = len(accessors)
        accessors.append(nrm_acc)
        indices_acc_idx = len(accessors)
        accessors.append(idx_acc)
        if uvs is not None:
            uv_bv, uv_acc = _glb_pack_accessor(blob, uvs, "VEC2", 5126, 34962)
            uv_acc["bufferView"] = len(buffer_views); buffer_views.append(uv_bv)
            attrs["TEXCOORD_0"] = len(accessors)
            accessors.append(uv_acc)
        primitives.append({
            "attributes": attrs,
            "indices": indices_acc_idx,
            "material": material_for(color_hex, textured),
            "mode": 4,
        })

    # Merge all bark parts of this tree into one textured primitive, so the
    # engine's mergeSceneryPrimitives path finds a single textured source.
    bark_parts = []
    flat_parts = []
    for obj, color_hex in parts:
        verts, faces = tessellate_part(obj)
        if len(verts) == 0 or len(faces) == 0:
            continue
        # Smooth per-vertex normals from the face normals (no scipy needed).
        m = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
        normals = np.asarray(m.vertex_normals, dtype=np.float32)
        positions = verts.astype(np.float32)
        indices = faces.astype(np.uint32).reshape(-1)
        is_bark = bark_family is not None and BARK_HEX_TO_FAMILY.get(color_hex.upper()) == bark_family
        if is_bark:
            bark_parts.append((positions, normals, indices, color_hex))
        else:
            flat_parts.append((positions, normals, indices, color_hex))

    if bark_parts:
        # Concatenate into one primitive; compute cylindrical UVs per-part
        # (each trunk has its own axis center) before concat.  UVs run in
        # the CadQuery frame (z = trunk axis), so compute them before the
        # final axis swap.
        all_pos = []; all_nrm = []; all_idx = []; all_uv = []
        base = 0
        trunk_color = bark_parts[0][3]
        for positions, normals, indices, _color in bark_parts:
            uvs = _cylindrical_uvs(positions)
            positions, normals, uvs, indices = _split_uv_seam(positions, normals, uvs, indices)
            all_pos.append(positions)
            all_nrm.append(normals)
            all_uv.append(uvs)
            all_idx.append(indices + base)
            base += positions.shape[0]
        merged_pos = np.concatenate(all_pos, axis=0)
        merged_nrm = np.concatenate(all_nrm, axis=0)
        add_primitive(
            _to_gltf_axes(merged_pos).astype(np.float32),
            _to_gltf_axes(merged_nrm).astype(np.float32),
            np.concatenate(all_idx, axis=0),
            np.concatenate(all_uv, axis=0),
            trunk_color,
            textured=True,
        )

    for positions, normals, indices, color_hex in flat_parts:
        add_primitive(
            _to_gltf_axes(positions).astype(np.float32),
            _to_gltf_axes(normals).astype(np.float32),
            indices,
            None,
            color_hex,
            textured=False,
        )

    # Build the glTF JSON. One scene, one node, one mesh with all primitives.
    gltf = {
        "asset": {"version": "2.0", "generator": "virtualrow build_scenery.py (#916 FR1)"},
        "extensionsUsed": ["KHR_texture_basisu"],
        "extensionsRequired": ["KHR_texture_basisu"],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": primitives}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": 0}],
        "materials": materials,
        "images": [{"uri": f"../../flora/bark/{bark_family}.ktx2", "mimeType": "image/ktx2"}],
        "textures": [{"extensions": {"KHR_texture_basisu": {"source": 0}}}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
    }
    gltf["textures"][0]["sampler"] = 0
    if not bark_parts:
        for key in ("extensionsUsed", "extensionsRequired", "images", "textures", "samplers"):
            del gltf[key]

    # Pad the bin blob to 4 bytes.
    while len(blob) % 4 != 0:
        blob.append(0)
    gltf["buffers"][0]["byteLength"] = len(blob)

    j = _json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad_j = (4 - (len(j) % 4)) % 4
    j = j + b" " * pad_j
    total_len = 12 + 8 + len(j) + 8 + len(blob)

    glb = tier_dir / f"{name}{GLB_SUFFIX}"
    with open(glb, "wb") as f:
        f.write(_struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(_struct.pack("<II", len(j), 0x4E4F534A))  # 'JSON'
        f.write(j)
        f.write(_struct.pack("<II", len(blob), 0x004E4942))  # 'BIN\0'
        f.write(bytes(blob))
    print(f"  GLB:  {glb}  (textured, bark={bark_family}, prims={len(primitives)})")
    print(f"  STEP: {step}")
    _maybe_bake_ao(glb)


def _tree_canopy_flush(name, tier, parts):
    """#1036 — for a tier-E tree built from trunk-bark parts + a foliage crown,
    the lowest crown primitive must sit at or below the highest trunk point:
    no sky visible between where the trunk ends and where the dome starts.
    Secondary bumps on top of the main crown are fine — they overlap the
    main crown, not the trunk directly. Returns a list of descriptions on
    violation.
    """
    if tier != "e":
        return []
    trunks = []
    crowns = []
    for shape, colour in parts:
        try:
            bb = to_shape(shape).BoundingBox()
        except Exception:
            continue
        hexc = colour.upper().lstrip("#")
        is_trunk = BARK_HEX_TO_FAMILY.get("#" + hexc) is not None
        (trunks if is_trunk else crowns).append((bb, hexc))
    if not trunks or not crowns:
        return []
    trunk_top = max(bb.zmax for bb, _ in trunks)
    # Lowest crown primitive must overlap the trunk top; ≤5 mm absorbs OCCT
    # bbox jitter but nothing visible to the eye.
    lowest = min(crowns, key=lambda c: c[0].zmin)
    lowest_bb, lowest_hex = lowest
    if lowest_bb.zmin > trunk_top + 5:
        return [
            f"lowest crown #{lowest_hex} bottom z={lowest_bb.zmin:.0f} > "
            f"trunk top z={trunk_top:.0f} (gap {lowest_bb.zmin - trunk_top:.0f} mm)"
        ]
    return []


def build(name, tier, dims_label, parts):
    print(f"\n{'='*64}\n{name}\n{'='*64}")
    try:
        if HQ:
            parts = _hq_auto(name, tier, parts)
        elif LOD == "lod0":
            parts = _lod0_auto(name, tier, parts)
        # bbox from union of all shapes
        comp = cq.Compound.makeCompound([to_shape(o) for o, _ in parts])
        bb = comp.BoundingBox()
        print(f"  BBox: {bb.xlen:.0f} x {bb.ylen:.0f} x {bb.zlen:.0f} mm")
        gaps = _tree_canopy_flush(name, tier, parts)
        if gaps:
            raise AssertionError(
                f"#1036 tree canopy floats above trunk in {name}: " + "; ".join(gaps)
            )
        render_png(parts, name, dims_label)
        # Tier-E trees with a bark family get UVs + a KTX2 reference (#916 FR1).
        bark_family = KIT_TREE_BARK.get(name) if tier == "e" else None
        has_bark_part = bark_family is not None and any(
            BARK_HEX_TO_FAMILY.get(c.upper()) == bark_family for _, c in parts
        )
        if has_bark_part or name in MERGED_FLAT:
            export_textured_tree(parts, name, tier, bark_family)
        else:
            export_all(parts, name, tier)
        return True
    except Exception as e:
        print(f"  FAILED: {e}")
        traceback.print_exc()
        return False


# ============================================================
# Colour palette (hex from issue #216, adjusted per real-world notes)
# ============================================================
BUOY_RED   = "#E8452B"; WHITE = "#F2F2F0"; BUOY_YEL = "#F5B32D"; BLACK = "#1A1A1A"
DECK_TIMB  = "#9C8465"; FLOAT_DK = "#3A3F44"; CLEAT = "#8A9096"
TIMBER     = "#8B7355"; PILE = "#4A3B2A"; RAIL_PALE = "#B8AFA0"
DECK_PALE  = "#A89070"; POST_PALE = "#D8D4CC"
FRAME_CREAM= "#E6E2D8"; ROOF_SLATE = "#3E4A52"; GLAZE = "#2A3A44"
POST_GREY  = "#5A5A55"; DIGITS = "#1A1A1A"
HULL_WHITE = "#F2F2F0"; HULL_TRIM = "#1E3A5F"; ENGINE = "#2A2A2A"
GAZ_POST   = "#E8E4DA"; GAZ_ROOF = "#5C4A3A"; GAZ_PLINTH = "#8A8577"
CONCRETE   = "#B5B0A6"; ALGAE = "#4A5E3E"
RAIL_DARK  = "#3E4348"; FLAG_RED = "#C8102E"
CLAP_NE    = "#C9BFA8"; ROOF_NE = "#4A3F35"; BAY_DK = "#241E18"; BALC = "#F0EDE4"
BRICK_UK   = "#8B4A3A"; TIMBER_UK = "#3E2E22"; RENDER_UK = "#E8E0D0"; SLATE_UK = "#4A4E54"
BLOCK_MOD  = "#B8B4AC"; GLAZE_MOD = "#3A4E5A"; FASCIA_MOD = "#D8D4CC"
FRAME_STL  = "#5A6068"
BR_CONC    = "#B0ACA4"; BR_RAIL = "#6E7378"
STONE_ARCH = "#A79E8E"; VOUSS = "#8E8577"; PARAPET = "#B8B0A0"
GIRDER     = "#3A4048"; ABUT_STONE = "#8E8577"
SOIL       = "#6B5540"; ROOT = "#4A3B2A"; GRASSLIP = "#5E8A46"
SHINGLE    = "#A89E8E"; WETBAND = "#6E6558"
SILT       = "#5A5140"; REED = "#A89A6E"
STONE_WALL = "#9A9184"; COPING = "#B5AE9E"; ALGAE2 = "#3E5A3E"
GRASS      = "#5E8A46"; GRASS_DRY = "#A89A5E"
ROCK       = "#7E7A72"; MOSS = "#4A6B3A"
REED_HEAD  = "#C8BC9A"
BRAMBLE    = "#41663A"; BR_STEM = "#6E5A42"
BENCH_SLAT = "#8B7355"; BENCH_END = "#3E4348"


# ============================================================
# HQ near-rung detail (`--lod hq`)
# ============================================================
# The HQ rung is drawn inside 40 m on extra-high, where a box with a flat
# colour reads as a box. These helpers add the parts a rower that close can
# see (planks, balusters, glazing bars, braces, fittings). They never run
# for LOD0, so every other rung stays byte-identical, and they keep to the
# LOD0 footprint and roofline so the swap at 40 m adds detail without
# moving the silhouette.
HQ = LOD == "hq"
STEEL = "#5A6068"; GALV = "#C8CCC8"; RUBBER = "#1A1A1A"; ASPHALT = "#3E4044"
DOOR_DK = "#3A3027"; BRASS = "#C9A227"; CONC_DK = "#9A968E"


class _Extra:
    """Collects detail shapes per colour; one compound (one draw) per colour."""

    def __init__(self):
        self.by = {}

    def add(self, colour, *shapes):
        self.by.setdefault(colour, []).extend(to_shape(s) for s in shapes)

    def parts(self):
        return [(cq.Compound.makeCompound(v), c) for c, v in self.by.items()]


def _bx(w, d, h, x=0, y=0, z=0):
    return cq.Workplane("XY").box(w, d, h).val().translate((x, y, z))

def _sides(r):
    """Facet count for a round detail part: fittings are prisms, not OCCT
    cylinders, because the HQ deflection pair would spend ~125 segments on
    a 15 mm rod."""
    return 8 if r < 30 else 12 if r < 150 else 24 if r < 400 else 32

def _orient(shape, origin, direction):
    d = cq.Vector(*direction).normalized(); zax = cq.Vector(0, 0, 1)
    axis = zax.cross(d)
    if axis.Length > 1e-9:
        ang = math.degrees(math.acos(max(-1.0, min(1.0, zax.dot(d)))))
        shape = shape.rotate((0, 0, 0), axis.toTuple(), ang)
    elif d.z < 0:
        shape = shape.rotate((0, 0, 0), (1, 0, 0), 180)
    return shape.translate(tuple(origin))

def _frustum(r1, r2, h, origin=(0, 0, 0), direction=(0, 0, 1), n=None):
    n = n or _sides(max(r1, r2))
    if abs(r1 - r2) < 1e-6:
        s = cq.Workplane("XY").polygon(n, 2 * r1).extrude(h).val()
    else:
        s = (cq.Workplane("XY").polygon(n, 2 * r1).workplane(offset=h)
             .polygon(n, 2 * max(r2, 0.5)).loft(ruled=True).val())
    return _orient(s, origin, direction)

def _cz(r, h, x=0, y=0, z=0):
    return _frustum(r, r, h, (x, y, z), (0, 0, 1))

def _cx(r, length, x=0, y=0, z=0):
    return _frustum(r, r, length, (x, y, z), (1, 0, 0))

def _cyy(r, length, x=0, y=0, z=0):
    return _frustum(r, r, length, (x, y, z), (0, 1, 0))

def _rod(p1, p2, r):
    v = cq.Vector(*p2) - cq.Vector(*p1)
    return _frustum(r, r, v.Length, p1, v.toTuple())

def _tor(R, r, x=0, y=0, z=0, axis=(0, 0, 1)):
    n = max(10, _sides(R))
    ring = []
    for i in range(n):
        a0 = 2 * math.pi * i / n; a1 = 2 * math.pi * (i + 1) / n
        ring.append(_frustum(r, r, 2 * R * math.sin(math.pi / n) * 1.04,
                             (R * math.cos(a0), R * math.sin(a0), 0),
                             (math.cos(a1) - math.cos(a0), math.sin(a1) - math.sin(a0), 0), n=6))
    return _orient(cq.Compound.makeCompound(ring), (x, y, z), axis)

def _ball(r, x=0, y=0, z=0):
    n = max(8, _sides(r)); c = 0.7071 * r
    return cq.Compound.makeCompound([
        _frustum(0.12 * r, c, r - c, (x, y, z - r)), _frustum(c, r, c, (x, y, z - c)),
        _frustum(r, c, c, (x, y, z)), _frustum(c, 0.12 * r, r - c, (x, y, z + c)),
    ] if n else [])

def _hip(w, d, top, h, x=0, y=0, z=0):
    return (cq.Workplane("XY").rect(w, d).workplane(offset=h).rect(top, top)
            .loft().val().translate((x, y, z)))

def _verge(half, eave_z, ridge_z, depth, y_front, over=300, face=250):
    """Bargeboard following a gable whose ridge runs along Y; spans y_front..y_front+depth."""
    return (cq.Workplane("XZ")
            .polyline([(-half - over, eave_z - 100), (0, ridge_z - 50), (half + over, eave_z - 100),
                       (half + over, eave_z - 100 + face), (0, ridge_z - 50 + face),
                       (-half - over, eave_z - 100 + face)]).close()
            .extrude(depth).val().translate((0, y_front + depth, 0)))

def _window(x_, colour_glass, colour_frame, w, h, x, y, z, normal="y", bars=True, sign=None):
    """Glazed opening with head, sill, jambs and glazing bars, proud of a wall.

    (x, y, z) is the centre of the glass on the wall face; `normal` is the
    axis the wall faces along ("y" or "x"), sign taken from the coordinate.
    """
    s = sign if sign is not None else (1 if (y if normal == "y" else x) >= 0 else -1)
    def b(wd, dp, ht, along, out, up):
        if normal == "y":
            return _bx(wd, dp, ht, x + along, y + s * out, z + up)
        return _bx(dp, wd, ht, x + s * out, y + along, z + up)
    x_.add(colour_glass, b(w, 40, h, 0, 20, 0))
    x_.add(colour_frame,
           b(w + 240, 90, 110, 0, 45, h / 2 + 55), b(w + 320, 150, 90, 0, 75, -h / 2 - 45),
           b(110, 90, h, -w / 2 - 55, 45, 0), b(110, 90, h, w / 2 + 55, 45, 0))
    if bars:
        x_.add(colour_frame, b(45, 70, h, 0, 35, 0), b(w, 70, 45, 0, 35, 0))

_SEG7 = {"0": "abcdef", "1": "bc", "2": "abged", "5": "afgcd"}

def _digit(ch, w, h, t, depth, cx, y, cz):
    half = h / 2
    seg = {
        "a": (w, t, 0, half - t / 2), "g": (w, t, 0, 0), "d": (w, t, 0, -half + t / 2),
        "f": (t, half, -w / 2 + t / 2, half / 2), "b": (t, half, w / 2 - t / 2, half / 2),
        "e": (t, half, -w / 2 + t / 2, -half / 2), "c": (t, half, w / 2 - t / 2, -half / 2),
    }
    return [_bx(sw, depth, sh, cx + sx, y, cz + sz) for sw, sh, sx, sz in (seg[k] for k in _SEG7[ch])]


def _hq_a01():
    x = _Extra()
    x.add(WHITE, _cz(151.5, 16, 0, 0, -8))                       # moulding seam
    x.add(POST_GREY, _cz(14, 45, 0, 0, 122), _tor(26, 7, 0, 0, 186, (1, 0, 0)))  # lifting eye
    x.add(RUBBER, _cz(20, 50, 0, 0, -176))                       # mooring swivel
    return x.parts()

def _hq_a02():
    x = _Extra()
    x.add(WHITE, _cz(303, 90, 0, 0, 60))                         # reflective band
    x.add(RUBBER, _tor(300, 22, 0, 0, -200), _frustum(250, 300, 60, (0, 0, -510)),
          _cz(18, 110, 0, 0, -620))
    x.add(BUOY_YEL, _frustum(296, 70, 60, (0, 0, 470)))
    x.add(POST_GREY, _tor(30, 8, 0, 0, 568, (1, 0, 0)))
    return x.parts()

def _hq_a03():
    x = _Extra()
    x.add(FLOAT_DK, _bx(5940, 2340, 60, 0, 0, 30))               # deck carrier under the planks
    for i in range(40):
        x.add(DECK_TIMB, _bx(141, 2340, 76, -2925 + i * 150, 0, 42))
    x.add(RUBBER, _cx(60, 5600, -2800, 1215, 20), _cx(60, 5600, -2800, -1215, 20))
    for xo in (-2000, 0, 2000):
        for yo in (-1000, 1000):
            x.add(CLEAT, _cx(14, 240, xo - 120, yo, 152), _ball(18, xo - 120, yo, 152), _ball(18, xo + 120, yo, 152))
    for xo in (-2900, 2900):
        for yo in (-1100, 1100):
            x.add(PILE, _cz(60, 360, xo, yo, 80))
            x.add(GALV, _cz(72, 22, xo, yo, 440))
    for xo in (-600, 600):
        x.add(STEEL, _bx(300, 140, 60, xo, -1260, 60), _cx(16, 260, xo - 130, -1330, 70))
    return x.parts()

def _hq_a04():
    x = _Extra()
    for yo in (-1300, 0, 1300):
        x.add(PILE, _bx(12000, 150, 140, 0, yo, 1070))            # bearers
    for i in range(60):
        x.add(TIMBER, _bx(190, 3000, 62, -5900 + i * 200, 0, 1171))
    for xo in (-5000, -1600, 1600, 5000):
        x.add(PILE, _rod((xo, -1300, 80), (xo, 1300, 940), 45), _rod((xo, 1300, 80), (xo, -1300, 940), 45))
        for yo in (-1300, 1300):
            x.add(ALGAE, _bx(262, 262, 320, xo, yo, 60))
    x.add(RAIL_PALE, _bx(11000, 60, 60, 0, -1450, 1650))
    for xo in range(-5500, 5501, 1500):
        x.add(RAIL_PALE, _bx(112, 112, 30, xo, -1450, 2215))
    for xo in range(-5250, 5251, 250):
        if xo % 1500 != 500:                                      # posts stand at -5500 + 1500k
            x.add(RAIL_PALE, _bx(36, 36, 420, xo, -1450, 1860))
    for dx in (-200, 200):
        x.add(GALV, _cz(25, 1650, 4000 + dx, 1530, -250))
    for z in range(-100, 1250, 270):
        x.add(GALV, _cx(18, 400, 3800, 1530, z))
    for xo in (-4200, -2600, 2400):
        x.add(RUBBER, _tor(250, 85, xo, 1560, 820, (0, 1, 0)))
    for xo in (-5600, 5600):
        x.add(ENGINE, _cz(90, 300, xo, 1150, 1200), _cz(125, 40, xo, 1150, 1500))
    for xo in (-1150, 1150):                                      # step stringers
        x.add(PILE, _rod((xo, 1450, 1050), (xo, 2350, -80), 55))
    return x.parts()

def _hq_a05():
    x = _Extra()
    for yo in (-400, 400):
        for xo in (-1600, 1600):
            x.add(FLOAT_DK, _cz(200, 300, xo, yo, -400))          # rounded float ends
    for yo in (-680, 680):
        x.add(TIMBER, _bx(3500, 40, 40, 0, yo, 70))               # toe rails
    for xo in (-1730, 1730):
        x.add(TIMBER, _bx(40, 1320, 40, xo, 0, 70))
    for i in range(1, 12):
        x.add(FLOAT_DK, _bx(8, 1320, 4, -1750 + i * 292, 0, 52))  # board seams
    x.add(RUBBER, _bx(1100, 900, 12, -800, 0, 116))               # holder's mat
    x.add(POST_PALE, _cz(80, 15, 1500, 0, 50))
    x.add(BUOY_RED, _ball(55, 1500, 0, 830))
    x.add(WHITE, _bx(20, 480, 380, 1500, 0, 560))
    x.add(DIGITS, _bx(26, 480, 60, 1500, 0, 700))
    for xo in (-1450, 1450):
        for yo in (-560, 560):
            x.add(CLEAT, _bx(40, 40, 30, xo, yo, 65), _cx(12, 180, xo - 90, yo, 86))
    return x.parts()

def _hq_a06():
    x = _Extra()
    for px in (-1300, 1300):
        for py in (-1300, 1300):
            x.add(CONCRETE, _bx(420, 420, 120, px, py, 60))
    for py in (-1300, 1300):                                      # cross-bracing, water and bank faces
        x.add(STEEL, _rod((-1300, py, 300), (1300, py, 2900), 32), _rod((1300, py, 300), (-1300, py, 2900), 32))
    x.add(STEEL, _rod((-1300, -1300, 300), (-1300, 1300, 2900), 32), _rod((-1300, 1300, 300), (-1300, -1300, 2900), 32))
    for xm in (-625, 0, 625):                                     # finish-line window
        x.add(FRAME_CREAM, _bx(60, 110, 1600, xm, 1400, 4900))
    x.add(FRAME_CREAM, _bx(2500, 110, 60, 0, 1400, 5350), _bx(2760, 200, 60, 0, 1520, 4075))
    for sx in (-1, 1):
        _window(x, GLAZE, FRAME_CREAM, 1400, 1100, sx * 1450, 0, 4950, normal="x")
    x.add(ROOF_SLATE, _bx(900, 30, 2000, -600, -1462, 4400))       # door, bank side
    x.add(BRASS, _ball(35, -280, -1490, 4350))
    x.add(ROOF_SLATE, _hip(3300, 3300, 260, 460, 0, 0, 6058))
    x.add(GALV, _cz(14, 900, 1200, -1200, 6100),
          _frustum(45, 130, 240, (-1150, 1560, 5760), (0, 1, 0)),
          _frustum(45, 130, 240, (1150, 1560, 5760), (0, 1, 0)))
    for sy in (-330, 330):                                        # ladder stiles and hoop rail
        x.add(FRAME_CREAM, _bx(60, 60, 3500, 1500, sy, 1750))
        x.add(STEEL, _cz(22, 1000, 1800, sy, 3270))
    x.add(STEEL, _cyy(22, 660, 1800, -330, 4270))
    for px, py, w, d in ((0, 1560, 3100, 40), (-1560, 0, 40, 3100)):  # platform kick-rail
        x.add(STEEL, _bx(w, d, 40, px, py, 3300))
    return x.parts()

def _hq_a07():
    x = _Extra()
    x.add(POST_GREY, _bx(100, 80, 30, 0, 0, 2415), _bx(260, 260, 20, 0, 0, 10),
          _rod((0, -110, 10), (0, 0, 320), 14), _rod((0, 110, 10), (0, 0, 320), 14))
    for face_y, flip in ((34, 1), (-24, -1)):                     # numerals read from both banks
        for i, ch in enumerate("500"):
            x.add(DIGITS, *_digit(ch, 150, 300, 40, 8, flip * (-210 + i * 210), face_y, 2050))
        x.add(DIGITS, _bx(900, 8, 24, 0, face_y, 2288), _bx(900, 8, 24, 0, face_y, 1812),
              _bx(24, 8, 500, -438, face_y, 2050), _bx(24, 8, 500, 438, face_y, 2050))
    return x.parts()

def _hq_a08():
    x = _Extra()
    x.add(HULL_WHITE, _bx(300, 800, 560, 1450, 0, 730))           # helm console
    x.add(GLAZE, _bx(30, 1100, 380, 1610, 0, 1200))
    x.add(STEEL, _bx(50, 1160, 40, 1610, 0, 1410), _bx(50, 40, 400, 1610, -570, 1200), _bx(50, 40, 400, 1610, 570, 1200))
    x.add(RUBBER, _tor(160, 18, 1270, -200, 1010, (1, 0, 0.3)), _rod((1300, -200, 1010), (1420, -200, 1050), 16))
    for yo in (-350, 350):
        x.add(TIMBER, _bx(80, 300, 340, -880, yo, 950))           # seat backs
    x.add(ENGINE, _bx(380, 420, 420, -2790, 0, 960), _bx(140, 120, 900, -2770, 0, 330), _bx(60, 20, 260, -2770, 0, -230))
    x.add(GALV, _cx(110, 30, -2890, 0, -60))
    for yo in (-500, 500):                                        # pulpit rail
        x.add(GALV, _cz(15, 320, 2150, yo, 890), _rod((2150, yo, 1210), (2520, 0, 1210), 15),
              _rod((2150, yo, 1210), (1750, yo * 1.5, 900), 15))
    for xo in (-2000, 2000):
        for yo in (-780, 780):
            x.add(CLEAT, _bx(40, 40, 30, xo, yo, 905), _cx(11, 170, xo - 85, yo, 928))
    x.add(FLAG_RED, _bx(420, 6, 300, -2290, 0, 1590))
    x.add(WHITE, _ball(30, -2500, 0, 1760))
    for xo in (-1200, 600):
        for yo in (-940, 940):
            x.add(WHITE, _cz(70, 380, xo, yo, 330), _ball(70, xo, yo, 330), _ball(70, xo, yo, 710))
            x.add(RUBBER, _cz(8, 190, xo, yo, 710))
    return x.parts()

def _hq_a09():
    x = _Extra()
    R = 1900
    pts = [(R * math.cos(math.radians(i * 60)), R * math.sin(math.radians(i * 60))) for i in range(6)]
    for i, (px, py) in enumerate(pts):
        x.add(GAZ_POST, _cz(130, 120, px, py, 300), _cz(125, 90, px, py, 2810))
        qx, qy = pts[(i + 1) % 6]
        x.add(GAZ_POST, _rod((px, py, 2850), (qx, qy, 2850), 55))  # ring beam
        ex, ey = 2300 * math.cos(math.radians(i * 60)), 2300 * math.sin(math.radians(i * 60))
        x.add(ROOF_NE, _rod((ex, ey, 2910), (0, 0, 4290), 38))     # hip ribs
        if i == 1:
            continue                                              # the side facing the water is the way in
        x.add(GAZ_POST, _rod((px, py, 990), (qx, qy, 990), 40), _rod((px, py, 400), (qx, qy, 400), 32))
        for k in range(1, 9):
            t = k / 9
            x.add(GAZ_POST, _cz(20, 590, px + (qx - px) * t, py + (qy - py) * t, 400))
    x.add(ROOF_NE, _cz(40, 320, 0, 0, 4260))
    x.add(BRASS, _ball(85, 0, 0, 4640))
    x.add(GAZ_PLINTH, _bx(1600, 350, 200, 0, 2080, 100), _bx(1600, 350, 100, 0, 2430, 50))
    x.add(TIMBER, _cz(520, 60, 0, 0, 740), _cz(70, 440, 0, 0, 300))  # centre table
    return x.parts()

def _hq_a10():
    x = _Extra()
    for y0 in range(-3600, 1700, 280):                            # grip ribs
        x.add("#A29E96", _slip_strip(y0, y0 + 70, 0, 16, 3600))
    for xo in (-700, 700):                                        # launching-trolley rails
        x.add(STEEL, _slip_strip(-3900, 3900, 25, 45, 70, xo))
    x.add(WETBAND, _slip_strip(900, 1800, 0, 12, 3700))           # tide mark above the weed
    for xo in (-1700, 1700):
        x.add(ENGINE, _cz(110, 480, xo, -3650, _slip_z(-3650) - 40), _cz(150, 50, xo, -3650, _slip_z(-3650) + 440))
    x.add(STEEL, _cz(60, 820, 0, -3800, _slip_z(-3800) - 30), _cx(110, 260, -130, -3800, _slip_z(-3800) + 700),
          _rod((150, -3800, _slip_z(-3800) + 700), (330, -3800, _slip_z(-3800) + 820), 14))
    for y0 in (-2500, 0, 2500):                                   # mooring rings on the kerbs
        for xo in (-1925, 1925):
            x.add(GALV, _tor(70, 12, xo, y0, _slip_z(y0) + 190, (1, 0, 0)))
    return x.parts()

def _hq_a11():
    x = _Extra()
    for xo in (-1200, 1200):
        x.add(RAIL_DARK, _cz(70, 12, xo, 0, 0), _ball(40, xo, 0, 1100))
    x.add(RAIL_DARK, _cz(22, 1100, 0, 0, 0), _cz(60, 12, 0, 0, 0), _cx(14, 2400, -1200, 0, 150))
    for xo in range(-1000, 1001, 200):
        if xo != 0:
            x.add(RAIL_DARK, _cz(8, 450, xo, 0, 150))
    return x.parts()

def _hq_a12():
    x = _Extra()
    x.add(CONCRETE, _bx(600, 600, 150, 0, 0, 75))
    x.add(GALV, _cz(110, 200, 0, 0, 150), _bx(30, 120, 30, 75, 0, 1250))
    x.add(BRASS, _ball(70, 0, 0, 8070))
    x.add(RUBBER, _cz(4, 6600, 78, 0, 1300))                      # halyard
    x.add(WHITE, _bx(1100, 8, 650, 630, 56, 6900))
    x.add(HULL_TRIM, _bx(1100, 12, 210, 630, 56, 6900))
    return x.parts()

def _hq_b01(W, D):
    x = _Extra()
    f = D / 2
    for i in range(6):
        bx_ = -12000 + i * 4800
        _window(x, GLAZE, BALC, 1200, 1600, bx_, f, 7000)
        x.add(BALC, _bx(160, 80, 4100, bx_ - 1580, f + 30, 2050), _bx(160, 80, 4100, bx_ + 1580, f + 30, 2050),
              _bx(3320, 80, 200, bx_, f + 30, 4100))
        for z in (1000, 2000, 3000):                               # boat-bay door rails
            x.add(DOOR_DK, _bx(2900, 40, 90, bx_, f - 1340, z))
        x.add(DOOR_DK, _bx(60, 40, 3900, bx_, f - 1340, 1950))
    for sx in (-1, 1):
        for yo in (-4000, 0, 4000):
            _window(x, GLAZE, BALC, 1200, 1600, sx * W / 2, yo, 7000, normal="x")
            _window(x, GLAZE, BALC, 1200, 1600, sx * W / 2, yo, 2800, normal="x")
        for sy in (-1, 1):
            x.add(BALC, _bx(260, 260, 8500, sx * (W / 2 - 100), sy * (f - 100), 4250))  # corner boards
    x.add(GLAZE, _cyy(700, 40, 0, f - 10, 9500))                   # attic light in the gable
    x.add(BALC, _tor(700, 60, 0, f + 30, 9500, (0, 1, 0)), _bx(60, 60, 1400, 0, f + 40, 9500), _bx(1400, 60, 60, 0, f + 40, 9500))
    x.add(BALC, _verge(W / 2, 8500, 11000, 300, f), _verge(W / 2, 8500, 11000, 300, -f - 300))
    # balcony: posts down to the apron, rails and balusters in place of the solid panel
    for i in range(7):
        x.add(BALC, _bx(200, 200, 5025, -14400 + i * 4800, f + 1250, 2512))
    x.add(BALC, _bx(W, 130, 80, 0, f + 1350, 6100), _bx(W, 90, 60, 0, f + 1350, 5280))
    for xo in range(-14950, 14951, 2300):
        x.add(BALC, _bx(120, 120, 950, xo, f + 1350, 5650))
    for xo in range(-14800, 14801, 200):
        x.add(BALC, _bx(40, 40, 800, xo, f + 1350, 5690))
    x.add(CONCRETE, _bx(W, 1400, 100, 0, f + 700, 50))             # apron in front of the bays
    return x.parts()

def _hq_b02(W, D):
    x = _Extra()
    f = D / 2
    for i in range(4):                                             # arched boat doors on the water face
        cx = -8000 + i * 5300
        def arch(hw, spring, crown, depth, y0):
            return (cq.Workplane("XZ").moveTo(cx - hw, 0).lineTo(cx - hw, spring)
                    .threePointArc((cx, crown), (cx + hw, spring)).lineTo(cx + hw, 0).close()
                    .extrude(depth).val().translate((0, y0 + depth, 0)))
        x.add(RENDER_UK, arch(1700, 2600, 3750, 90, f))
        x.add(BAY_DK, arch(1400, 2600, 3400, 130, f))
        for dx in (-900, -450, 0, 450, 900):
            x.add(TIMBER_UK, _bx(40, 30, 2600, cx + dx, f + 140, 1300))
        x.add(RENDER_UK, _bx(360, 110, 520, cx, f + 60, 3560))      # keystone
    x.add("#6E3A2E", _bx(W + 160, D + 160, 500, 0, 0, 250))         # brick plinth
    uf = (D + 300) / 2
    for z in (5075, 6600, 8125):
        x.add(TIMBER_UK, _bx(W + 400, 60, 150, 0, uf + 10, z))
    ang = math.degrees(math.atan2(1525, 3000)); L = math.hypot(3000, 1525)
    for k, xo in enumerate(range(-7500, 7501, 3000)):
        s = 1 if k % 2 == 0 else -1
        brace = cq.Workplane("XY").box(L - 200, 60, 140).val().rotate((0, 0, 0), (0, 1, 0), -s * ang)
        x.add(TIMBER_UK, brace.translate((xo, uf + 10, 5837)))
        _window(x, GLAZE, TIMBER_UK, 1400, 1000, xo, uf, 7360)
    # rendered gable with studs, clock and bargeboards
    gable_panel = (cq.Workplane("XZ").polyline([(-10800, 8200), (0, 9930), (10800, 8200)]).close()
                   .extrude(40).val().translate((0, uf + 40, 0)))
    x.add(RENDER_UK, gable_panel)
    for xo in (-7500, -4500, 4500, 7500):
        h = (10800 - abs(xo)) / 10800 * 1730 - 60
        x.add(TIMBER_UK, _bx(140, 50, h, xo, uf + 60, 8200 + h / 2))
    x.add(TIMBER_UK, _bx(21600, 50, 140, 0, uf + 60, 8270))
    x.add(WHITE, _cyy(560, 50, 0, uf + 40, 8950))
    x.add(TIMBER_UK, _tor(560, 45, 0, uf + 90, 8950, (0, 1, 0)), _bx(40, 20, 420, 0, uf + 96, 9140), _bx(300, 20, 40, 130, uf + 96, 8950))
    x.add(TIMBER_UK, _verge(W / 2 + 200, 8200, 10000, 250, uf), _verge(W / 2 + 200, 8200, 10000, 250, -uf - 250))
    x.add(TIMBER_UK, _cz(50, 600, 0, uf + 125, 10050))
    x.add(BRASS, _ball(90, 0, uf + 125, 10700))
    for sx in (-1, 1):
        for yo in (-3500, 0, 3500):
            _window(x, GLAZE, RENDER_UK, 1200, 1800, sx * W / 2, yo, 2700, normal="x")
            _window(x, GLAZE, TIMBER_UK, 1200, 1000, sx * (W + 400) / 2, yo, 7360, normal="x")
    x.add(CONCRETE, _bx(W, 1500, 80, 0, f + 750, 40))
    return x.parts()

def _hq_b03(W, D, H):
    x = _Extra()
    f = D / 2
    for xo in range(-10800, 10801, 1800):                          # curtain-wall mullions
        x.add(STEEL, _bx(80, 80, H * 0.4, xo, f + 70, H * 0.75))
    x.add(STEEL, _bx(W - 1200, 80, 80, 0, f + 70, H * 0.75 + 600))
    # glass balustrade in place of the solid upstand
    x.add(GLAZE_MOD, _bx(W, 16, 800, 0, f + 2150, H * 0.5 + 550))
    x.add(GALV, _cx(30, W, -W / 2, f + 2150, H * 0.5 + 1010))
    for xo in range(-12000, 12001, 2000):
        x.add(STEEL, _bx(60, 60, 950, xo, f + 2150, H * 0.5 + 575))
    for xo in (-11000, -5500, 0, 5500, 11000):
        x.add(STEEL, _cz(110, H * 0.5 - 100, xo, f + 2000, 0))
    for xo in (-8250, 8250, -4400, 4400):                          # roller-shutter boat bays
        w = 3400
        x.add("#8A9096", _bx(w, 40, 3200, xo, f + 10, 1600))
        for z in range(300, 3200, 300):
            x.add(STEEL, _bx(w, 20, 30, xo, f + 35, z))
        x.add(FASCIA_MOD, _bx(w + 200, 70, 130, xo, f + 25, 3265))
    x.add(GLAZE_MOD, _bx(1800, 40, 2500, 0, f + 10, 1250))          # entrance
    x.add(STEEL, _bx(60, 60, 2500, 0, f + 30, 1250), _bx(1920, 60, 60, 0, f + 30, 2530))
    x.add(FASCIA_MOD, _bx(2600, 1200, 120, 0, f + 600, 2800))
    for sx in (-1, 1):
        x.add(GLAZE_MOD, _bx(40, 8000, 1200, sx * (W / 2 + 10), 0, 6200), _bx(40, 3000, 1000, sx * (W / 2 + 10), -2500, 2400))
        for yo in range(-4000, 4001, 2000):
            x.add(STEEL, _bx(70, 70, 1200, sx * (W / 2 + 30), yo, 6200))
    x.add(STEEL, _bx(W + 200, D + 200, 80, 0, 0, H - 110))           # shadow gap under the fascia
    return x.parts()

def _hq_c01(L, D):
    x = _Extra()
    f = D / 2
    tri = [(-2400, 0), (2400, 0), (0, 1800)]
    for px in (-10000, 10000):                                     # cutwaters on the river piers
        for sy in (1, -1):
            cw = cq.Workplane("XY").polyline(tri).close().extrude(4200).val()
            cap = (cq.Workplane("XY").polyline(tri).close().workplane(offset=900)
                   .polyline([(-200, 0), (200, 0), (0, 150)]).close().loft().val().translate((0, 0, 4200)))
            for s in (cw, cap):
                if sy < 0:
                    s = s.mirror("XZ")
                x.add(VOUSS, s.translate((px, sy * f, 0)))
        x.add(VOUSS, _bx(6200, D + 240, 300, px, 0, 4000))          # impost band at the springing
    for px in (-28500, 28500):
        x.add(VOUSS, _bx(3000, D + 240, 300, px, 0, 4000))
    for cx in (-20000, 0, 20000):
        for sy in (1, -1):
            x.add(PARAPET, _bx(700, 200, 1100, cx, sy * (f + 190), 10900))   # keystones
    for x0, x1 in ((-30000, -24200), (-15800, -4200), (4200, 15800), (24200, 30000)):
        for sy in (1, -1):
            x.add(PARAPET, _bx(x1 - x0, 120, 250, (x0 + x1) / 2, sy * (f + 40), 10000))  # string course
    for sy in (1, -1):
        x.add("#C8C0B0", _bx(L, 950, 150, 0, sy * (f - 400), 11275))  # coping
        for px in (-29000, -10000, 10000, 29000):
            x.add(PARAPET, _bx(1200, 150, 1300, px, sy * (f + 75), 10650))
            x.add(RAIL_DARK, _cz(60, 2400, px, sy * (f - 400), 11350), _bx(280, 280, 60, px, sy * (f - 400), 11380))
            x.add("#F2E6B8", _bx(300, 300, 420, px, sy * (f - 400), 13960))
            x.add(RAIL_DARK, _hip(380, 380, 40, 200, px, sy * (f - 400), 14170))
    x.add(ASPHALT, _bx(L, D - 1600, 110, 0, 0, 10045))              # carriageway, closes the crowns
    return x.parts()

def _hq_c02():
    x = _Extra()
    for px in (-20000, 20000):
        x.add(CONC_DK, _bx(3200, 14400, 700, px, 0, 8150), _bx(3400, 15200, 600, px, 0, 300))
        x.add(ALGAE2, _bx(2260, 14060, 500, px, 0, 850))
        x.add(POST_GREY, _bx(120, 14030, 1520, px, 0, 9250))        # expansion joints
    for yo in (-5600, -2800, 0, 2800, 5600):
        x.add(CONC_DK, _bx(80000, 500, 900, 0, yo, 8060))           # girders
    for sy in (-1, 1):
        x.add(STEEL, _cx(60, 80000, -40000, sy * 6800, 11160))
        for xo in range(-38000, 38001, 4000):
            x.add(BR_RAIL, _bx(300, 300, 1300, xo, sy * 6800, 10650))
        for xo in range(-32000, 32001, 16000):
            x.add(STEEL, _cz(90, 6000, xo, sy * 6800, 11100), _rod((xo, sy * 6800, 17000), (xo, sy * 4800, 17400), 55))
            x.add(GALV, _bx(300, 700, 110, xo, sy * 4600, 17400))
    x.add(ASPHALT, _bx(80000, 11000, 50, 0, 0, 10015))
    for xo in range(-38000, 38001, 6000):
        x.add(WHITE, _bx(3000, 150, 8, xo, 0, 10042))
    return x.parts()


# ---- HQ detail derived from the LOD0 parts ---------------------------------
# The regional buildings, the OSM kit and the trees are ~100 recipes. Rather
# than a hand-written detail block each, these read the LOD0 parts and add
# what every one of them lacks up close: windows with depth on bare walls,
# frames on the flat glazing slabs, and on trees a root flare, limbs and leaf
# clumps that break the smooth crown.
_GLASS = None  # filled in below, once the palettes exist
_NO_WINDOWS = {
    "d-us-05-water-tower", "d-us-06-highway-sign-gantry", "d-gb-06-regatta-marquee",
    "d-nl-02-polder-windmill", "d-nl-04-canal-lock", "d-nl-05-wind-turbine",
    "d-nl-06-reed-bank-edge", "d-it-03-arcaded-embankment", "d-it-04-orchard-tree-row",
}
_FENESTRATED_EXTRA = {"b06-wharf-warehouse", "g01-skyscraper-tower", "g09-power-station-stack"}
_STEEL_FRAMED = ("commercial", "industrial", "office", "panelak", "apartments", "skyscraper", "warehouse", "power-station", "mill")


def _shade(hex_colour, k):
    r, g, b = hx(hex_colour)
    return "#%02X%02X%02X" % tuple(max(0, min(255, round(c * k * 255))) for c in (r, g, b))


def _bb(obj):
    b = to_shape(obj).BoundingBox()
    return (b.xmin, b.ymin, b.zmin, b.xmax, b.ymax, b.zmax)


def _hits(a, b, pad=0):
    return all(a[i] - pad < b[i + 3] and b[i] < a[i + 3] + pad for i in range(3))


def _is_box(obj, bb):
    sh = to_shape(obj)
    vol = (bb[3] - bb[0]) * (bb[4] - bb[1]) * (bb[5] - bb[2])
    try:
        return vol > 0 and len(sh.Faces()) == 6 and abs(sh.Volume() - vol) < 0.02 * vol
    except Exception:
        return False


def _hq_fenestrate(name, parts):
    steel = any(k in name for k in _STEEL_FRAMED)
    frame = STEEL if steel else "#F2ECDC"
    glass = OSM_COM_GLAZE if name.startswith("d-osm") else GLAZE
    boxes = [_bb(o) for o, _ in parts]
    x = _Extra()

    # frames, bars and a sill on the glazing the recipe already has
    for (o, colour), bb in zip(parts, boxes):
        if colour.upper() not in _GLASS:
            continue
        dx, dy, dz = bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]
        if dz < 500 or min(dx, dy) > 400 or max(dx, dy) < 500:
            continue
        along_x = dx >= dy
        w = dx if along_x else dy
        cx, cy, cz = (bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2
        t = (dy if along_x else dx) + 90                      # proud of the glass on both faces
        def b(wd, ht, along, up):
            return _bb_box(wd, t, ht, cx, cy, cz, along, up, along_x)
        x.add(frame, b(w + 160, 90, 0, dz / 2 + 45), b(w + 240, 80, 0, -dz / 2 - 40),
              b(90, dz, -w / 2 - 45, 0), b(90, dz, w / 2 + 45, 0))
        n = max(1, round(w / 1300)) if w > 1700 else 1
        for i in range(1, n):
            x.add(frame, b(50, dz, -w / 2 + i * w / n, 0))
        if n == 1 and w <= 1700:
            x.add(frame, b(40, dz, 0, 0))
        for i in range(1, max(1, round(dz / 1500))):
            x.add(frame, b(w, 40, 0, -dz / 2 + i * dz / max(1, round(dz / 1500))))

    # windows on walls the recipe left bare
    count = 0
    for idx, ((o, colour), bb) in enumerate(zip(parts, boxes)):
        dx, dy, dz = bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]
        if colour.upper() in _GLASS or dz < 2600 or min(dx, dy) < 3500 or not _is_box(o, bb):
            continue
        storeys = max(1, round(dz / 3100)); sh = dz / storeys
        wh = min(1600.0, 0.5 * sh)
        for normal, sign in (("y", 1), ("y", -1), ("x", 1), ("x", -1)):
            span = dx if normal == "y" else dy
            bays = int(span // 2600)
            if bays < 1:
                continue
            pitch = span / bays; ww = min(1300.0, 0.45 * pitch)
            face = (bb[4] if sign > 0 else bb[1]) if normal == "y" else (bb[3] if sign > 0 else bb[0])
            lo = bb[0] if normal == "y" else bb[1]
            for st in range(storeys):
                zc = bb[2] + st * sh + 0.3 * sh + wh / 2
                for k in range(bays):
                    u = lo + (k + 0.5) * pitch
                    if normal == "y":
                        probe = (u - ww / 2, face - 20 if sign > 0 else face - 260, zc - wh / 2,
                                 u + ww / 2, face + 260 if sign > 0 else face + 20, zc + wh / 2)
                        wx, wy = u, face
                    else:
                        probe = (face - 20 if sign > 0 else face - 260, u - ww / 2, zc - wh / 2,
                                 face + 260 if sign > 0 else face + 20, u + ww / 2, zc + wh / 2)
                        wx, wy = face, u
                    if any(j != idx and _hits(probe, other, 200) for j, other in enumerate(boxes)):
                        continue
                    _window(x, glass, frame, ww, wh, wx, wy, zc, normal=normal, bars=count < 400, sign=sign)
                    count += 1
    return parts + x.parts()


def _bb_box(wd, depth, ht, cx, cy, cz, along, up, along_x):
    if along_x:
        return _bx(wd, depth, ht, cx + along, cy, cz + up)
    return _bx(depth, wd, ht, cx, cy + along, cz + up)


def _hq_tree(name, parts):
    import zlib
    rng = random.Random(zlib.crc32(name.encode()))
    trunks, crowns, out = [], [], []
    for o, colour in parts:
        bb = _bb(o)
        if BARK_HEX_TO_FAMILY.get(colour.upper()) is not None:
            trunks.append((o, colour, bb))
            continue
        dx, dy, dz = bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]
        try:
            fill = to_shape(o).Volume() / (dx * dy * dz)
        except Exception:
            fill = 0
        if min(dx, dy, dz) >= 1200 and 0.2 <= fill <= 0.6:
            crowns.append((o, colour, bb, fill < 0.36))
            _PART_TOL[id(o)] = (4.0, 0.14)
    if not crowns or not trunks:
        return parts
    extra_bark = {}
    for o, colour, bb in trunks:
        r0 = (bb[3] - bb[0]) / 2; h = bb[5] - bb[2]
        cx, cy = (bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2
        if r0 < 120 or h < 2000:
            continue
        flare_h = min(700.0, 0.07 * h)
        extra_bark.setdefault(colour, []).append(_frustum(1.75 * r0, 0.98 * r0, flare_h, (cx, cy, bb[2]), n=12))
        for k in range(5):                                    # root buttresses
            a = 2 * math.pi * (k + rng.random() * 0.6) / 5
            extra_bark[colour].append(_frustum(0.42 * r0, 0.12 * r0, 1.9 * r0,
                                               (cx + 0.9 * r0 * math.cos(a), cy + 0.9 * r0 * math.sin(a), bb[2] + 0.35 * flare_h),
                                               (math.cos(a), math.sin(a), -0.28), n=6))
    # The crown is LOD0's own (`_lod0_tree`), cut finer: the near rung is the
    # same tree closer up, not another tree.
    out = list(_lod0_tree(name, parts, hq=True))
    for colour, shapes in extra_bark.items():
        comp = cq.Compound.makeCompound([to_shape(sh) for sh in shapes])
        out.append((comp, colour))
    return out


def _hq_auto(name, tier, parts):
    if tier == "e" and KIT_TREE_BARK.get(name) and "bare-winter" not in name and "woodland-block" not in name:
        return _hq_tree(name, parts)
    if (tier in ("d", "d-osm") and name not in _NO_WINDOWS) or name in _FENESTRATED_EXTRA:
        return _hq_fenestrate(name, parts)
    return parts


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
    windscreen=cq.Workplane("XZ").box(1400,60,400).translate((1100,0,1050))
    if not HQ: parts.append((windscreen, GLAZE))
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

def _slip_z(y):
    return 1000 - (y + 4000) * 0.125

def _slip_strip(y0, y1, lift, thick, width, cx=0):
    """A strip lying on the slipway slope between y0 and y1, `lift` above it."""
    return (cq.Workplane("YZ")
            .polyline([(y0, _slip_z(y0) + lift), (y0, _slip_z(y0) + lift + thick),
                       (y1, _slip_z(y1) + lift + thick), (y1, _slip_z(y1) + lift)]).close()
            .extrude(width).val().translate((cx - width / 2, 0, 0)))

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
    # reed margin
    parts=[]
    silt=(cq.Workplane("YZ").polyline([(0,0),(0,400),(5000,1500),(5000,0),(0,0)]).close()
          .extrude(8000).translate((-4000,-2500,0)))
    parts.append((silt, SILT))
    reeds=None
    import random; random.seed(3)
    for i in range(60):
        x=random.uniform(-3800,3800); y=random.uniform(-2400,-200)
        h=random.uniform(1200,1800)
        r=cq.Workplane("XY").rect(20,20).extrude(h).translate((x,y,300))
        reeds=r if reeds is None else reeds.union(r)
    parts.append((reeds, REED))
    return "f", "8000 x 5000 x 1500mm (tiles)", parts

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
    ends=None
    for xo in (-800,800):
        e=cq.Workplane("XY").box(50,500,400).translate((xo,0,200))
        for yo in (-200,200):
            leg=cq.Workplane("XY").box(50,50,400).translate((xo,yo,200))
            e=e.union(leg)
        ends=e if ends is None else ends.union(e)
    arms=None
    for xo in (-800,800):
        a=cq.Workplane("XY").box(50,500,40).translate((xo,0,840))
        arms=a if arms is None else arms.union(a)
    parts.append((ends.union(arms), BENCH_END))
    slats=None
    for i in range(5):
        s=cq.Workplane("XY").box(1600,60,25).translate((0,-200+i*100,430))
        slats=s if slats is None else slats.union(s)
    for i in range(4):
        s=cq.Workplane("XY").box(1600,25,60).translate((0,-250,520+i*100))
        slats=slats.union(s)
    parts.append((slats, BENCH_SLAT))
    return "f", "1800 x 600 x 900mm", parts


def _fused(shapes):
    # One solid per colour, so the GLB carries one primitive per material
    # rather than one per box (a compound exports each solid on its own).
    return shapes[0].fuse(*shapes[1:]).clean() if len(shapes) > 1 else shapes[0]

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


MODELS = {
    "a01-buoy-lane-sphere": a01, "a02-buoy-turn-cylinder": a02,
    "a03-pontoon-floating-dock": a03, "a04-launch-dock-fixed": a04,
    "a05-stakeboat-platform": a05, "a06-finish-tower": a06,
    "a07-distance-marker-post": a07, "a08-umpire-launch": a08,
    "a09-gazebo-hexagonal": a09, "a10-slipway-ramp": a10,
    "a11-bank-railing": a11, "a12-regatta-flagpole": a12,
    "a13-finish-gantry-leg": a13, "a14-finish-gantry-beam": a14,
    "b01-boathouse-new-england": b01, "b02-boathouse-uk-victorian": b02,
    "b03-clubhouse-modern": b03,
    "c01-bridge-arch-masonry": c01, "c02-bridge-road-concrete": c02,
    "f01-bank-earth-cut": f01, "f02-bank-shingle-shelf": f02,
    "f03-bank-reed-margin": f03, "f04-bank-masonry-wall": f04,
    "f18-grass-tuft-clump": f18, "f20-reed-stand": f20,
    "f21-boulder-cluster": f21, "f25-bramble-scrub": f25,
    "f33-post-rail-fence": f33, "f37-park-bench": f37,
}

# ============================================================
# TIER D - regional architecture kits
# Colours from issue #216 palette per region.
# ============================================================
BARK_PLANE="#9A8E70"; PLANE_FOL="#4E7A3E"
WIL_BARK="#6E5F4A"; WIL_FOL="#8AA85C"
POP_BARK="#8A8578"; POP_FOL="#5E8A46"
OAK_BARK="#5A4A3A"; OAK_FOL="#3E6B32"
MAP_BARK="#6E6258"; MAP_FOL="#4A7A3A"; MAP_AUT="#B83A26"
BIR_BARK="#EDEAE0"; BIR_FOL="#7AA84E"
# #1185 FR4 — conifer needles at a natural green (blue/green ~0.55, in
# CONIFER_BG_RANGE 0.45-0.70 with their sunlit/shaded tones), not teal.
EWP_BARK="#4A423A"; EWP_NDL="#3A5E34"
SCP_BARK="#B06A3E"; SCP_NDL="#3E5A32"
ALD_BARK="#4E453C"; ALD_FOL="#416637"  # #1185: shaded tone inside 0.65
# #1185 FR3 — the cypress has a trunk and an evergreen leaf column, not one
# bark-coloured cone that skipped the crown, jitter and season path.
CYP_BARK="#4E3F30"; CYP="#2E4A29"
POLL_TR="#6E5F4A"; POLL_WH="#8A9A56"
LEAF1="#B8722E"; LEAF2="#8B4A20"
# #891 Wave 1 — six more deciduous and three evergreen species (D1-b, 24 total).
BEECH_BARK="#5A4428"; BEECH_FOL="#5C863A"
HC_BARK="#523820"; HC_FOL="#5E883C"
LIME_BARK="#564028"; LIME_FOL="#6A8E40"
SILB_BARK="#EFE8DC"; SILB_FOL="#A4C45A"
FMAP_BARK="#5A3C24"; FMAP_FOL="#6A903E"
SYCA_BARK="#E2D6C0"; SYCA_FOL="#6A9040"
LOAK_BARK="#3E2C1A"; LOAK_FOL="#4E7A32"
STPINE_BARK="#5A3E22"; STPINE_FOL="#4A6E3D"  # #1185 FR4
OLIVE_BARK="#7A6A56"; OLIVE_FOL="#9AAA80"

# D-US
CLAP_US="#E4E0D4"; ROOF_US="#4A4038"; TRIM_US="#F5F3ED"; CHIM="#8C4A38"
MILL_BRK="#8C4A38"; MILL_SILL="#C8C0B0"; MILL_ROOF="#3E3A34"
LIME="#D8D2C2"; DOME_CU="#6E9284"; COL_US="#E8E4D8"
CTOWER_ST="#A89E8C"; CTOWER_RF="#3E4A52"; CLOCK="#F2EFE4"
WT_TANK="#C8CCC8"; WT_LEG="#5A5F66"
GANTRY="#8A9096"; SIGN_G="#1F6B3A"
# D-GB
TER_BRK="#8B4A3A"; TER_SLATE="#4A4E54"; TER_STUC="#E8E0D0"
RAG="#9A968A"; CH_RF="#4A4E54"; LOUVRE="#3A3228"
PUB_REN="#F0EAD8"; PUB_TRIM="#1E3A2E"; PUB_SIGN="#8B2E20"
COT_RUB="#8E8778"; COT_RF="#3E4248"; COT_DOOR="#2E4A3A"
BARN_ST="#8E8778"; BARN_RF="#6E6A62"
CANVAS="#F5F3ED"; MARQ_POLE="#8B7355"
# D-NL
NL_BRK="#7A4034"; NL_GABLE="#F2F2F0"; NL_SHUT="#1E3A2E"
THATCH="#9A7E52"; MILL_BASE="#6E4A38"; SAIL="#E8E4DA"
STOLP_BRK="#7A4034"; STOLP_BOARD="#2E4A3A"; STOLP_RF="#5A5248"
LOCK_MAS="#A29A8C"; LOCK_GATE="#2E4A3A"; LOCK_BEAM="#F2F2F0"
TURBINE="#F2F2F0"
NL_PILE="#6E5A42"; NL_REED="#A89A6E"
# D-CE
CE_REN="#E8DCC0"; CE_DOME="#5E6E68"; CE_TRIM="#F2ECDC"
PANEL="#D8D4C8"; PBALC="#A8B0AE"; PJOINT="#B0ACA0"
VILLA_ST="#E4D8C0"; VILLA_RF="#6E5248"; VILLA_VER="#F2ECDC"
WEIR_CONC="#B0ACA4"; WEIR_HOUSE="#8B7355"; WEIR_GEAR="#3A4048"
# D-IT
PAL_OCH="#D8A860"; PAL_SHUT="#3E5A3E"; PAL_CORN="#E8DCC0"
CAST_BRK="#9A5A44"; CAST_RF="#3E4A52"; CAST_ST="#E0D8C4"
EMB_ST="#C0B49C"; EMB_BAL="#D8D0BC"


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
def d_ce_01():  # baroque onion church 28x16x30
    p=[]
    p.append((box(28000,16000,16000,(0,0,8000)), CE_REN))
    p.append((gable(28000,16000,16000,20000,0,0,0), VILLA_RF))
    p.append((box(7000,7000,22000,(-9000,0,11000)), CE_REN))    # tower
    p.append((cyl(3600,3000,(-9000,0,22000)), CE_DOME))         # onion base
    p.append((ellipsoid(4200,4200,4500,(-9000,0,25500)), CE_DOME))  # bulbous onion
    p.append((cone(1200,80,2500,(-9000,0,29000)), CE_DOME))     # lantern spike
    p.append((cyl(1200,1600,(-9000,0,29500)), CE_TRIM))         # lantern
    return "d","28000 x 16000 x 30000mm (D-CE)",p

def d_ce_02():  # panelak slab 60x14x26
    p=[]
    p.append((box(60000,14000,26000,(0,0,13000)), PANEL))
    for i in range(8):
        z=1600+i*3100
        p.append((box(60200,14200,200,(0,0,z)), PJOINT))        # floor joints
        p.append((box(60000,600,900,(0,7000,z+800)), PBALC))    # balcony band
    for xo in range(-27000,27001,6000):
        p.append((box(200,14200,26000,(xo,0,13000)), PJOINT))   # vertical joints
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
    # Dark glazing bands per storey (10 storeys @ ~3.6m).
    for i in range(10):
        z = 2200 + i*3600
        p.append((box(28200,18200,1800,(0,0,z)), GLAZE_MOD))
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
    p=[]
    p.append((box(30000,8000,4000,(0,0,2000)), EMB_ST))         # lower mass
    for i in range(6):
        x=-12500+i*5000
        arch=(cq.Workplane("XZ").moveTo(x-1600,0).lineTo(x-1600,2200)
              .threePointArc((x,3200),(x+1600,2200)).lineTo(x+1600,0).close()
              .extrude(-3000).translate((0,4000+1500,0)))
        # cut arcade into lower walk
    walk=cq.Workplane("XY").box(30000,8000,4000).translate((0,0,2000))
    for i in range(6):
        x=-12500+i*5000
        arch=(cq.Workplane("XZ").moveTo(x-1400,300).lineTo(x-1400,2200)
              .threePointArc((x,3000),(x+1400,2200)).lineTo(x+1400,300).close()
              .extrude(8200).translate((0,-4100,0)))
        walk=walk.cut(arch)
    p=[(walk, EMB_ST)]
    p.append((box(30000,8000,3000,(0,0,5500)), EMB_ST))         # upper promenade
    p.append((box(30000,400,900,(0,3800,7500)), EMB_BAL))       # balustrade
    for xo in range(-13000,13001,3000):                          # stairs to water
        p.append((box(2000,1500,300,(xo,4200,300)), EMB_ST))
    return "d","30000 x 8000 x 8000mm (D-IT)",p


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

def e02():  # weeping willow 14m
    p=[_trunk(4200,600,450,WIL_BARK)]  # #1036: trunk top meets crown bottom
    p.append((ellipsoid(6000,6000,3800,(0,0,7500)), WIL_FOL))       # broad crown
    p.append((ellipsoid(6800,6800,1600,(0,0,4200)), WIL_FOL))       # drooping skirt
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
    p=[]; random.seed(7); stems=None
    for i in range(16):
        x=random.uniform(-500,500); y=random.uniform(-500,500)
        r=cq.Workplane("XY").rect(20,20).extrude(random.uniform(2000,2500)).translate((x,y,0))
        stems=r if stems is None else stems.union(r)
    p.append((stems, NL_REED))
    heads=None; random.seed(7)
    for i in range(16):
        x=random.uniform(-500,500); y=random.uniform(-500,500)
        h=random.uniform(2000,2500)
        hd=cq.Workplane("XY").rect(45,45).workplane(offset=350).rect(8,8).loft().translate((x,y,h))
        heads=hd if heads is None else heads.union(hd)
    p.append((heads, REED_HEAD))
    return "e","H 2500mm (reed bed clump)",p

def e12():  # pollarded willow 5m
    p=[(cone(600,500,2500,(0,0,0)), POLL_TR)]                      # stumpy trunk
    random.seed(8)
    for i in range(14):
        a=math.radians(i*26); r=random.uniform(200,500)
        x=r*math.cos(a); y=r*math.sin(a)
        whip=box(60,60,random.uniform(1800,2500),(x,y,2500))
        whip=whip.rotate((x,y,2500),(1,0,0),random.uniform(-30,30))
        p.append((whip, POLL_WH))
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


MODELS.update({
    "d-us-01-clapboard-house": d_us_01, "d-us-02-brick-mill": d_us_02,
    "d-us-03-collegiate-dome": d_us_03, "d-us-04-collegiate-tower": d_us_04,
    "d-us-05-water-tower": d_us_05, "d-us-06-highway-sign-gantry": d_us_06,
    "d-us-07-mid-rise-office": d_us_07,
    "d-gb-01-terrace-brick": d_gb_01, "d-gb-02-church-square-tower": d_gb_02,
    "d-gb-03-riverside-pub": d_gb_03, "d-gb-04-stone-cottage": d_gb_04,
    "d-gb-05-stone-barn": d_gb_05, "d-gb-06-regatta-marquee": d_gb_06,
    "d-gb-07-small-shop": d_gb_07,
    "d-nl-01-gabled-canal-house": d_nl_01, "d-nl-02-polder-windmill": d_nl_02,
    "d-nl-03-polder-farmhouse": d_nl_03, "d-nl-04-canal-lock": d_nl_04,
    "d-nl-05-wind-turbine": d_nl_05, "d-nl-06-reed-bank-edge": d_nl_06,
    "d-ce-01-baroque-church-onion": d_ce_01, "d-ce-02-panelak-block": d_ce_02,
    "d-ce-03-riverside-villa": d_ce_03, "d-ce-04-hydro-weir-house": d_ce_04,
    "d-it-01-po-palazzo": d_it_01, "d-it-02-castello-valentino": d_it_02,
    "d-it-03-arcaded-embankment": d_it_03,
    "d-it-04-orchard-tree-row": d_it_04,
    "e01-london-plane": e01, "e02-weeping-willow": e02,
    "e03-lombardy-poplar": e03, "e04-english-oak": e04,
    "e05-red-maple": e05, "e06-white-birch": e06,
    "e07-eastern-white-pine": e07, "e08-scots-pine": e08,
    "e09-alder-scrub": e09, "e10-italian-cypress": e10,
    "e11-reed-bed-clump": e11, "e12-pollarded-willow": e12,
    "e13-mown-bank-grass": e13, "e14-autumn-leaf-litter": e14,
})

# ============================================================
# Remaining TIER C crossings (c03-c08) and TIER F (F1-F6)
# ============================================================
def strut(p1, p2, r=180):
    v = np.array(p2, float) - np.array(p1, float)
    L = float(np.linalg.norm(v))
    if L < 1e-6:
        return cyl(r, r, p1)
    d = cq.Vector(float(v[0]/L), float(v[1]/L), float(v[2]/L))
    return cq.Solid.makeCylinder(r, L, cq.Vector(float(p1[0]), float(p1[1]), float(p1[2])), d)

# Tier C palette
TRUSS_GRN="#4A5A50"; BASC_STEEL="#C4622D"; BASC_HOUSE="#D8D4CC"
SUSP_TOWER="#E8E4DA"; SUSP_CABLE="#5A5F66"; SUSP_DECK="#8B7355"
LIFT_WHITE="#F2F2F0"; LIFT_RED="#C8102E"; CANT_STEEL="#4A5058"
# Tier F palette
SHEET_STEEL="#6E6156"; RUST="#8A4A2E"; CAP="#B0ACA4"
SAND="#D8C89E"; WETSAND="#A89876"; MARRAM="#8A9A5E"
LICHEN="#B8B49E"; WEED="#3E4A32"
BOARDS="#8B7355"; JOINTS="#8E8A82"
HEDGE="#3E6B32"; CANOPY="#3A5E3A"; SHADOW="#26402A"
BLUFF="#8A8072"; STRATA="#6E6458"; SCREE="#A09684"
CLIFF="#7A756C"; GUANO="#D8D4C6"
FIELD="#6E8A4E"; DITCH="#4A5240"
GRAVEL="#A89E8E"; SCRUBG="#5E7A46"
ISLBASE="#6B5540"; ISLCAN="#3A5E3A"
MUD="#5E5445"; MUDWET="#453E32"; STRAND="#8A8272"
FLW_Y="#E8D46E"; FLW_P="#D86E8A"; FLW_W="#F2F2F0"
PEBBLE2="#8A8278"
DRIFT="#B0A894"; SPLIT="#8A8272"; DEADFALL="#6E5F4A"; FERN="#3E6B32"
LILY="#4A7A3E"; LILY_U="#8A6E4A"; LILY_FL="#F2E8E8"
WEEDMAT="#5E7A3A"; STREAMER="#3A5E3A"; FOAM="#EDEAE0"
DINGHY_GUN="#1E3A5F"; DINGHY_INT="#8B7355"
CRUISER_CAN="#1E3A2E"; CRUISER_TRIM="#8B7355"
WIRE="#8A8A85"; HEDGEROW="#3E6B32"; VERGE="#5E8A46"
LAMP_COL="#3E4348"; LANTERN="#D8D4CC"; BIN="#3E4348"
PYLON="#8A9096"; TELE="#6E5F4A"; INSUL="#D8D4CC"
STAIN="#6E6254"; GRILLE="#4A4E52"; BOLLARD="#3A3A38"
TREELINE="#3A5238"; HILLFAR="#7A8894"; SKYLINE="#8A8E96"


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
    p.append((box(60000,1500,2500,(0,0,10500)), HEDGE))            # hedge line on crest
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

def f38():  # lamp post 0.25x1x6
    p=[(cone(140,90,5200,(0,0,0)), LAMP_COL)]                      # tapered column
    p.append((strut((0,0,5200),(0,700,5600),80), LAMP_COL))        # curved arm
    p.append((box(400,300,180,(0,700,5550)), LANTERN))             # shallow lantern
    return "f","250 x 1000 x 6000mm",p

def f39():  # litter bin dia0.4x1
    p=[(cyl(200,800,(0,0,150)), BIN)]
    p.append((ellipsoid(220,220,120,(0,0,950)), BIN))              # domed lid
    p.append((cyl(60,180,(0,0,0)), BIN))                           # post
    return "f","dia 400 x 1000mm",p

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

def f47():  # distant town skyline 100x20x35
    p=[]; random.seed(62)
    for i in range(16):
        x=-46000+i*6000; h=random.uniform(12000,35000); w=random.uniform(3500,5500)
        p.append((box(w,8000,h,(x,0,h/2)), SKYLINE))
    return "f","100000 x 20000 x 35000mm (backdrop, tiles)",p


MODELS.update({
    "c03-bridge-truss-steel": c03, "c04-bridge-rail-girder": c04,
    "c05-bridge-bascule": c05, "c06-bridge-foot-suspension": c06,
    "c07-bridge-dutch-lift": c07, "c08-bridge-cantilever": c08,
    "f05-bank-sheet-piling": f05, "f06-bank-sand-shelf": f06,
    "f07-bank-boulder-shore": f07, "f08-bank-pile-revetment": f08,
    "f09-bank-concrete-step": f09, "f10-ridge-rolling-meadow": f10,
    "f11-hillside-wooded": f11, "f12-bluff-steep": f12,
    "f13-cliff-face": f13, "f14-polder-flat": f14,
    "f15-sandbank-midchannel": f15, "f16-island-wooded": f16,
    "f17-mudflat-tidal": f17, "f19-flower-meadow-patch": f19,
    "f22-shingle-scatter": f22, "f23-driftwood-log": f23,
    "f24-deadfall-branch-pile": f24, "f26-fern-clump": f26,
    "f27-lily-pad-raft": f27, "f28-floating-weed-mat": f28,
    "f29-weed-streamer": f29, "f30-foam-line": f30,
    "f31-moored-dinghy": f31, "f32-moored-cruiser": f32,
    "f34-wire-stock-fence": f34, "f35-hedgerow-section": f35,
    "f36-towpath-section": f36, "f38-lamp-post": f38,
    "f39-litter-bin": f39, "f40-pylon-lattice": f40,
    "f41-telegraph-pole": f41, "f42-culvert-outfall": f42,
    "f43-mooring-bollard": f43, "f44-navigation-marker": f44,
    "f45-treeline-strip": f45, "f46-hill-ridge-far": f46,
    "f47-skyline-strip": f47,
})

# ============================================================
# Remaining TIER B water-edge structures (b04-b08)
# ============================================================
RACK_FRAME="#5A6068"; QUAY_STONE="#9A9184"; QUAY_COPE="#B5AE9E"; QUAY_RING="#3A3A38"
WHARF_BRK="#7A4034"; HOIST="#2E2A26"; WDOOR="#4A3E30"
CRANE_STL="#C4622D"; CRANE_HOUSE="#3A3F44"; PONTOON_DECK="#A89985"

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

MODELS.update({
    "b04-boat-rack-outdoor": b04, "b05-quay-wall-stone": b05,
    "b06-wharf-warehouse": b06, "b07-quay-crane": b07,
    "b08-marina-pontoon-cluster": b08,
})

# ============================================================
# TIER G - additional generic archetypes (issue #229)
# ============================================================
GLASS="#3A4E5A"; MULLION="#8A8E96"; CROWN="#B0B4B8"
DD_STEEL="#5A5F66"; DD_DECK="#B0ACA4"
PIPE="#8A8272"; TRESTLE="#5A6068"
TRAM_CONC="#B0ACA4"; TRAM_MAST="#4A4E52"
FOOT_TIMBER="#8B7355"; FOOT_RAIL="#B8AFA0"
DAM_CONC="#B5B0A6"; DAM_WET="#6E6E68"; DAM_GATE="#3A4048"
LH_TOWER="#F2F2F0"; LH_LANT="#C8102E"; LH_BASE="#5A5F66"
WM_STEEL="#8A9096"; WM_VANE="#C8102E"
PS_CLAD="#7A6E60"; PS_STACK="#B0ACA4"; PS_BAND="#8A4A2E"
OT_CONC="#B5B0A6"; OT_RAIL="#3E4348"
WT_BRK="#8B4A3A"; WT_TANKM="#A89E8C"; WT_ROOF="#3E4A52"
ISLET_SAND="#D8C89E"; ISLET_SCRUB="#5E7A46"; ISLET_RIM="#A89E8E"
PALM_TR="#9A8464"; PALM_FR="#3E6B32"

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

def e15():  # palm tree ~12m
    p=[(cone(350,220,11000,(0,0,0)), PALM_TR)]                 # ringed trunk
    for i in range(9):                                          # radiating drooping fronds
        deg=i*40
        frond=box(5000,140,250,(2500,0,0))                      # frond along +X from crown
        frond=frond.rotate((0,0,0),(0,1,0),28)                  # droop down about +Y axis
        frond=frond.rotate((0,0,0),(0,0,1),deg)                 # fan around the trunk (+Z axis)
        frond=frond.translate((0,0,11000))                      # lift to the crown
        p.append((frond, PALM_FR))
    return "e","H 12000mm (palm)",p


MODELS.update({
    "g01-skyscraper-tower": g01, "g02-bridge-double-decker": g02,
    "g03-bridge-pipeline": g03, "g04-bridge-tram": g04,
    "g05-footbridge-timber": g05, "g06-dam-gravity-concrete": g06,
    "g07-lighthouse-harbour": g07, "g08-windmotor-steel": g08,
    "g09-power-station-stack": g09, "g10-observation-tower": g10,
    "g11-water-tower-masonry": g11, "g12-islet-sandy-scrub": g12,
    "e15-palm": e15,
})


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


MODELS.update({
    "e16-european-beech": e16,
    "e17-horse-chestnut": e17,
    "e18-lime-linden": e18,
    "e19-silver-birch": e19,
    "e20-field-maple": e20,
    "e24-american-sycamore": e24,
    "e27-live-oak": e27,
    "e28-mediterranean-stone-pine": e28,
    "e29-olive": e29,
})

# ============================================================
# #891 §1 — seasonal autumn variants of the deciduous species. Same geometry
# as the summer twin, with the crown repainted in the autumn palette from
# the catalogue table. Ids carry an `-autumn` suffix so the kit gates and
# the manifest treat them as distinct models (schema unchanged).
# ============================================================
PLANE_AUT = "#D6A23A"   # London plane
WIL_AUT   = "#C8B448"   # Weeping willow
POP_AUT   = "#D49238"   # Lombardy poplar
OAK_AUT   = "#B87830"   # English oak
RMAP_AUT  = "#C0362A"   # Red maple (close to MAP_AUT #B83A26)
BIR_AUT   = "#E5C84A"   # White birch
ALD_AUT   = "#9A8A30"   # Alder scrub
BEECH_AUT = "#B4692A"   # European beech
HC_AUT    = "#BE7628"   # Horse chestnut
LIME_AUT  = "#CFA23A"   # Lime / linden
SILB_AUT  = "#E4C744"   # Silver birch
FMAP_AUT  = "#C48C30"   # Field maple
SYCA_AUT  = "#D09032"   # American sycamore

# #891 §1 — e22 is "winter only": bare pendulous twigs replace the willow's
# crown. Twig hue from the catalogue table.
WIL_TWIG = "#9A8A66"


def e22():  # Weeping willow (bare winter) 14m — pendulous bare branches
    p=[_trunk(4200,600,450,WIL_BARK)]  # #1036: match e02
    p.append((ellipsoid(6000,6000,3800,(0,0,7500)), WIL_TWIG))
    p.append((ellipsoid(6800,6800,1600,(0,0,4200)), WIL_TWIG))
    return "e","H 14000mm (weeping willow, bare winter)",p


def e01_autumn():  # London plane 22m (autumn)
    p=[_trunk(11000,450,320,BARK_PLANE)]  # #1036: match e01 trunk height
    p.append((ellipsoid(6500,6500,5000,(0,0,15500)), PLANE_AUT))
    p.append((ellipsoid(4000,4000,3200,(2500,1500,12500)), PLANE_AUT))
    p.append((ellipsoid(4000,4000,3200,(-2500,-1200,13000)), PLANE_AUT))
    return "e","H 22000mm (London plane, autumn)",p


def e02_autumn():  # Weeping willow 14m (autumn)
    p=[_trunk(4200,600,450,WIL_BARK)]  # #1036: match e02
    p.append((ellipsoid(6000,6000,3800,(0,0,7500)), WIL_AUT))
    p.append((ellipsoid(6800,6800,1600,(0,0,4200)), WIL_AUT))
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


MODELS.update({
    "e01-london-plane-autumn":      e01_autumn,
    "e02-weeping-willow-autumn":    e02_autumn,
    "e03-lombardy-poplar-autumn":   e03_autumn,
    "e04-english-oak-autumn":       e04_autumn,
    "e05-red-maple-autumn":         e05_autumn,
    "e06-white-birch-autumn":       e06_autumn,
    "e09-alder-scrub-autumn":       e09_autumn,
    "e16-european-beech-autumn":    e16_autumn,
    "e17-horse-chestnut-autumn":    e17_autumn,
    "e18-lime-linden-autumn":       e18_autumn,
    "e19-silver-birch-autumn":      e19_autumn,
    "e20-field-maple-autumn":       e20_autumn,
    "e24-american-sycamore-autumn": e24_autumn,
    "e22-weeping-willow-bare-winter": e22,
})

# ============================================================
# Landmarks — iconic liveried heroes (issue #229 §3)
# Reuse the bridge archetype forms, built to the real livery.
# ============================================================
BARNES_GRN="#2E5A3E"; BARNES_GOLD="#B8942E"
FREMONT_ORANGE="#E06A1E"; FREMONT_BLUE="#1E4F8A"; FREMONT_CONC="#D8D4CC"
ISABELLA_STONE="#D8CFBC"; ISABELLA_VOUSS="#C8BFA8"; ISABELLA_PARAPET="#E4DCC8"

def l_barnes():  # Barnes Railway Bridge — green with gold detail (Tideway)
    p=[]; L=60000
    p.append((box(L,9000,1400,(0,0,4000)), BARNES_GRN))              # deck girder
    for cx in (-15000,15000):                                        # two bowstring arches
        arch=(cq.Workplane("XZ").moveTo(cx-14000,4700).threePointArc((cx,11000),(cx+14000,4700))
              .threePointArc((cx,10400),(cx-13400,4700)).close().extrude(9200).translate((0,-4600,0)))
        p.append((arch, BARNES_GRN))
        gold=(cq.Workplane("XZ").moveTo(cx-14000,11000).threePointArc((cx,11400),(cx+14000,11000))
              .threePointArc((cx,11200),(cx-13800,11000)).close().extrude(9300).translate((0,-4650,0)))
        p.append((gold, BARNES_GOLD))                                # gold arch trim
    for x in range(-28000,28001,4000):                              # hangers
        p.append((strut((x,0,5400),(x,0,9000),120), BARNES_GRN))
    p.append((box(L,9200,200,(0,0,5500)), BARNES_GOLD))             # gold deck edge
    return "l","Barnes Railway Bridge (60m, green/gold)",p

def l_fremont():  # Fremont Bridge, Seattle — orange & blue double-leaf bascule
    p=[]
    for xo in (-16000,16000):                                       # counterweight/machinery houses
        p.append((box(6000,9000,7000,(xo,0,3500)), FREMONT_CONC))
        p.append((box(6200,9200,1200,(xo,0,7200)), FREMONT_BLUE))
    for s in (-1,1):                                                # two raised leaves meeting mid-air
        leaf=box(14000,8000,600,(s*7000,0,0)).rotate((0,0,0),(0,1,0),s*38).translate((s*10000,0,7000))
        p.append((leaf, FREMONT_ORANGE))
    p.append((box(9000,8200,700,(0,0,4200)), FREMONT_ORANGE))       # fixed centre-ish deck hint
    for yo in (-4200,4200):                                         # blue handrail
        p.append((box(40000,150,700,(0,yo,7700)), FREMONT_BLUE))
    return "l","Fremont Bridge (orange/blue bascule)",p

def l_ponte_isabella():  # Ponte Isabella, Turin — pale ashlar masonry arch
    p=[]; L=70000; D=11000
    body=cq.Workplane("XY").box(L,D,11000).translate((0,0,5500))
    for cx in (-23000,0,23000):
        arch=(cq.Workplane("XZ").moveTo(cx-8000,0).lineTo(cx-8000,4500).threePointArc((cx,12500),(cx+8000,4500)).lineTo(cx+8000,0).close()
              .extrude(D+200).translate((0,(D+200)/2,0)))
        body=body.cut(arch)
    p.append((body, ISABELLA_STONE))
    for cx in (-23000,0,23000):                                     # voussoir rings
        ring=(cq.Workplane("XZ").moveTo(cx-8400,4300).threePointArc((cx,12900),(cx+8400,4300))
              .threePointArc((cx,12100),(cx-7600,4300)).close().extrude(D+280).translate((0,(D+280)/2,0)))
        p.append((ring, ISABELLA_VOUSS))
    parapet = box(L,D,1400,(0,0,11700)).cut(box(L,D-1800,1400,(0,0,11700)))
    p.append((parapet, ISABELLA_PARAPET))
    return "l","Ponte Isabella (70m, pale ashlar)",p


MODELS.update({
    "l-barnes-railway-bridge": l_barnes,
    "l-fremont-bridge": l_fremont,
    "l-ponte-isabella": l_ponte_isabella,
})


# ============================================================
# TIER D-OSM — generic OSM-building kit (#890 FR3)
#
# Six profiles (`residential | commercial | industrial | house |
# apartments | church`) × three size bands (`small | medium | large`) = 18
# GLBs. The renderer swap in the follow-up PR resolves every OSM footprint to
# one of these via `osmBuildingKitKey(tags, height)` and draws it through
# `sceneryMeshPass` instead of extruding the polygon in `buildings.ts`.
#
# Heights target the bands documented in `osmBuildingKit.ts`:
#   small  ≈ 4–7  m
#   medium ≈ 10–16 m
#   large  ≈ 22–30 m   (`church-large` may run taller through the spire)
# The silhouettes are plain, stylised, low-poly stand-ins — a church reads as
# a church at a glance, a church at the small band as a chapel.
# ============================================================

# Tier-D-OSM palette: generic blocks that sit beside the regional heroes
# without competing with them.
OSM_RES_WALL = "#C8B498"; OSM_RES_ROOF = "#4A3F35"; OSM_RES_TRIM = "#F2ECDC"
OSM_COM_WALL = BLOCK_MOD;  OSM_COM_GLAZE = "#2048A8";  OSM_COM_FASCIA = FASCIA_MOD
# #890 FR3 — OSM_COM_GLAZE sits at R≈0.125, G≈0.282, B≈0.659: a distinctive
# blue no other kit material uses, so `sceneryMesh.wgsl` can detect a
# window fragment from the vertex colour alone and apply the #846 FR9
# dusk window glow without re-tagging the GLBs with sentinel UVs.
OSM_IND_WALL = "#9A8A7A"; OSM_IND_ROOF = "#4A4A48"; OSM_IND_ROOF_RIB = "#3A3A38"
OSM_HOUSE_WALL = "#E6DAC0"; OSM_HOUSE_ROOF = "#6E4A34"; OSM_HOUSE_DOOR = "#3E2E22"
OSM_APT_WALL = "#DED8C8"; OSM_APT_BALC = "#A8ADAB"; OSM_APT_JOINT = "#B4AC9E"
OSM_CH_WALL = "#C8BFA8"; OSM_CH_ROOF = "#3E4A52"; OSM_CH_SPIRE = "#4A5A52"
OSM_CH_CROSS = "#D8CFA8"
_GLASS = {GLAZE.upper(), GLAZE_MOD.upper(), OSM_COM_GLAZE.upper()}

# --- residential: brick block with a hip or gable roof ---
def d_osm_residential_small():  # 8 x 7 x 6
    p=[]
    p.append((box(8000,7000,3200,(0,0,1600)), OSM_RES_WALL))
    p.append((gable(8000,7000,3200,6000,0,0,0), OSM_RES_ROOF))
    p.append((box(900,200,2000,(0,3550,1000)), OSM_HOUSE_DOOR))        # front door
    for xo in (-2600, 2600):
        p.append((box(900,80,1200,(xo,3580,2000)), OSM_COM_GLAZE))     # window
    p.append((box(600,600,1200,(-3000,0,6400)), CHIM))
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
    p.append((box(600,600,1400,(-2600,0,5200)), CHIM))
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
    p.append((box(800,800,1800,(-4500,0,9400)), CHIM))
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


MODELS.update({
    "d-osm-residential-small":  d_osm_residential_small,
    "d-osm-residential-medium": d_osm_residential_medium,
    "d-osm-residential-large":  d_osm_residential_large,
    "d-osm-commercial-small":   d_osm_commercial_small,
    "d-osm-commercial-medium":  d_osm_commercial_medium,
    "d-osm-commercial-large":   d_osm_commercial_large,
    "d-osm-industrial-small":   d_osm_industrial_small,
    "d-osm-industrial-medium":  d_osm_industrial_medium,
    "d-osm-industrial-large":   d_osm_industrial_large,
    "d-osm-house-small":        d_osm_house_small,
    "d-osm-house-medium":       d_osm_house_medium,
    "d-osm-house-large":        d_osm_house_large,
    "d-osm-apartments-small":   d_osm_apartments_small,
    "d-osm-apartments-medium":  d_osm_apartments_medium,
    "d-osm-apartments-large":   d_osm_apartments_large,
    "d-osm-church-small":       d_osm_church_small,
    "d-osm-church-medium":      d_osm_church_medium,
    "d-osm-church-large":       d_osm_church_large,
})


# ============================================================
# Tree canopies at LOD0, and the woodland blocks
# ============================================================
# A kit tree's crown was one to three smooth ellipsoids: thousands of
# triangles spent on roundness, and a silhouette like a balloon. At LOD0 the
# same triangles now go on leaf masses: the authored ellipsoid stays as a
# coarse core and clumps stand out of it all over, so the outline is broken
# and the baked occlusion has creases to darken. The engine brings every
# leaf colour to one luminance (`crownColour`), so a lighter or darker green
# would be flattened: clumps differ in hue instead, sunlit ones toward
# yellow and shaded ones toward blue, which survives it.

def _hue(hex_colour, warm):
    """Push a leaf colour toward yellow (warm > 0) or blue (warm < 0)."""
    r, g, b = hx(hex_colour)
    r = r * (1 + 0.9 * warm); b = b * (1 - 1.1 * warm)
    # Still a leaf to the engine: green must lead red and blue by 5 %.
    r = min(r, g / 1.08); b = min(b, g / 1.08)
    return "#%02X%02X%02X" % tuple(max(0, min(255, round(c * 255))) for c in (r, g, b))


def _lump(r, h, centre, n=8, turn=0.0, squash=1.0, small=False):
    """A faceted leaf mass: `n`-sided rings lofted through an ellipse's
    profile, `r` across and `h` tall, standing on `centre`. `small` drops a
    ring, for a mass seen only as a bump on something larger."""
    rings = [(0.0, 0.6), (0.42, 1.0), (1.0, 0.3)] if small else [(0.0, 0.55), (0.3, 1.0), (0.68, 0.82), (1.0, 0.28)]
    wp = cq.Workplane("XY").transformed(rotate=(0, 0, turn))
    last = 0.0
    for i, (z, k) in enumerate(rings):
        if i:
            wp = wp.workplane(offset=(z - last) * h)
        wp = wp.polygon(n, 2 * r * k)
        last = z
    s = wp.loft(ruled=True).val()
    if squash != 1.0:
        from OCP.gp import gp_GTrsf
        from OCP.BRepBuilderAPI import BRepBuilderAPI_GTransform
        gt = gp_GTrsf(); gt.SetValue(2, 2, squash)
        s = cq.Shape(BRepBuilderAPI_GTransform(s.wrapped, gt, True).Shape())
    return s.translate(tuple(centre))


def _lod0_tree(name, parts, hq=False):
    """`hq` is the same tree for the near rung: every mass where LOD0 has it,
    cut finer, with twig clusters between them, so nothing moves at 40 m."""
    import zlib
    rng = random.Random(zlib.crc32(name.encode()) ^ 0x1EAF)
    more = random.Random(zlib.crc32(name.encode()) ^ 0x7A16)
    trunks, crowns = [], []
    for o, colour in parts:
        bb = _bb(o)
        if BARK_HEX_TO_FAMILY.get(colour.upper()) is not None:
            trunks.append((o, colour, bb))
            continue
        dx, dy, dz = bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]
        try:
            fill = to_shape(o).Volume() / (dx * dy * dz)
        except Exception:
            fill = 0
        if min(dx, dy, dz) >= 1200 and 0.2 <= fill <= 0.6:
            crowns.append((o, colour, bb, fill < 0.36))
    if not crowns or not trunks:
        return parts
    # A trunk was tessellated to a tenth of a millimetre: over a thousand
    # triangles, half the tree. Two dozen facets read as round at any range
    # LOD0 is drawn from, and the crown gets the rest.
    for o, colour, bb in trunks:
        if not hq:
            _PART_TOL[id(o)] = (8.0, 0.27)
    leaf, bark, cores = {}, {}, {}
    for o, colour, bb, is_cone in crowns:
        cx, cy, cz = (bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2
        rx, ry, rz = (bb[3] - bb[0]) / 2, (bb[4] - bb[1]) / 2, (bb[5] - bb[2]) / 2
        sunlit, shaded = _hue(colour, 0.16), _hue(colour, -0.14)
        if is_cone:
            # A whorl of boughs round the skirt of each tier of a conifer.
            R = max(rx, ry); H = 2 * rz
            cores[id(o)] = _frustum(R, 0.03 * R, H, (cx, cy, bb[2]), n=16 if hq else 9)
            # The white pine has five tiers: three boughs on each upper whorl hold its count.
            for t, n in ((0.04, 6), (0.4, 3 if name.startswith("e07-") else 4)):
                for k in range(n):
                    a = 2 * math.pi * (k + rng.random() * 0.5) / n
                    rr = R * (1 - t) * 0.86; cr = 0.3 * R * (1 - 0.5 * t)
                    lump = _lump(cr, 0.75 * cr, (cx + rr * math.cos(a), cy + rr * math.sin(a), bb[2] + t * H - 0.1 * cr),
                                 n=9 if hq else 5, turn=rng.uniform(0, 72), small=not hq)
                    leaf.setdefault(shaded if k % 2 else colour, []).append(lump)
            if hq:
                # Shorter boughs between the whorls, and a ring under the tip.
                for t, n in ((0.2, 7), (0.58, 5), (0.76, 3)):
                    for k in range(n):
                        a = 2 * math.pi * (k + more.random() * 0.6) / n
                        rr = R * (1 - t) * 0.84; cr = 0.24 * R * (1 - 0.5 * t)
                        lump = _lump(cr, 0.7 * cr, (cx + rr * math.cos(a), cy + rr * math.sin(a), bb[2] + t * H - 0.1 * cr),
                                     n=7, turn=more.uniform(0, 51), small=True)
                        leaf.setdefault(sunlit if k % 3 == 0 else shaded if k % 3 == 1 else colour, []).append(lump)
            continue
        # A faceted core in the ellipsoid's place, which the clumps stand out of.
        cores[id(o)] = _lump(rx, 2 * rz, (cx, cy, bb[2]), n=14 if hq else 8, turn=rng.uniform(0, 45), squash=ry / rx)
        big = min(rx, ry) > 3000
        # The oak's crown is three ellipsoids: ten clumps each hold its count.
        n = (10 if name.startswith("e04-") else 11) if big else 7
        base = (0.5 if big else 0.56) * min(rx, ry, rz * 1.35)
        golden = math.pi * (3 - math.sqrt(5))
        start = rng.uniform(0, 2 * math.pi)
        for k in range(n):
            # Even over the crown from just under its waist to its top.
            u = -0.38 + 1.3 * (k + 0.5) / n
            u = min(0.92, u)
            a = start + k * golden + rng.uniform(-0.25, 0.25)
            c = math.sqrt(max(0.0, 1 - u * u)); cr = base * rng.uniform(0.82, 1.2)
            centre = (cx + 0.82 * rx * c * math.cos(a), cy + 0.82 * ry * c * math.sin(a), cz + 0.82 * rz * u - 0.45 * cr)
            lump = _lump(cr, 1.25 * cr, centre, n=12 if hq else 7, turn=rng.uniform(0, 51))
            tone = sunlit if u > 0.45 else shaded if u < 0.0 else colour
            leaf.setdefault(tone, []).append(lump)
        if hq:
            # Twig clusters in the gaps between the masses.
            for k in range(2 * n):
                u = more.uniform(-0.4, 0.95); a = more.uniform(0, 2 * math.pi)
                c = math.sqrt(max(0.0, 1 - u * u)); cr = 0.48 * base * more.uniform(0.8, 1.2)
                centre = (cx + 0.95 * rx * c * math.cos(a), cy + 0.95 * ry * c * math.sin(a), cz + 0.95 * rz * u - 0.45 * cr)
                lump = _lump(cr, 1.2 * cr, centre, n=7, turn=more.uniform(0, 51), small=True)
                leaf.setdefault(sunlit if u > 0.45 else shaded if u < 0.0 else colour, []).append(lump)
        # Limbs from the nearest trunk into the crown, seen from underneath.
        to, tc, tb = min(trunks, key=lambda q: math.hypot((q[2][0] + q[2][3]) / 2 - cx, (q[2][1] + q[2][4]) / 2 - cy))
        tx, ty = (tb[0] + tb[3]) / 2, (tb[1] + tb[4]) / 2
        tr = (tb[3] - tb[0]) / 2
        if tr >= 200:
            z0 = min(tb[5] - 300, max(tb[2] + 0.5 * (tb[5] - tb[2]), cz - 1.5 * rz))
            for k in range(2):
                a = rng.uniform(0, 2 * math.pi)
                end = (cx + 0.5 * rx * math.cos(a), cy + 0.5 * ry * math.sin(a), cz - 0.3 * rz)
                v = (end[0] - tx, end[1] - ty, end[2] - z0)
                L = math.sqrt(sum(q * q for q in v))
                if L > 800:
                    bark.setdefault(tc, []).append(_frustum(0.32 * tr, 0.12 * tr, L, (tx, ty, z0), v, n=8 if hq else 5))
    out = [(cores.get(id(o), o), colour) for o, colour in parts]
    for colour, shapes in bark.items():
        out.append((cq.Compound.makeCompound([to_shape(s) for s in shapes]), colour))
    for colour, shapes in leaf.items():
        out.append((cq.Compound.makeCompound(shapes), colour))
    return out


def _lod0_auto(name, tier, parts):
    if tier == "e" and KIT_TREE_BARK.get(name) and "bare-winter" not in name and "woodland-block" not in name:
        return _lod0_tree(name, parts)
    return parts


# --- woodland blocks -----------------------------------------------------
# A wood is too many trees to place one by one. A block is a 48 m square of
# them as ONE model: near the boat (LOD0) sixteen separate trees with
# trunks, and from 120 m (the authored LOD1, `LOD1_MODELS`) the same sixteen
# crowns as one canopy with a dark understorey and no trunks. The crowns
# stand in the same places in both, so a wood breaks into trees as the boat
# comes up to it without anything moving.
WOOD_BLOCK = 48000.0
WOOD_TRUNK_BROAD = "#5A4A3A"; WOOD_TRUNK_CONIFER = "#4A423A"
# Not a leaf colour to the engine (green does not lead red), so it takes the
# trunk's 3.5x gain (`vegetationLook`) and no crown brightness: authored this
# near black, it draws as the shade under a canopy.
WOOD_SHADE = "#060604"
# #1185 FR2 — flat colours in a tier-e tree that are wood, not leaf.
KIT_WOOD_HEX = {WOOD_TRUNK_BROAD, WOOD_TRUNK_CONIFER, WOOD_SHADE}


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


MODELS.update({"e30-woodland-block-broadleaved": e30, "e31-woodland-block-coniferous": e31})
# Models whose LOD1 is authored (`--lod lod1`) rather than simplified from LOD0.
LOD1_MODELS = {"e30-woodland-block-broadleaved": e30_far, "e31-woodland-block-coniferous": e31_far}


if __name__ == "__main__":
    ok=fail=0
    for name, fn in (LOD1_MODELS if LOD == "lod1" else MODELS).items():
        if ONLY and name not in ONLY:
            continue
        try:
            tier, dims, parts = fn()
        except Exception as e:
            print(f"\n{name}\n  BUILD FN FAILED: {e}"); traceback.print_exc(); fail+=1; continue
        if build(name, tier, dims, parts):
            ok+=1
        else:
            fail+=1
    print(f"\n{'='*64}\nDone: {ok} ok, {fail} failed\n{OUTPUT_DIR}")
