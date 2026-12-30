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
