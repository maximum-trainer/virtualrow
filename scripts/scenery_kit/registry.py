"""Model id to builder, in the order the original single-file script built them.

The order is kept because some builders draw from the shared `random` state.

Split out of `scripts/build_scenery.py` (#1141 FR2); statements are verbatim."""
import cadquery as cq  # noqa: F401
import sys, os, math, traceback, tempfile, random  # noqa: F401,E401
from pathlib import Path  # noqa: F401
import numpy as np  # noqa: F401
import json as _json  # noqa: F401
import struct as _struct  # noqa: F401

from .tier_w import (  # noqa: F401
    w01,
    w02,
    w03,
    w04,
    w05,
    w06,
    w07,
    w08,
    w09,
    w10,
    w11,
    w12,
    w13,
)
from .tier_a import (  # noqa: F401
    a01,
    a02,
    a03,
    a04,
    a05,
    a06,
    a07,
    a08,
    a09,
    a10,
    a11,
    a12,
    a13,
    a14,
)
from .tier_b import (  # noqa: F401
    b01,
    b02,
    b03,
    b04,
    b05,
    b06,
    b07,
    b08,
)
from .tier_c import (  # noqa: F401
    c01,
    c02,
    c03,
    c04,
    c05,
    c06,
    c07,
    c08,
    c09,
    c10,
)
from .tier_f import (  # noqa: F401
    f01,
    f02,
    f03,
    f04,
    f05,
    f06,
    f07,
    f08,
    f09,
    f10,
    f11,
    f12,
    f13,
    f14,
    f15,
    f16,
    f17,
    f18,
    f19,
    f20,
    f21,
    f22,
    f23,
    f24,
    f25,
    f26,
    f27,
    f28,
    f29,
    f30,
    f31,
    f32,
    f33,
    f34,
    f35,
    f36,
    f37,
    f38,
    f39,
    f40,
    f41,
    f42,
    f43,
    f44,
    f45,
    f46,
    f47,
    f48,
    f49,
    f50,
)
from .tier_d import (  # noqa: F401
    d_ce_01,
    d_ce_02,
    d_ce_03,
    d_ce_04,
    d_gb_01,
    d_gb_02,
    d_gb_03,
    d_gb_04,
    d_gb_05,
    d_gb_06,
    d_gb_07,
    d_it_01,
    d_it_02,
    d_it_03,
    d_it_04,
    d_nl_01,
    d_nl_02,
    d_nl_03,
    d_nl_04,
    d_nl_05,
    d_nl_06,
    d_us_01,
    d_us_02,
    d_us_03,
    d_us_04,
    d_us_05,
    d_us_06,
    d_us_07,
)
from .tier_e import (  # noqa: F401
    e01,
    e01_autumn,
    e02,
    e02_autumn,
    e03,
    e03_autumn,
    e04,
    e04_autumn,
    e05,
    e05_autumn,
    e06,
    e06_autumn,
    e07,
    e08,
    e09,
    e09_autumn,
    e10,
    e11,
    e12,
    e13,
    e14,
    e15,
    e16,
    e16_autumn,
    e17,
    e17_autumn,
    e18,
    e18_autumn,
    e19,
    e19_autumn,
    e20,
    e20_autumn,
    e22,
    e24,
    e24_autumn,
    e27,
    e32,
    e34,
    e35,
    e36,
    e33,
    e37,
    e38,
    e28,
    e29,
    e30,
    e30_far,
    e31,
    e31_far,
)
from .tier_g import (  # noqa: F401
    g01,
    g02,
    g03,
    g04,
    g05,
    g06,
    g07,
    g08,
    g09,
    g10,
    g11,
    g12,
    g13,
    g14,
)
from .tier_l import (  # noqa: F401
    l_barnes,
    l_fremont,
    l_ponte_isabella,
)
from .tier_d_osm import (  # noqa: F401
    d_osm_apartments_large,
    d_osm_apartments_medium,
    d_osm_apartments_small,
    d_osm_church_large,
    d_osm_church_medium,
    d_osm_church_small,
    d_osm_commercial_large,
    d_osm_commercial_medium,
    d_osm_commercial_small,
    d_osm_house_large,
    d_osm_house_medium,
    d_osm_house_small,
    d_osm_industrial_large,
    d_osm_industrial_medium,
    d_osm_industrial_small,
    d_osm_residential_large,
    d_osm_residential_medium,
    d_osm_residential_small,
)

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

MODELS.update({
    "c03-bridge-truss-steel": c03, "c04-bridge-rail-girder": c04,
    "c05-bridge-bascule": c05, "c06-bridge-foot-suspension": c06,
    "c07-bridge-dutch-lift": c07, "c08-bridge-cantilever": c08,
    "c09-bridge-suspension-road": c09, "c10-bridge-cable-stayed": c10,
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
    "f48-grass-margin": f48,
    "f49-grassy-berm": f49,
    "f50-townscape-strip": f50,
})

MODELS.update({
    "b04-boat-rack-outdoor": b04, "b05-quay-wall-stone": b05,
    "b06-wharf-warehouse": b06, "b07-quay-crane": b07,
    "b08-marina-pontoon-cluster": b08,
})

