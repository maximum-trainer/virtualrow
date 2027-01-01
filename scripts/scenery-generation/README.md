# Scenery generation (#449)

Monthly workflow regenerates route-specific scenery via llm-cad.

- `.github/workflows/scenery-generation.yml` — the scheduled job.
- `processed-courses.json` — the committed snapshot of every rownative
  course already processed. Keyed by course id; each entry records the
  course SHA at the time of generation.
- `../../public/assets/scenery/route-placements.json` — the single
  source of truth for per-route tier-r scenery (FR6). Since schema v3 each
  kit is stored once per **venue** as a real-world anchor (lat, lng); a
  venue lists every rownative course that rows the same water (the Charles
  has HOCR, DeWolfe to Soldiers Field, the Head of the Q, …), and the
  engine lays each anchor on whichever variation is being rowed.
- `venues.mjs` — groups courses into venues (centres within 4 km),
  anchors course-relative placements on the course's gate chain, and
  merges a landmark two variations both authored.
- `../../public/assets/scenery/route-placements.schema.json` — JSON
  schema; the parser in `src/lib/scenery/routePlacements.ts` enforces
  the same invariants at load time.

See the scenery kit README beside this file's parent for the generic
kit conventions (`public/assets/scenery/README.md`).

## Route variations (venues)

```
node scripts/scenery-generation/venues.mjs --sync [--summary out.md]   # monthly, no secret needed
node scripts/scenery-generation/venues.mjs --report                    # venue → variations → kits
```

```
node scripts/scenery-generation/snap-osm.mjs [--summary out.md] [--dry-run]   # needs Overpass: runs on the Actions runner
```

`snap-osm.mjs` moves each named venue kit (a bridge, boathouse, monument)
onto the OpenStreetMap feature it depicts: the feature must carry every
place word of the kit's name (`weeks` for `weeks-footbridge`), be of the
kit's kind (a span snaps only to a bridge), be confirmed by a describing
word or tag (`Newell Boat House`, `historic=monument`) and lie within 3 km.
The "house" of a name like `harvard-house` confirms only a feature named for
the house itself ("Dunster House", not "Harvard House of Pizza"), and a bank
kit never moves more than 2 km from the nearest course line.
Generic dressing (riprap, seawall, poplar row) and ambiguous names stay put.
The anchor records the `osm` feature it was snapped to. The workflow runs it
every month; dispatch with `snap_only` to run just the venue steps.

`--sync` files every course the rownative index has gained under its venue,
so a new variation draws that venue's kits straight away; the workflow runs
it every month and opens a PR when it filed anything. `run.mjs` anchors each
new course's kits in its venue the same way.

## Which courses a run processes

```
node scripts/scenery-generation/plan.mjs [--max 5] [--dry-run]
```

Loads the rownative index (bundled `public/assets/rownative/rownative-index.json`
when the live one is unreachable) and prints the courses missing from
`processed-courses.json`, or whose course file changed since, in id order and
at most `--max` per run (D3, D5). The workflow runs this on every schedule,
with or without the llm-cad key.

## Generating scenery for courses

```
export LLM_CAD_MODEL_API_KEY=...   # an Anthropic key (sk-ant-...); never printed
git clone https://github.com/MaximumTrainer/llm-cad ../llm-cad && uv sync --directory ../llm-cad
node scripts/scenery-generation/run.mjs --courses "180 277" --llm-cad-dir ../llm-cad \
  [--model claude-opus-5-5] [--summary out.md] [--dry-run]
npm run build:assets               # compress, LOD1s, manifest (D12)
```

The workflow runs exactly this (FR10 / AC11). Per course `run.mjs` fetches the
course JSON from rownative and hashes it, runs `llm-cad generate-course`
(llm-cad#42) with the pinned model and a seed derived from the course id
(FR12), rejects any GLB over 450 KB on disk (the kit gate) or 500 KB gzipped
(NFR2), copies the rest to `public/assets/scenery/tier-r/<id>/` as `r-<id>-<name>.glb` (the manifest keys models by file name, so the course id keeps two courses apart), adds the tier-r row to LICENSES.md the first time, and anchors the
placements in the course's venue in `route-placements.json` and the course into
`processed-courses.json`. A course that produces nothing stays out of the
snapshot, so the next run retries it. An existing GLB that differs from the new
one is kept (D11). It never touches git; `--stub` swaps llm-cad for a
placeholder GLB so the harness runs offline.
