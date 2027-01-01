# Art direction (#1132)

_Decision record and palette sheet for VirtualRow's 3D scene. Owned by the
engine rebuild (#542 lineage); cross-linked from `agents.md` and the review
artifact at <https://claude.ai/artifact/DXqQoWX7gB8ua3WW1Sm3bw>._

## Decision

VirtualRow renders in **option B — grounded-natural**. The scene is a
plausibly real rowing venue: physically-shaded water (already shipped),
sky-dome driven by condition presets, kit scenery authored as GLBs through
`scripts/build_scenery.py` and the llm-cad pipeline, and a crew with
anatomy-grade meshes. The three visual languages the review called out
(cartoon lollipop trees over tone-mapped water, under an HD crew) are
reconciled by bringing the scenery kit up to the water and crew's level
rather than dropping water and crew to the kit's level.

Option A (stylised-premium, flat-shaded) was the review's recommendation
for quality-per-millisecond. It was not chosen because the rower is the
first-person anchor of the simulation; a stylised world around a realistic
rower reads as the toy-around-simulation gap the review names. Grounded-
natural keeps the rower natural and demands that the scenery catch up.

### Scope of option B here

The issue text names "photogrammetry-class foliage and height-mapped
terrain" under option B. In this issue's cut:

- **In:** one authored palette per biome, PBR roughness/metalness rules,
  consistent ΔE 3 conformance across every GLB, hills sky-dome cleanup, and
  crew/boat material pass.
- **Out:** real height-mapped terrain (that is #762's work; this issue
  assumes flat strips) and new photogrammetry-grade foliage GLBs (that is
  content work on top of the llm-cad kit, not a palette pass).

Follow-on work (tracked separately, not blockers for #1132) picks up the
photogrammetry-grade foliage once #762 lands height-mapped ground: a
palette-grounded foliage kit over flat strips still reads as a toy set.

## Guide

### Palette per biome

The single source of truth is
[`public/assets/scenery/palette.json`](../public/assets/scenery/palette.json),
regenerated from the kit GLBs with `node scripts/cluster-scenery-palette.mjs`.
Each biome's swatches are a ΔE 3 cover of every authored `baseColorFactor`
across its GLBs; the conformance lint (`paletteConformance.test.ts`) fails
if a kit material drifts past ΔE 3 of its nearest swatch.

**≤24 swatches per biome is a hard gate** (maintainer, 2026-12-12) for every
biome except tier-e. `scripts/snap-scenery-palette.mjs` (run by
`npm run build:assets`, before the palette is re-clustered) merges a
biome's nearest colours, keeping the more-used one, until 24 or fewer
remain, and rewrites each material to its swatch. The lint fails if any
biome but tier-e goes past 24. Counts after the first snap:

| Biome | Role | Materials | Swatches | Largest shift (ΔE) |
|---|---|---:|---:|---:|
| `boat` | Shell, oars, rigger, decals | 91 | 18 | — |
| `tier-a` | Course furniture (buoys, docks, finish tower) | 126 | 24 | 6.0 |
| `tier-b` | Boathouses and quays | 83 | 24 | 4.1 |
| `tier-c` | Bridges and crossings | 55 | 22 | — |
| `tier-d` | Authored urban buildings | 241 | 24 | 14.4 |
| `tier-d-osm` | OSM-sourced buildings | 197 | 23 | — |
| `tier-e` | Vegetation (trees, shrubs, reeds) | 483 | 94 | capped by role ✦ |
| `tier-f` | Distant landscape (hills, rocks, banks) | 239 | 24 | 14.8 |
| `tier-g` | Towers, chimneys, masts | 91 | 21 | — |
| `tier-l` | Fleet decals, lane markers | 18 | 8 | — |
| `tier-m` | Mountains | 54 | 21 | — |
| `tier-r` | Route-specific landmarks | 1534 | 24 | 6.3 |
| `tier-s` | Parked cars, street lamps, road signs, fingerpost, garden terraces | 206 | 23 | — |
| `tier-w` | Waterside furniture | 48 | 19 | — |

✦ Tier-e keeps its per-species leaf and bark colours, which the
`vegetationPalette.ts` (#847) seasonal rules and #1185's season pass bring
to one display-referred brightness. It is capped by **role** instead: every
tree material is tagged `leaf:`, `bark:` or `trunk:` (`tag-leaf-materials.mjs`),
and the only untagged tier-e kits are the ground covers (reeds, mown grass,
leaf litter). The lint checks both.

### Material rules

The grounded-natural look is a PBR scene, so every GLB complies with:

- **Metalness is binary.** 0 for stone, brick, wood, fabric, paint and
  foliage; 1 for steel, aluminium, brass, chrome. No fractional metals.
  The kit used to omit `metallicFactor`, which glTF reads as 1.0 (metal);
  the snap step now writes an explicit 0 on every scenery material (the
  kit authors no metals) and the lint keeps it binary. The engine's
  scenery pass does not read metalness or roughness today, so this is
  file hygiene for any future PBR path, not a visible change.
- **Roughness is in [0.4, 1.0] for all dielectrics.** The engine's
  tone-mapped specular highlights read as plastic below 0.3; polished
  surfaces (glass, varnished wood) use 0.4–0.6, matte surfaces 0.8–1.0.
  Metals use 0.2–0.5.
- **No procedural halftone or dot texture on terrain or hills.** The lint
  fails if any tier-f GLB carries a base-colour texture, wherever it is
  served from (`scenery/tier-f/` or a flag's `backdrop/` folder). The one
  exception is a leaf card — a `leaf:` part drawn through the card atlas,
  as the graduated `treeline-cards` tree lines do: foliage, not a pattern on
  the ground. The sky
  dome's horizon stays a smooth vertical gradient driven by the condition
  preset; distant hills draw from `tier-f` GLB or `tier-m` kits, not from a
  patterned shader fallback. (The retained exceptions are the geographic
  strips called out in `agents.md` §3.)
- **No outline pass.** Grounded-natural reads from material and shading,
  not from inked silhouettes. A tier-e tree's rim light (#847 FR10) is a
  soft lift, not a stroke.
- **A model keeps its biome's rules in any folder.** Kit models served
  from outside `scenery/` — the flag-gated variants under `backdrop/`, the
  building sets under `buildings/`, the card trees under `flora/tree-cards/`
  — are held to the palette, metalness and roughness rules of the biome
  their kit id names (`f46-…` is tier-f). Tree parts (`leaf:` / `bark:` /
  `trunk:`) keep their colours by role there, as tier-e's do.
  `scripts/snap-scenery-palette.mjs` snaps them; `paletteConformance.test.ts`
  holds them to it.
- **Ambient occlusion is baked.** `scripts/bake-scenery-ao.mjs` writes
  vertex-colour AO into every GLB. No runtime SSAO on tier basic..medium;
  SSAO stays extra-high only.

### Crew and boat

- With `puppet-rower` the crew is stylised, never realistic: a person
  in one of nine flat skin tones with a painted face (the default), or, for fun,
  the same figure as a puppet carved from one of eight woods, with a ball at each
  joint. Neutral, female or male. Grain, gouge marks and weave are procedural and fade with
  distance. The coach and their launch follow the same rules and wear the
  blades' colour.
- The first crews' materials use the vegetationPalette.ts shading idiom only for their
  outfit textiles. Skin uses the HD rower's authored PBR; no flat kit
  colours for human skin.
- Boat materials sit in the `boat` palette (15 swatches today, all within
  the ≤24 cap): hull (fibreglass white/black, carbon dark), deck (grey,
  wood), rigger (aluminium, carbon), oar (shaft, blade, grip).

### Buildings and bridges (#1194)

- Kit buildings (`tier-d-osm`) and masonry or concrete bridges (`c01`, `c02`,
  `c04`) wear the #846 photographic materials (brick, stone, render, timber,
  concrete, glass, corrugated; tile, slate, membrane and metal roofs) as
  world-space detail on their own kit colour (maintainer, 12-12: a tiled texture per
  material). The material comes from OSM `building:material` /
  `roof:material` where tagged, else the profile's options by id. An OSM
  `building:colour` tints the wall. Glazing keeps its colour.

### Streets by region

What a street is laid in, lit by and lined with follows the course's region
(`src/lib/scenery/streetStyles.ts`; flags `regional-streets`,
`regional-lamps`, `regional-cars`). A test holds these tables to that file:
change both together.

1. **The map wins.** A way with a `surface` tag is laid in that: `sett` and
   `cobblestone` are setts, `paving_stones` slabs, `bricks` brick, `concrete`
   concrete. The region says what an untagged way is and gives the material
   its colour.
2. **A pavement where people live.** A street gets one on each side where a
   building stands within 22 m, with a kerb. None along a service way, none
   where the map has the footway itself, none on a country road.
3. **Tone before pattern.** From the boat the ground is edge-on and a joint is
   far under a pixel: a region is told by how pale and how warm its ground is.
   Setts are paler than asphalt, brick redder, southern stone warmer.
4. **Limits.** Laid ground stays under a linear luminance of 0.30 (no glare
   beside the grass), asphalt under 0.13, and a path is at least 1.7 times as
   bright as the asphalt, so both can be told apart at a distance.
5. **Lines.** Yellow in the middle across the Americas, white elsewhere; yellow
   at the edge in Britain and southern Africa; no
   lines on setts or brick.
6. **Lamps and cars are kit models** (tier-s, inside its 24 colours). A lamp's
   glass is `#D8D4CC`: the engine lights exactly that colour at dusk. A car has
   one paint; glass, tyres, sills, rims and lamps are shared by all.
7. **Signs have no regional versions**: they are too small to tell apart from
   the water.

| Region | Pavement | Small street | Terrace | Drive | Middle line | Path lamp | Street lamp | Most cars |
|---|---|---|---|---|---|---|---|---|
| `britain` | slabs | asphalt | slabs | brick | dashed | lantern | slim mast | hatch, estate, SUV |
| `low-countries` | slabs | brick | brick | brick | dashed | flat hat | slim mast | hatch, city car, estate |
| `france` | slabs | asphalt | slabs | asphalt | dashed | lantern | slim mast | hatch, SUV, city car |
| `central-europe` | setts | asphalt | slabs | setts | dashed | flat hat | slim mast | estate, hatch, saloon |
| `nordic` | slabs | asphalt | slabs | asphalt | dashed | flat hat | slim mast | estate, SUV, hatch |
| `mediterranean` | slabs | asphalt | slabs | setts | dashed | twin globes | slim mast | city car, hatch, SUV |
| `north-east-america` | concrete | asphalt | concrete | asphalt | double | acorn globe | cobra head | SUV, saloon, pickup |
| `south-east-america` | concrete | asphalt | concrete | concrete | double | acorn globe | cobra head | SUV, pickup, saloon |
| `south-west-america` | concrete | asphalt | concrete | concrete | double | acorn globe | cobra head | SUV, saloon, pickup |
| `pacific-northwest` | concrete | asphalt | concrete | asphalt | double | acorn globe | cobra head | SUV, saloon, pickup |
| `tropics` | concrete | asphalt | concrete | concrete | dashed | twin globes | cobra head | hatch, saloon, pickup |
| `australia` | concrete | asphalt | brick | concrete | dashed | flat hat | cobra head | SUV, pickup, hatch |
| `east-asia` | slabs | asphalt | slabs | concrete | dashed | flat hat | slim mast | city car, saloon, van |
| `southern-africa` | brick | asphalt | brick | brick | dashed | flat hat | cobra head | hatch, SUV, pickup |
| `arid` | slabs | asphalt | slabs | concrete | dashed | twin globes | cobra head | SUV, saloon, pickup |
| `south-america` | setts | asphalt | slabs | concrete | dashed | twin globes | cobra head | hatch, city car, saloon |
| `other` | slabs | asphalt | slabs | asphalt | solid | lantern | lantern | hatch, estate, SUV |

Colours, sRGB:

| Region | Asphalt | Setts | Slabs | Brick | Concrete | Gravel | Path | Earth | Kerb | Middle line | Edge line |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `britain` | `#535355` | `#7a766e` | `#8a8272` | `#7c4b3c` | `#8c8981` | `#988762` | `#8f8a7f` | `#8e8069` | `#908d86` | `#bebeba` | `#c09a3a` |
| `low-countries` | `#565658` | `#7a766e` | `#87857f` | `#74483c` | `#8c8981` | `#8c8474` | `#8f8a7f` | `#8e8069` | `#908d86` | `#bebeba` | `#bebeba` |
| `france` | `#565658` | `#807a6e` | `#8f8776` | `#7a5244` | `#8c8981` | `#998d74` | `#968c78` | `#8e8069` | `#969080` | `#bebeba` | `#bebeba` |
| `central-europe` | `#555557` | `#7c7a76` | `#84817a` | `#7a5244` | `#8c8981` | `#87827a` | `#8f8a7f` | `#8e8069` | `#908d86` | `#bebeba` | `#bebeba` |
| `nordic` | `#5b5a5b` | `#797879` | `#81807e` | `#7a5244` | `#8c8981` | `#807d78` | `#8b8983` | `#8e8069` | `#8b8887` | `#bebeba` | `#bebeba` |
| `mediterranean` | `#64615c` | `#5e5c5a` | `#968d78` | `#8a5a42` | `#8c8981` | `#9b8e74` | `#988c72` | `#98876a` | `#9a9384` | `#bebeba` | `#bebeba` |
| `north-east-america` | `#605f5e` | `#7a766e` | `#807c74` | `#7a4a3c` | `#8b8880` | `#8a8070` | `#8f8a7f` | `#8e8069` | `#8c8a86` | `#c09a3a` | `#bebeba` |
| `south-east-america` | `#636160` | `#7a766e` | `#807c74` | `#7a5244` | `#918c80` | `#94866c` | `#8f8a7f` | `#94785a` | `#908d86` | `#c09a3a` | `#bebeba` |
| `south-west-america` | `#646260` | `#7a766e` | `#807c74` | `#7a5244` | `#968f80` | `#998b70` | `#968b74` | `#9a8462` | `#908d86` | `#c09a3a` | `#bebeba` |
| `pacific-northwest` | `#585859` | `#7a766e` | `#807c74` | `#7a5244` | `#85837d` | `#7f7c75` | `#8f8a7f` | `#806e56` | `#908d86` | `#c09a3a` | `#bebeba` |
| `tropics` | `#5e5a56` | `#7a766e` | `#807c74` | `#7a5244` | `#8a8578` | `#947c60` | `#91846e` | `#966a48` | `#908d86` | `#bebeba` | `#bebeba` |
| `australia` | `#615b58` | `#7a766e` | `#807c74` | `#865640` | `#908a7c` | `#967c5c` | `#958972` | `#96704c` | `#908d86` | `#bebeba` | `#bebeba` |
| `east-asia` | `#565658` | `#7a766e` | `#87847e` | `#7a5244` | `#8b8983` | `#85817a` | `#8f8a7f` | `#8e8069` | `#908d86` | `#bebeba` | `#bebeba` |
| `southern-africa` | `#5e5b58` | `#7a766e` | `#807c74` | `#84543f` | `#8c8981` | `#96805f` | `#93866c` | `#987650` | `#908d86` | `#bebeba` | `#c09a3a` |
| `arid` | `#666158` | `#857c6a` | `#978b72` | `#7a5244` | `#958b76` | `#9b8a68` | `#998a6c` | `#9c8860` | `#989080` | `#bebeba` | `#bebeba` |
| `south-america` | `#5d5a57` | `#8b877c` | `#807c74` | `#7a5244` | `#8c8981` | `#94836a` | `#938770` | `#947150` | `#908d86` | `#c09a3a` | `#bebeba` |
| `other` | `#565658` | `#7a766e` | `#807c74` | `#7a5244` | `#8c8981` | `#8a8070` | `#8f8a7f` | `#8e8069` | `#908d86` | `#bebeba` | `#bebeba` |

### Walls and roofs by region

The plaster, brick, timber and stone of the small houses, and their roofs
(`src/lib/scenery/regionalBuildings.ts`, `regional-buildings`), commonest
first. `render` is plaster. A new street colour should sit with these: pale
stone under warm plaster, grey setts under pastel plaster, concrete and
asphalt under painted timber.

| Climate | Walls | Roofs |
|---|---|---|
| `oceanic` | brick `#b06047`, brick `#af6144`, brick `#97523f`, render `#e6dcc0`, render `#eeeae0`, stone `#b8ab90` | slate `#4a4e54`, tile `#8a4a34`, tile `#5a3a2c` |
| `continental` | render `#e8dcb8`, render `#eeeae0`, render `#d8c08a`, render `#c9d0c4`, render `#e2c4b0`, brick `#aa6447` | tile `#a04a30`, tile `#7e3a2a`, slate `#3e4044` |
| `boreal` | timber `#a84633`, timber `#d8b060`, timber `#eeeae0`, timber `#b8bcb8`, render `#e6dcc0` | metal-sheet `#3a3c40`, tile `#9a4a34`, metal-sheet `#2e2e30` |
| `mediterranean` | render `#f2eee4`, render `#ecdcb4`, render `#d8b070`, render `#d0906a`, stone `#c8b490` | tile `#b85c38`, tile `#a8583a`, tile `#c07850` |
| `na-east` | timber `#eeeee8`, timber `#a8b0b4`, timber `#9fb0c0`, timber `#e0d0a0`, brick `#b25e48` | slate `#4e5054`, slate `#3a3b3e`, slate `#5e4a3c` |
| `na-south` | brick `#a96449`, timber `#eeeee8`, render `#e0d0b0` | slate `#4e5054`, slate `#5e4a3c`, metal-sheet `#82847f` |
| `na-west` | render `#e0cca8`, render `#eeeae0`, render `#d8b890`, timber `#b8b4a8` | tile `#b0603c`, slate `#4e5054` |
| `na-pacific` | timber `#a8aca8`, timber `#eeeee8`, timber `#7a8a8e`, timber `#c8b48c`, brick `#b25e48` | slate `#4e5054`, slate `#3a3b3e` |
| `tropical` | render `#eeeae0`, render `#e8d488`, render `#8cc4c0`, render `#e4aca0`, render `#9cb4d8` | metal-sheet `#82847f`, metal-sheet `#9a4434`, tile `#b0603c` |
| `australia` | brick `#b06a48`, timber `#eeeae0`, render `#e6dcc0` | metal-sheet `#6e7a72`, metal-sheet `#3e4246`, tile `#a8583a` |
| `east-asia` | render `#d8d8d4`, render `#e8e4dc`, concrete `#b8b8b4` | tile `#4a5058`, metal-sheet `#5a6e88` |
| `southern-africa` | render `#eeeae0`, render `#e6dcc0`, brick `#a8603e` | metal-sheet `#82847f`, tile `#9a4a34` |
| `arid` | render `#d8c098`, render `#c09870`, render `#eeeae0` | tile `#a89880`, tile `#b0603c` |
| `south-america` | render `#eeeae0`, render `#e8cc78`, render `#d8a870`, render `#8aa8c8`, render `#e0a8a0` | tile `#b85c38`, metal-sheet `#82847f` |

### Sky

The sky-dome shader (`src/lib/renderer/passes/sky.wgsl`) is already a
smooth two-stop gradient per condition preset (sun disc, halo, model-lit
cloud). Its gradient stays that way. No patterning layer is added on top.

## Race colours (#1409)

Race hulls are a key, not decoration, so they sit outside the grounded-natural
palette on purpose. A regatta paints each lane from six colours: the Okabe–Ito
vermillion `#D55E00`, yellow `#F0E442`, an off-white `#F5F5F5`, bluish green
`#009E73`, blue `#0072B2`, and a carbon charcoal `#222222`. Every pair stays at
least 20 ΔE76 apart with normal vision and with deuteranopia and protanopia
simulated, also as lit hulls through the tone map, and no two coloured lanes
are within 30° of hue. Lane 3 was sky blue `#56B4E9` until #1460: on the water
it read as the same blue as lane 5. A head race extends the set to twenty by start order
(`src/lib/scene/raceColours.ts`; `raceColours.test.ts` checks both). In a race
the local boat takes its own lane colour, a crew's own blades stay, and the
standings, lobby and results rows and the name chip over each boat show the same colour.

## Conformance lint

`src/__tests__/paletteConformance.test.ts` reads every GLB under
`public/assets/scenery/` and `public/assets/boat/` and asserts each
material's `baseColorFactor` is within ΔE 3 (CIE76 on Lab) of at least one
swatch in its biome's palette. The palette is read from
`public/assets/scenery/palette.json`.

When a new kit lands with a drifted colour the test fails naming the GLB
and the offending material; regenerate the palette with
`node scripts/cluster-scenery-palette.mjs` and commit the updated
`palette.json`. When the clusterer reports overflow past the ≤24 target for
a biome, open a follow-up to collapse swatches rather than relax the lint.

## Follow-on work

- Photogrammetry-grade foliage once #762 lands height-mapped ground.
- Marketing before/after for each condition preset (midday, golden, dawn,
  overcast) on the maintainer's laptop, attached to the PR that closes #1132.

## Review

The maintainer signed off on option B on the #1132 decision card
(2026-12-09, project chat).
