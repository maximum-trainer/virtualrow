"""Shared geometry, tessellation, PNG render, GLB/STEP export and the HQ near-rung detail.

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .config import (  # noqa: F401
    AO_SAMPLES,
    BAKE_AO,
    CAD_OUTPUT_DIR,
    GLB_SUFFIX,
    HQ,
    KIT_SCHEMA_VERSION,
    LOD,
    OUTPUT_DIR,
    RENDERS_DIR,
    TESSELLATION_ANGULAR_TOLERANCE,
    TESSELLATION_TOLERANCE,
    hx,
    to_shape,
)
from .palette import (  # noqa: F401
    ALGAE,
    ALGAE2,
    ASPHALT,
    BALC,
    BAY_DK,
    BRASS,
    BR_RAIL,
    BUOY_RED,
    BUOY_YEL,
    CLEAT,
    CONCRETE,
    CONC_DK,
    DECK_TIMB,
    DIGITS,
    DOOR_DK,
    ENGINE,
    FASCIA_MOD,
    FLAG_RED,
    FLOAT_DK,
    FRAME_CREAM,
    GALV,
    GAZ_PLINTH,
    GAZ_POST,
    GLAZE,
    GLAZE_MOD,
    HULL_TRIM,
    HULL_WHITE,
    KIT_WOOD_HEX,
    OSM_COM_GLAZE,
    PARAPET,
    PILE,
    POST_GREY,
    POST_PALE,
    RAIL_DARK,
    RAIL_PALE,
    RENDER_UK,
    ROOF_NE,
    ROOF_SLATE,
    RUBBER,
    STEEL,
    TIMBER,
    TIMBER_UK,
    VOUSS,
    WETBAND,
    WHITE,
    _GLASS,
)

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
    "#5C5046": "deciduous",  # RAIN_BARK (e32)
    "#C2B8A6": "deciduous",  # GUM_BARK (e34)
    "#8A8478": "deciduous",  # ZEL_BARK (e35)
    "#4E4038": "deciduous",  # ACA_BARK (e36)
    "#6A4A38": "coniferous", # DGF_BARK (e33)
    "#5C4636": "coniferous", # SPR_BARK (e37)
    "#7A5E4A": "coniferous", # BCY_BARK (e38)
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
    "e32-rain-tree": "deciduous",
    "e34-river-red-gum": "deciduous",
    "e35-japanese-zelkova": "deciduous",
    "e36-umbrella-thorn": "deciduous",
    "e33-douglas-fir": "coniferous",
    "e37-norway-spruce": "coniferous",
    "e38-bald-cypress": "coniferous",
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
# Shaded smooth where two faces meet at less than this, degrees, and creased
# where they meet at more: worn stone, not folded card.
CREASED = {"f55-rock-face": 48, "f57-broken-rock": 42, "f58-rock-face-gullied": 48, "f59-rock-face-ledged": 48}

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
        if name in CREASED:
            # Linear, as `Assembly.export()` writes the rest of the kit.
            r, g, b = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, b))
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
        if name in CREASED:
            m = trimesh.graph.smooth_shade(trimesh.Trimesh(vertices=verts, faces=faces, process=True), angle=math.radians(CREASED[name]))
            verts, faces = np.asarray(m.vertices), np.asarray(m.faces)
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
        if has_bark_part or name in MERGED_FLAT or name in CREASED:
            export_textured_tree(parts, name, tier, bark_family)
        else:
            export_all(parts, name, tier)
        return True
    except Exception as e:
        print(f"  FAILED: {e}")
        traceback.print_exc()
        return False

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
# `_GLASS` itself lives in `palette.py`, built from the glazing colours.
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

def _bare_wall_windows(parts, boxes, put):
    """Windows on the walls a recipe left bare: storeys of about 3.1 m, bays
    of about 2.6 m, on every box face tall and wide enough that no other part
    covers. `put(ww, wh, wx, wy, zc, normal, sign, count)` draws one."""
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
                    put(ww, wh, wx, wy, zc, normal, sign, count)
                    count += 1
    return count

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
    _bare_wall_windows(parts, boxes, lambda ww, wh, wx, wy, zc, normal, sign, count: _window(
        x, glass, frame, ww, wh, wx, wy, zc, normal=normal, bars=count < 400, sign=sign))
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

def _slip_z(y):
    return 1000 - (y + 4000) * 0.125

def _slip_strip(y0, y1, lift, thick, width, cx=0):
    """A strip lying on the slipway slope between y0 and y1, `lift` above it."""
    return (cq.Workplane("YZ")
            .polyline([(y0, _slip_z(y0) + lift), (y0, _slip_z(y0) + lift + thick),
                       (y1, _slip_z(y1) + lift + thick), (y1, _slip_z(y1) + lift)]).close()
            .extrude(width).val().translate((cx - width / 2, 0, 0)))

def _fused(shapes):
    # One solid per colour, so the GLB carries one primitive per material
    # rather than one per box (a compound exports each solid on its own).
    return shapes[0].fuse(*shapes[1:]).clean() if len(shapes) > 1 else shapes[0]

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

def _lod0_fenestrate(name, parts):
    """Glass on a hand-authored building's bare walls at LOD0.

    The tier-D heroes drew their windows only in the HQ rung, so the LOD0
    the renderer draws everywhere else was a windowless box (Hamburg's
    riverside villa). This lays the same bays as `_hq_fenestrate` but only
    the panes, in the window sentinel blue: the shader draws frames, bars,
    sills and surrounds on it (`window-detail`, `window-surrounds`), so a
    window costs one box.
    """
    boxes = [_bb(o) for o, _ in parts]
    x = _Extra()
    def put(ww, wh, wx, wy, zc, normal, sign, count):
        if count >= 600:
            return
        # One flat pane 20 mm proud of the wall, wound to face out: two
        # triangles, where a box would spend twelve on faces never seen.
        out = sign * 20
        if normal == "y":
            pts = [(wx - ww / 2, wy + out, zc - wh / 2), (wx + ww / 2, wy + out, zc - wh / 2),
                   (wx + ww / 2, wy + out, zc + wh / 2), (wx - ww / 2, wy + out, zc + wh / 2)]
            facing = -1
        else:
            pts = [(wx + out, wy - ww / 2, zc - wh / 2), (wx + out, wy + ww / 2, zc - wh / 2),
                   (wx + out, wy + ww / 2, zc + wh / 2), (wx + out, wy - ww / 2, zc + wh / 2)]
            facing = 1
        if facing != sign:
            pts.reverse()
        x.add(OSM_COM_GLAZE, cq.Face.makeFromWires(cq.Wire.makePolygon([cq.Vector(*q) for q in pts], close=True)))
    _bare_wall_windows(parts, boxes, put)
    return parts + x.parts()

def _lod0_auto(name, tier, parts):
    if tier == "e" and KIT_TREE_BARK.get(name) and "bare-winter" not in name and "woodland-block" not in name:
        return _lod0_tree(name, parts)
    if tier == "d" and name not in _NO_WINDOWS:
        return _lod0_fenestrate(name, parts)
    return parts