MODELS.update({
    "g01-skyscraper-tower": g01, "g02-bridge-double-decker": g02,
    "g03-bridge-pipeline": g03, "g04-bridge-tram": g04,
    "g05-footbridge-timber": g05, "g06-dam-gravity-concrete": g06,
    "g07-lighthouse-harbour": g07, "g08-windmotor-steel": g08,
    "g09-power-station-stack": g09, "g10-observation-tower": g10,
    "g11-water-tower-masonry": g11, "g12-islet-sandy-scrub": g12,
    "g13-industrial-chimney": g13, "g14-radio-mast": g14,
    "e15-palm": e15,
})

MODELS.update({
    "e16-european-beech": e16,
    "e17-horse-chestnut": e17,
    "e18-lime-linden": e18,
    "e19-silver-birch": e19,
    "e20-field-maple": e20,
    "e24-american-sycamore": e24,
    "e27-live-oak": e27,
    "e32-rain-tree": e32,
    "e34-river-red-gum": e34,
    "e35-japanese-zelkova": e35,
    "e36-umbrella-thorn": e36,
    "e33-douglas-fir": e33,
    "e37-norway-spruce": e37,
    "e38-bald-cypress": e38,
    "e28-mediterranean-stone-pine": e28,
    "e29-olive": e29,
})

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

MODELS.update({
    "l-barnes-railway-bridge": l_barnes,
    "l-fremont-bridge": l_fremont,
    "l-ponte-isabella": l_ponte_isabella,
})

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

MODELS.update({"e30-woodland-block-broadleaved": e30, "e31-woodland-block-coniferous": e31})

# #1146 RV-27 — wildlife and the bank-side figure parts.
MODELS.update({
    "w01-mallard-duck": w01,
    "w02-mute-swan": w02,
    "w03-figure-torso-walker": w03,
    "w04-figure-torso-rower": w04,
    "w05-figure-torso-cyclist": w05,
    "w06-figure-head": w06,
    "w07-figure-arm": w07,
    "w08-figure-thigh": w08,
    "w09-figure-shin": w09,
    "w10-bicycle": w10,
    "w11-scull-carried": w11,
    "w12-figure-torso-coach": w12,
    "w13-megaphone": w13,
})

# Models whose LOD1 is authored (`--lod lod1`) rather than simplified from LOD0.
LOD1_MODELS = {"e30-woodland-block-broadleaved": e30_far, "e31-woodland-block-coniferous": e31_far}

# #1323 — the approach ramps that join a bridge deck to the land.
from .tier_c_ramps import (  # noqa: E402
    c20,
    c21,
    c22,
    c23,
    c24,
    c25,
    c26,
)

MODELS.update({
    "c20-ramp-road": c20, "c21-ramp-rail": c21, "c22-ramp-foot": c22,
    "c23-ramp-steps": c23, "c24-ramp-pier": c24, "c25-ramp-abutment": c25,
    "c26-ramp-embankment": c26,
})

# Hand-measured real-world landmarks that replace a generated tier-r model.
from .tier_r import (  # noqa: E402
    dunster_house,
    harvard_house_153,
    newell_boathouse,
    krugkoppel_bridge,
    vysehrad_railway_bridge,
    alster_brick_arch_bridge,
    route_9_arch_bridge,
    i290_lake_bridge,
    charles_brick_arch_bridge,
    regatta_point_finish_tower,
    seekonk_riprap_bank,
    basalt_riprap_canal_bank,
    canal_towpath_stone_wall,
    kelly_drive_stone_wall,
    charles_granite_seawall_125,
    alster_brick_quay_lawn,
    vah_stone_revetment,
    canal_riprap_revetment,
    aarlanderveen_polder_mill,
    white_alster_villa_123,
    white_alster_villa_124,
    saratoga_monument,
    vysehrad_basilica_on_rock,
    harvard_house_bell_tower_125,
    harvard_house_tower_166,
    fish_creek_rowing_boathouse,
    seekonk_boat_club_boathouse,
    narragansett_boat_club_106,
    narragansett_boat_club_109,
    donahue_rowing_center_115,
    donahue_rowing_center_117,
    thyro_boathouse_146,
    thyro_boathouse_149,
    thyro_boathouse_vlot_150,
    sra_fish_creek_boathouse,
    weeks_footbridge,
    weeks_footbridge_166,
)

