"""Every named colour of the kit, and the colour sets derived from them.

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401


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

STEEL = "#5A6068"; GALV = "#C8CCC8"; RUBBER = "#1A1A1A"; ASPHALT = "#3E4044"

DOOR_DK = "#3A3027"; BRASS = "#C9A227"; CONC_DK = "#9A968E"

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
# Rain tree (e32): glossy dark tropical canopy, grey-brown furrowed bark.
RAIN_BARK="#5C5046"; RAIN_FOL="#3E6A2A"
# River red gum (e34): Australia's riverbank eucalypt: smooth pale cream-grey
# bark, sparse grey-green (glaucous) leaves.
GUM_BARK="#C2B8A6"; GUM_FOL="#62704E"
# Japanese zelkova (e35): East Asia's riverside and avenue tree: smooth grey
# bark, fresh mid-green leaves on a vase of upswept limbs.
ZEL_BARK="#8A8478"; ZEL_FOL="#4F7A34"
# Umbrella thorn (e36): southern Africa's flat-topped acacia: dark fissured
# bark, a thin olive-green canopy.
ACA_BARK="#4E4038"; ACA_FOL="#5E7438"
# Douglas fir (e33): the Pacific Northwest's riverbank conifer: dark
# blue-green needles, thick red-brown furrowed bark.
DGF_BARK="#6A4A38"; DGF_NDL="#2F4F2C"
# Norway spruce (e37): the conifer of Scandinavia's and central Europe's
# lakes and hill rivers: grey-brown scaly bark, near-black green needles.
SPR_BARK="#5C4636"; SPR_NDL="#2B4A2A"
# Bald cypress (e38): the US South's river and bayou tree: fibrous
# red-brown bark, a light feathery yellow-green crown.
BCY_BARK="#7A5E4A"; BCY_FOL="#5E7A3A"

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

# ============================================================
# Remaining TIER B water-edge structures (b04-b08)
# ============================================================
RACK_FRAME="#5A6068"; QUAY_STONE="#9A9184"; QUAY_COPE="#B5AE9E"; QUAY_RING="#3A3A38"

WHARF_BRK="#7A4034"; HOIST="#2E2A26"; WDOOR="#4A3E30"

CRANE_STL="#C4622D"; CRANE_HOUSE="#3A3F44"; PONTOON_DECK="#A89985"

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

# ============================================================
# Landmarks — iconic liveried heroes (issue #229 §3)
# Reuse the bridge archetype forms, built to the real livery.
# ============================================================
BARNES_GRN="#2E5A3E"; BARNES_GOLD="#B8942E"

FREMONT_ORANGE="#E06A1E"; FREMONT_BLUE="#1E4F8A"; FREMONT_CONC="#D8D4CC"

ISABELLA_STONE="#D8CFBC"; ISABELLA_VOUSS="#C8BFA8"; ISABELLA_PARAPET="#E4DCC8"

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

# `roof-gardens`: the terrace shrubs, the one leaf in the generic blocks.
OSM_PLANT = "#4E6B34"

_GLASS = {GLAZE.upper(), GLAZE_MOD.upper(), OSM_COM_GLAZE.upper()}

WOOD_TRUNK_BROAD = "#5A4A3A"; WOOD_TRUNK_CONIFER = "#4A423A"

# Not a leaf colour to the engine (green does not lead red), so it takes the
# trunk's 3.5x gain (`vegetationLook`) and no crown brightness: authored this
# near black, it draws as the shade under a canopy.
WOOD_SHADE = "#060604"

# #1185 FR2 — flat colours in a tier-e tree that are wood, not leaf.
KIT_WOOD_HEX = {WOOD_TRUNK_BROAD, WOOD_TRUNK_CONIFER, WOOD_SHADE}

# Weeks Footbridge (tier-r, measured 12-13): Harvard red-brown brick, pale
# Indiana limestone trim, granite obelisks, black lamp posts with white
# globes. All but the brick are the `srgbHex` of an existing tier-r swatch in
# palette.json (the exporter linearises), so the ≤24-colour snap leaves them
# be; the brick is darker and redder than any swatch (the laptop render of the
# nearest one read salmon against the photos' #7a4a40).
WEEKS_BRICK = "#956256"
WEEKS_LIMESTONE = "#CCC7BE"
WEEKS_STAIN = "#585149"
WEEKS_GRANITE = "#A29F9B"
WEEKS_IRON = "#585149"
WEEKS_GLOBE = "#F8F7F3"
# Dunster House (r-142): tier R holds 24 colours, so every one is a swatch it
# already has: Harvard brick as on Weeks, limestone trim, white paint, slate.
DUN_BRICK = "#956256"; DUN_STONE = "#CCC7BE"; DUN_WHITE = "#F8F7F3"
DUN_SLATE = "#838991"; DUN_GLASS = "#71838D"; DUN_DARK = "#585149"
DUN_GOLD = "#C3B39C"
