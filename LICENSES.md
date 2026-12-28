# Licences and attribution

VirtualRow is licensed under the GNU General Public License v3.0 or later
(`GPL-3.0-or-later`, full text in [LICENSE](./LICENSE)). That covers every
file in this repository that is not attributed to someone else below: the
code, the documentation and the own-work assets.

Material attributed below keeps its own licence. Each one is compatible with
distributing the whole under GPL-3.0-or-later.

Every 3D model and texture shipped under `public/assets/` is listed here by
folder (#890 AC11, #891 AC3). `src/__tests__/sceneryKitGates.test.ts` fails
when a `.glb` lands in a folder this file does not cover, so a new
third-party model cannot ship without its licence row.

Allowed licences for new third-party assets: CC0 or CC-BY, with the author
credited here (#890 D6). Never CC-BY-SA.

## Own work

Authored for virtualrow from CadQuery source in `assets-src/`, built by the
scripts named, and released under the same terms as this repository
(GPL-3.0-or-later).

| Path | What | Built by |
|---|---|---|
| `public/assets/scenery/tier-a/` | Rowing course furniture | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-b/` | Water-edge structures | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-c/` | Crossings | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-d/` | Regional architecture | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-d-osm/` | Generic OSM-building kit (6 profiles × 3 size bands, #890 FR3) | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-e/` | Vegetation | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-f/` | Generic biome kit | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-g/` | Additional archetypes | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-w/` | Wildlife and people on and by the water (#1146) | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-l/` | Liveried landmark heroes | `scripts/build_scenery.py` |
| `public/assets/scenery/tier-r/` | Route-specific models, one folder per rownative course | `scripts/scenery-generation/run.mjs` (llm-cad `generate-course`, #449) |
| `public/assets/scenery/tier-m/` | Distant mountain silhouettes (one-shot kit, #959) | `scripts/scenery-generation/run-mountain-kit.mjs` (llm-cad `generate-mountain-kit`, #959 / llm-cad#46) |
| `public/assets/boat/` | Sculls and crew | `scripts/build_crew.py` |
| `public/assets/backdrop/` | Flag-gated kit variants: ridgelines (`kit-ridges`), bridge detail (`kit-bridge-detail`), umpire launch (`kit-launch-hull`), moored hulls (`kit-moored-hulls`), bank plants (`kit-bank-plants`), braced pylon (`kit-pylon`); and the card tree lines (`treeline-cards`, `woodhill-cards`), whose leaves are `flora/leaf-cards.png` | `scripts/build_scenery.py` with `SCENERY_RIDGES`, `_BRIDGE`, `_LAUNCH`, `_MOORED`, `_PLANTS`, `_PYLON` (recipes in `scripts/scenery_kit/`); `scripts/build-treeline-cards.mjs`, `scripts/build-woodhill-cards.mjs` |
| `public/assets/buildings/facades/` | OSM-building kit with modelled facades (`kit-facades`) | `scripts/build_scenery.py` with `SCENERY_FACADES=1` (`scripts/scenery_kit/tier_d_osm.py`), `scripts/strip-facade-panes.mjs` |
| `public/assets/buildings/terraces/` | OSM-building rows and back-to-back terraces (`osm-terraces`) | `scripts/build_scenery.py` with `SCENERY_TERRACE=1` (`scripts/scenery_kit/tier_d_osm.py`) |
| `public/assets/flora/` | Sprite leaf atlas (`atlas.png`, `atlas.ktx2`), drawn procedurally | `scripts/build-flora-atlas.mjs` |
| `public/assets/flora/tree-cards/` | Leaf-card trees, their far rungs and the reed and grass cards (`foliage-cards`, `far-cards`, `bank-grass`) | `scripts/build-tree-cards.mjs` |
| `public/assets/flora/leaf-cards.png` | The cards' leaf atlas, drawn procedurally | `scripts/build-tree-cards.mjs` (`scripts/tree-cards/leafAtlas.mjs`) |
| `public/assets/flora/grass-tuft.png` | The bank grass card, drawn procedurally | `scripts/build-tree-cards.mjs` (`scripts/tree-cards/grassTuft.mjs`) |
| `public/assets/flora/papyrus.png` | The papyrus card, drawn procedurally | `scripts/build-tree-cards.mjs` (`scripts/tree-cards/papyrus.mjs`) |
| `public/assets/flora/bark/` | Four procedural bark tiles (deciduous, coniferous, birch, palm) — #916 FR2 / #847 D3-a | `scripts/build_bark_textures.py` |

## Third party

| Path | Source | Licence | Credit |
|---|---|---|---|
| `src/lib/vendor/pm5-base.js` | Concept2 PM5 parsing, extracted and adapted from [ergarcade/pm5-base](https://github.com/ergarcade/pm5-base) `js/pm5.js` | MIT (notice in the file header) | ergarcade |
| `src/lib/vendor/rowing-bridge.js` | SmartRow client bundled from [Rowing Bridge](https://github.com/andreaseger/rowing-bridge/tree/b177c528d79297fc87bfd8753cb1d0b4764d6240) | MIT (notice in the file header) | Rowing Bridge |
| `vendored/rownative-142.json`, `public/assets/rownative/rownative-index.json`, the course data imported from rownative.icu | [rownative/courses](https://github.com/rownative/courses) course data | ODbL 1.0 | rownative.icu contributors |
| `public/assets/rownative/charles-demo-osm-scenery.json`, `public/assets/rownative/charles-demo-osm-water.json`, `public/assets/rownative/charles-demo-landscape.json`, `src/__tests__/fixtures/osm/`, `src/__tests__/fixtures/overpass/`, `src/__tests__/fixtures/landscape/`, `playwright/fixtures/landscape-bundles/` and the published landscape bundles | Map data from OpenStreetMap (Overpass, Geofabrik extracts) | ODbL 1.0 | © OpenStreetMap contributors |
| `public/assets/rownative/charles-demo-elevation.json` and the elevation in the landscape bundles | Copernicus DEM GLO-90 via the Open-Meteo elevation API | CC BY 4.0 (Open-Meteo); Copernicus DEM licence | Open-Meteo.com; © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA |
| `.claude/skills/` folders whose `SKILL.md` says `license: MIT` | Shared agent skills vendored from the MaximumTrainer/agent-skills catalogue | MIT | MaximumTrainer/agent-skills |
| `public/assets/basis/` | Basis Universal transcoder | Apache-2.0 | Binomial LLC |
| `public/assets/basemap/` | Natural Earth land outlines | Public domain | Natural Earth |
| `public/assets/buildings/` | Poly Haven wall and roof textures (the `albedo-*` and `normal-*` images), resampled and re-encoded by `scripts/build_building_materials.py` (assets listed in `sources.json`); the models in its subfolders are own work, above | CC0 1.0 | Poly Haven (polyhaven.com) |
| `public/assets/flora/leaf-cards-photo.png` | Single leaves cut from ambientCG LeafSet004, LeafSet005, LeafSet014 and LeafSet024 by `scripts/tree-cards/extract_leaf_photos.py` (`assets-src/flora/leaf-photos/`), packed into the card atlas by `scripts/build-tree-cards.mjs` (`leaf-photo`) | CC0 1.0 | ambientCG (ambientcg.com) |
| `public/assets/flora/ground-detail.png` | Poly Haven `leafy_grass` and `brown_mud_02` textures, turned into grey detail by `scripts/build_ground_detail.py` (`ground-photo`) | CC0 1.0 | Poly Haven (polyhaven.com) |
| `src/lib/renderer/plan/skyModelTable.json` | Hosek-Wilkie sky model RGB coefficients, baked by `scripts/bake_sky_model.py` from the authors' sample implementation 1.4a (#893) | BSD-3-Clause (below) | Lukas Hosek and Alexander Wilkie, Charles University in Prague |

### Hosek-Wilkie sky model

The sky coefficients are derived from the sample implementation of "An
Analytic Model for Full Spectral Sky-Dome Radiance" (SIGGRAPH 2012) and
"Adding a Solar Radiance Function to the Hosek Skylight Model" (IEEE CG&A
2013), published under the following licence.

Copyright (c) 2012 - 2013, Lukas Hosek and Alexander Wilkie
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.
* None of the names of the contributors may be used to endorse or promote
  products derived from this software without specific prior written
  permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDERS AND CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

## Contributions made under the MIT licence

Until 28 December 2026 this repository was published under the MIT licence.
Contributions made under those terms by authors other than the maintainer
(for example stk-code and rupertgermann; `git log` names every author)
remain available under the MIT licence below. The project as a whole,
including those contributions, is distributed under GPL-3.0-or-later.

Copyright (c) the VirtualRow contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