MODELS.update({
    "r-142-dunster-house-tower": dunster_house,
    "r-153-harvard-house-tower": harvard_house_153,
    "r-153-newell-boathouse": newell_boathouse,
    "r-123-krugkoppel-bridge": krugkoppel_bridge,
    "r-14-vysehrad-railway-bridge": vysehrad_railway_bridge,
    "r-124-alster-brick-arch-bridge": alster_brick_arch_bridge,
    "r-1-route-9-arch-bridge": route_9_arch_bridge,
    "r-116-i290-lake-bridge": i290_lake_bridge,
    "r-125-charles-brick-arch-bridge": charles_brick_arch_bridge,
    "r-116-regatta-point-finish-tower": regatta_point_finish_tower,
    "r-109-seekonk-riprap-bank": seekonk_riprap_bank,
    "r-170-basalt-riprap-canal-bank": basalt_riprap_canal_bank,
    "r-15-canal-towpath-stone-wall": canal_towpath_stone_wall,
    "r-107-kelly-drive-stone-wall": kelly_drive_stone_wall,
    "r-125-charles-granite-seawall": charles_granite_seawall_125,
    "r-123-alster-brick-quay-lawn": alster_brick_quay_lawn,
    "r-17-vah-stone-revetment": vah_stone_revetment,
    "r-149-canal-riprap-revetment": canal_riprap_revetment,
    "r-140-aarlanderveen-polder-mill": aarlanderveen_polder_mill,
    "r-123-white-alster-villa": white_alster_villa_123,
    "r-124-white-alster-villa": white_alster_villa_124,
    "r-143-saratoga-monument": saratoga_monument,
    "r-14-vysehrad-basilica-on-rock": vysehrad_basilica_on_rock,
    "r-125-harvard-house-bell-tower": harvard_house_bell_tower_125,
    "r-166-harvard-house-tower": harvard_house_tower_166,
    "r-102-fish-creek-rowing-boathouse": fish_creek_rowing_boathouse,
    "r-104-seekonk-boat-club-boathouse": seekonk_boat_club_boathouse,
    "r-106-narragansett-boat-club": narragansett_boat_club_106,
    "r-109-narragansett-boat-club": narragansett_boat_club_109,
    "r-115-donahue-rowing-center": donahue_rowing_center_115,
    "r-117-donahue-rowing-center": donahue_rowing_center_117,
    "r-146-thyro-boathouse": thyro_boathouse_146,
    "r-149-thyro-boathouse": thyro_boathouse_149,
    "r-150-thyro-boathouse-vlot": thyro_boathouse_vlot_150,
    "r-168-sra-fish-creek-boathouse": sra_fish_creek_boathouse,
    "r-142-weeks-footbridge": weeks_footbridge,
    "r-166-weeks-footbridge": weeks_footbridge_166,
})
# Its LOD1 is authored: the simplifier declines it, and past 120 m the
# balusters shimmer, so the far rung draws the parapet as a screen.
LOD1_MODELS.update({
    "r-142-weeks-footbridge": weeks_footbridge,
    "r-166-weeks-footbridge": weeks_footbridge_166,
})

# `osm-terraces` — two and three of a kit building side by side, built only
# with SCENERY_TERRACE=1 (scripts/scenery_kit/tier_d_osm.py).
from .tier_d_osm import TERRACE_MODELS  # noqa: E402
MODELS.update(TERRACE_MODELS)

# `regional-roofs` — the roof-form variants of the two commonest homes
# (scripts/scenery_kit/tier_d_osm.py, src/lib/scenery/regionalRoofs.ts).
from .tier_d_osm import (  # noqa: E402
    d_osm_house_small_hip,
    d_osm_house_small_low,
    d_osm_house_small_steep,
    d_osm_house_small_gambrel,
    d_osm_residential_small_hip,
    d_osm_residential_small_low,
    d_osm_residential_small_steep,
    d_osm_residential_small_gambrel,
)
MODELS.update({
    "d-osm-house-small-hip": d_osm_house_small_hip,
    "d-osm-house-small-low": d_osm_house_small_low,
    "d-osm-house-small-steep": d_osm_house_small_steep,
    "d-osm-house-small-gambrel": d_osm_house_small_gambrel,
    "d-osm-residential-small-hip": d_osm_residential_small_hip,
    "d-osm-residential-small-low": d_osm_residential_small_low,
    "d-osm-residential-small-steep": d_osm_residential_small_steep,
    "d-osm-residential-small-gambrel": d_osm_residential_small_gambrel,
})

# `regional-roofs` — the three-storey block's regional roofs.
from .tier_d_osm import (  # noqa: E402
    d_osm_residential_medium_gable,
    d_osm_residential_medium_flat,
    d_osm_residential_medium_mansard,
)
MODELS.update({
    "d-osm-residential-medium-gable": d_osm_residential_medium_gable,
    "d-osm-residential-medium-flat": d_osm_residential_medium_flat,
    "d-osm-residential-medium-mansard": d_osm_residential_medium_mansard,
})

# `regional-roofs` — homes with a front veranda (the American South, Australia).
from .tier_d_osm import (  # noqa: E402
    d_osm_house_small_veranda,
    d_osm_residential_small_veranda,
)
MODELS.update({
    "d-osm-house-small-veranda": d_osm_house_small_veranda,
    "d-osm-residential-small-veranda": d_osm_residential_small_veranda,
})

# `regional-reeds` — the waterline fringe by climate (src/lib/scenery/regionalReeds.ts).
from .tier_f import (  # noqa: E402
    f03_cane,
    f03_cattail,
    f03_papyrus,
    f03_tussock,
)
MODELS.update({
    "f03-bank-reed-margin-cane": f03_cane,
    "f03-bank-reed-margin-cattail": f03_cattail,
    "f03-bank-reed-margin-papyrus": f03_papyrus,
    "f03-bank-reed-margin-tussock": f03_tussock,
})
