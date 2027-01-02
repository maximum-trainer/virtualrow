# Landscape bundles (#1181)

Every real-world detail of a rownative course comes from two public services:
Overpass (the traced centreline, water, buildings, bridges, land use, the
skyline) and Open-Meteo (elevation). When they are slow or down, a row used to
fall back to a generic canal through empty lawn. The ~166 catalogue courses
are static, so each one is baked once on GitHub Actions and served from
GitHub Pages. The client reads the bundle first and asks the live services
only for imported files, courses with no bundle, and bundles it cannot use.

## Where they are

| | |
|---|---|
| Published | `https://maximum-trainer.github.io/virtualrow/landscape/v1/<courseId>.json`, shared by the production (`/app/`) and dev (`/dev/`) trees |
| Index | `…/landscape/v1/index.json`: per course, `bakedAt`, `sourceSha`, size, traced or not. For people and tools; the app never reads it |
| Stored | the data-only `landscape-bundles` branch (`v1/*.json`). It shares no history with `main` or `dev`: never merge it |
| Copied into the site | `deploy-pages.yml`, step "Add the landscape bundles", on every deploy (Pages replaces the whole site each time) |
| Baked by | `.github/workflows/landscape-bundles.yml` → `scripts/bake-landscape-bundles.ts`, OSM from Geofabrik extracts (`scripts/osmLocal/`) |
| Schema | `src/lib/adapters/landscapeBundle.ts` (`LandscapeBundleV1`) |

## The schema (v1)

One JSON file per course, the rownative course id as its name.

| Field | What |
|---|---|
| `schemaVersion` | `1`. A client ignores a newer version and goes live. A v2 bake publishes under `v2/` beside `v1/`, so older clients keep working |
| `courseId` | rownative id, the route's `externalId` |
| `bakedAt` | ISO time of the bake. The client ignores a bundle more than 180 days old (FR7) |
| `sourceSha` | sha256 (16 hex) of the rownative course file the bake read; the daily run re-bakes a course whose file changed |
| `waterway` | `{ gatesKey, path }`: the traced centreline the OSM waterway walk found and a fingerprint of the gate chain it walked. `null` on lakes, the sea, courses whose file carries its own path, and failed walks |
| `coordinatesKey` | fingerprint (`<count>:<FNV-1a>`, 6 decimals) of the route's coordinates as the app holds them after the import. Water, scenery, elevation and landscape are only used when the route's own line has this key |
| `water`, `scenery` | the raw answers to `buildOverpassWaterQuery` and `buildOverpassSceneryQuery`, slimmed: tag keys nothing in `src/` reads are dropped (`BUNDLE_DROPPED_TAG_PREFIXES`) and coordinates are rounded to 6 decimals (~11 cm). `landscapeBundleFidelity.test.ts` proves the slimmed answers build the same scene |
| `elevation` | Open-Meteo, one value per route coordinate (empty when Open-Meteo failed) |
| `landscape` | the #762 landscape record (terrain lattice, land cover, built form) as `serializeLandscapeRecord` writes it, or `null` |
| `trimmed` | `{ buildings }` when the bake left buildings out to fit the budget, the least visible first (below). Buildings nobody can see are not counted here |
| `chunks` | only on courses over 20 km: `[{ index, fromM, toM }]`, the 5 km stretches whose scenery lives in their own files. The head's `scenery` is then empty |

Budget: 400 kB gzipped per course (test case 6), except where
`LANDSCAPE_BUNDLE_COURSE_BUDGETS_GZ_BYTES` in `src/lib/adapters/landscapeBundle.ts`
names a course. Charles 142, central Boston, bakes at about 760 kB with its
skyline and has 800 kB (maintainer, 12-12).

### Which buildings a bundle holds

The bake works out what a rower sees, so the client does not have to
(`scripts/bundleBuildings.ts`):

1. **Heights.** A footprint without a mapped height takes the median of the
   five nearest of its kind and about its size within 200 m. Over 1,301 Hamburg
   houses whose height is mapped, that was within a storey for 92 % (1.1 m off
   on average); one fixed height a kind was for 63 % (3.0 m).
2. **Sight.** From a point every 25 m along the course, 9 m up (the highest
   ride camera), each bearing's buildings are walked from near to far against
   the horizon of those in front. Level ground and the landscape's heights are
   both tried, and the larger view counts. Trees hide nothing. A footprint that
   never shows more than about 10 x 10 pixels of a 4K frame is left out.
3. **Budget.** Over it, raw `scenery` buildings more than about 100 m from the
   water and the course go first: the scene draws the landscape's footprints,
   and only the shore (`waterfronts.ts`) still reads raw ones. Then the rest in
   one order: land by its distance, footprints by how far off an ordinary house
   would look as small.

The coverage report counts a building as drawn when either copy is in the bundle.
An element with points of its own carries no `bounds`.

### Courses over 20 km (maintainer, 12-11: "Chunk by 5 km and stream")

A long course's Overpass scenery does not fit 400 kB without dropping most of
its buildings, so the bake splits it. `<id>.json` keeps water, elevation,
landscape and the line, with `scenery: []` and a `chunks` list; each 5 km
stretch goes to `<id>.c<index>.json`:

| Field | Meaning |
|---|---|
| `schemaVersion`, `courseId`, `coordinatesKey` | as the head; a chunk whose key or course differs from its head is ignored |
| `index`, `fromM`, `toM` | which stretch, in metres along the route |
| `scenery` | the elements whose centre is nearest a route point in that stretch |
| `trimmed` | `{ buildings }` when this chunk alone went over budget |

Each chunk has its own 400 kB budget. The packer is
`scripts/landscapeBundlePack.ts`; the index and report skip `.cN.json` files
and count them per course.

In the app, enrichment reads the first chunk with the head and draws that
stretch at once (`bundleChunksPending` > 0, not cached). `RoutesStore` then
loads the other chunks one at a time, each kept in the Cache API like the
head, and reads the scenery again once they are all in; the scene swaps
with the #741 FR5 cross-fade. Retry asks for the chunks again too.

### The terrain file (`terrain-heightmap`)

`<id>.terrain.json` beside the bundle holds the course's ground heights from
Copernicus DEM GLO-30. It has its own `schemaVersion` and budget (100 kB
gzipped; the whole catalogue of 166 courses bakes, the largest at 52 kB), and a bundle without one stays valid.

| Field | What |
|---|---|
| `schemaVersion`, `courseId`, `bakedAt` | as the bundle's; another version is ignored |
| `sourceSha` | the bundle's when this was baked; when they differ, or `cliffs` is missing, the next run bakes it again |
| `dataset` | `GLO-30`, which the credits name while the file is in use |
| `near` | heights every 30 m out to 800 m from the course (600, 400 or 250 m if the budget asks for it) |
| `far` | heights every 90 m out to 2 km (127 or 180 m if the budget asks for it) |
| `outer` | heights every 250 m out to 5 km, only where the land rises 250 m or more over the water within 2 km (Loch Ness, Turin): such a course is drawn that far |
| `cliffs` | OSM's `natural=cliff` lines within 2 km, low ground on the right, with `heightM` where it is mapped in metres |

A grid is `runs` (row, first column, count) of known points and `heights` over
the water in steps of 0.25 m, each the difference from the one before. The
dataset is a surface model: the bake takes humps one or two cells wide (houses,
lone trees) off the 30 m grid; a wood still stands on it as higher ground.

`scripts/bake-terrain-grids.ts` writes the files. The publish job runs it over
the merged bundles, so it needs no bundle to be baked again:

```bash
npx vite-node scripts/bake-terrain-grids.ts -- --bundles DIR [--courses 1,14] [--force] [--limit N]
```

It reads only the blocks it needs of the public GeoTIFFs
(`copernicus-dem-30m`, no key) and asks Overpass for the cliffs. The client
(`TerrainGridLoader`) asks for the file only while the flag is on, waits at
most 3 s for it, and keeps the landscape's own 90 m grid when there is none, when it
is damaged, or when it does not cover the course's line. Imported routes always
use the 90 m grid.

### The buildings file (`seen-buildings`)

`<id>.buildings.json` holds every building seen from the course, with what the
map says of it (kind, height, roof shape, levels, colour and material, walls,
year, protection, use, name) and what the bake worked out (guessed height,
largest view in square degrees, distance and bearing of the shore). Columns of
small numbers instead of one object each (`src/lib/adapters/courseBuildings.ts`):

| Course | In the bundle | In the buildings file |
| --- | --- | --- |
| 124 Hamburg | 1,281 footprints | 7,005 in 157 kB gzipped |
| 22 London | part of 400 kB | 10,673 in 170 kB gzipped |

Its budget is 200 kB gzipped; over it the least visible go first. It has its own
`schemaVersion`, and the bundle does not change: an older client never asks for
it, and a client without it draws the bundle's footprints. It counts only for
the line it was seen from (`coordinatesKey`). With it the scene sets none of the
region's invented town buildings. Each tier has a smallest view
(`SEEN_MIN_DEG2`): ultra draws them all.

What is seen is measured twice: with every building on level land, as the
plain scene draws it, and with each standing on the ground under it; a building
counts as seen in either. The raised scene's ground is the course's terrain
file (`<id>.terrain.json` above, the grid `terrain-heightmap` draws), read from
`--terrain DIR` (default: `--existing`, then `--out`), when there is one for
the line. Without it the bundle's own 90 m elevation grid stands in; that can
be all empty (courses 124 and 14), and then only the level scene counts
(`sightGround` in `scripts/bundleBuildings.ts`). The publish job bakes the
terrain files after the bundles, so a new course gets the terrain's ground from
its next bake. The file's format is the same either way.

#### Where each building is seen from (`seen-stretches`)

The optional `stretches` column says from which stretches of the course each
building is seen. A stretch is 100 m of course distance from the start
(`stretchM`); `courseM` is the course's length as the bake measured it, so the
boat's progress times `courseM` is its course distance. The bake looks every
25 m along the line, from eyes 9 m and 15 m up (the highest ride camera and the
game's high camera), each on the line and 30 m to either side, over the level
land and the raised one; a stretch counts when any of those looks sees
`SIGHT_MIN_DEG2` of the building. Per building `runs` is how many runs of
stretches it has, then each run has a `first` (its first stretch, counted from
the end of the building's run before, from 0 for its first) and a `length`:

```json
"stretches": { "stretchM": 100, "courseM": 6153, "runs": [2, 0, 1], "first": [3, 4, 40], "length": [2, 1, 6] }
```

reads as the first building seen from stretches 3-4 and 9, the second with
nothing said (drawn everywhere), the third from 40-45. Hamburg's 7,005
buildings take 19 kB more gzipped (158 to 177 kB), and about 1,900 of them are
drawn from a stretch on average instead of all 7,005. The column is optional within
schema 1: an older client ignores it, and a file without it draws every
building everywhere. With the flag on, the scene draws a building only while
the boat is in one of its stretches or the stretch next to one (on a looped
course the last stretch is next to the first), so it comes in at least a
stretch before the first place it can be seen from.

### When the client uses a bundle

- The course was edited upstream: its gate chain changes, the gates key no
  longer matches, and the app walks the waterway live.
- The route's line is not the one baked (an attached track, an older trace):
  the coordinates key differs, and the app goes live.
- The file is missing (404), corrupt, a newer schema, or too old: the app goes
  live, as before bundles existed.

### In the app

- `LandscapeBundleLoader` (`src/lib/adapters/landscapeBundleLoader.ts`) fetches
  a course's file once per page and keeps a good one in the Cache API
  (`virtualrow-landscape-bundles`), so a course rowed once keeps its scenery
  offline. A kept bundle is used at once and refreshed in the background.
  `window.__ROWER3D_LANDSCAPE_BUNDLE` says what happened
  (`{ courseId, status, from }`).
- The waterway walk of a rownative import reads the bundle's line first; a
  fresh import waits for that line before it asks for map data, so Overpass
  is never asked about the straight gate chain.
- Route enrichment reads water, scenery and elevations from the bundle
  (`source: 'bundle'`, `enrichmentSource: 'bundle'`), and the landscape's
  layers are reported as `bundle` in `__ROWER3D_LANDSCAPE` and
  `__ROWER3D_BUILDINGS.source`. A layer the bundle lacks is asked for live.
- Retry on "Map data unavailable" asks for the bundle again as well as the
  live services. The row's summary records `enrichmentSource`.
- Only the deployed builds (`VITE_DEPLOY_ENV` `production` or `dev`) look for
  bundles. A local or Playwright build looks only with
  `VITE_LANDSCAPE_BUNDLES=1`, or when a spec sets
  `window.__E2E_LANDSCAPE_BUNDLES = true` and serves the files
  (`playwright/tests/landscape-bundles.spec.ts`).

## When it runs

- **Daily**, 00:00 UTC, on `main` (maintainer, 12-12). Incremental, in this order
  (maintainer, 12-13; `refreshPlan` in `scripts/landscapeCatalogue.mjs`):
  1. **new courses**: no bundle, and the last published `index.json` did not
     list them;
  2. **courses with no published bundle**: listed before as missing (never
     baked, or a bake failed);
  3. **edited courses**: the rownative file's sha256 differs from the bundle's
     `sourceSha`.

  A course whose bundle was refreshed in the past **90 days** is left out, even
  if it was edited. An unchanged course keeps its bundle; once that bundle is
  150 days old it is refreshed last of all, so it never reaches the client's
  180-day limit (`LANDSCAPE_BUNDLE_MAX_AGE_DAYS`). The run log prints the plan,
  and every course left out is in the shard report as `skipped` with its
  reason. `force` re-bakes everything in catalogue order.
- **Thursday 00:15 UTC, Route of the week** (#1654 FR2): the run asks the
  production Worker (`GET /api/route-of-the-week`, repo variable
  `VITE_API_BASE_URL`) for next week's course, revealed from Thursday 00:00
  UTC, and re-bakes only that course with `force`. It goes live on Sunday
  00:00 UTC, so an outage has three days of daily runs to recover. With no
  Worker or no course named, the run bakes nothing.
- **Never a downgrade** (#1654): after every bake,
  `scripts/route-of-the-week-bake.mjs keep-complete` drops a new bundle that
  lacks a layer (water, landscape, elevation) the published one has, so an
  outage mid-bake leaves the published bundle in place.
- **On a catalogue change** (#1327 FR2): a push to `main` that changes
  `public/assets/rownative/rownative-index.json` bakes exactly the courses it
  added or edited (`scripts/landscape-catalogue-diff.mjs`), without waiting
  for 00:00 UTC. A course that left the catalogue loses its bundle and chunks
  at publish (FR3).
- **By hand**: Actions → *Landscape bundles (#1181)* → Run workflow, on
  `main`. `courses` bakes a few ids; `force` re-bakes even unchanged courses.
- **On a pull request** that touches the bake: bakes courses 142 and 1 as a
  check, runs the course-142 contract, uploads the files as an artifact, and
  publishes nothing.

Scheduled and dispatched runs use the workflow as it is on `main`, so a change
to the bake reaches the published bundles only after a `dev` → `main`
promotion.

The catalogue is split into 8 shards, at most 4 baking at once. Each shard
asks Overpass one query at a time with pauses between. The publish job
merges what the shards baked into the branch, prunes courses that left the
catalogue, writes `index.json` (with `missing`: every established catalogue
course that has no bundle, and the bake's reason, #1327 FR1), checks
test case 5 on course 142 (at least one bridge, at least 100 buildings, a
closed water polygon, inside the budget), pushes, and re-runs
`deploy-pages.yml`. A course that fails keeps its previous bundle.

After that, the publish job writes the #1194 landmark coverage report from
all the published bundles (`scripts/landmark-coverage.mjs`). It goes to the
bundles branch as `landmark-coverage.md` (served at
`/virtualrow/landscape/landmark-coverage.md`) and, when it changed, to
`docs/landmark-coverage.md` on `dev` in a `[skip ci]` commit, which reaches
`main` at the next promotion (maintainer, 12-12). A top-20 course with a missing
landmark (FR4) shows as a run warning and never blocks publishing.

Only `established` courses are baked, as the app lists (#1327 D3). A course
with no bundle is not skipped, so a failed course is retried on the next run.

**Run time** (#1327 FR5): the first full bake of the catalogue, run
48980330977 on 12 Dec 2026, took 3 h 58 min (13:33 to 17:31 UTC) for 166
courses, inside the 300-minute shard timeout. Incremental daily runs that
find nothing to re-bake finish in about 10 minutes.

### OSM data from Geofabrik extracts (maintainer, 12-13: Overpass fallback, option 1)

The public Overpass servers are often down or refusing. So the bake no longer
needs one: by default (`--osm-source geofabrik`) every Overpass query it
makes is answered from the OSM data itself. That covers the waterway walk, the
water and scenery queries, and the landscape's land cover and two built-form
queries. The code is in `scripts/osmLocal/`:

1. `overpassLocal.ts` parses the query. It knows exactly the part of Overpass
   QL the app's query builders use: tag filters, `around:` polylines, boxes,
   `(w.set)` and `(bn.set)`, the two `if:` conditions, and `out geom`. It
   throws `UnsupportedOverpassQuery` for anything else, so a query it cannot
   read goes live and is never answered wrong. `around` matches a way when one
   of its segments comes within the radius, as Overpass does, not when it only
   surrounds the line. A union collects named sets too.
2. `localOsmSource.ts` works out the box the query reaches. If no area loaded
   for the course covers it, it picks the smallest Geofabrik region holding
   the box (`geofabrikRegions.ts`, from `download.geofabrik.de/index-v1.json`),
   for example a US state or an English county. It downloads that region's
   `.osm.pbf` once per run, keeps only the tags the queries read
   (`osmium tags-filter`, `OSM_FILTER_EXPRESSIONS`), and cuts the box plus
   3 km out of it (`osmium extract --strategy smart`, which keeps
   multipolygons whole, as `out geom` returns them). It reads the cut as OPL
   (`opl.ts`) and evaluates the query in memory. One cut usually serves the
   whole course.
3. The answer goes back to the app's code as an Overpass JSON reply, so the
   import, enrichment and landscape code runs unchanged.

The data is the same OSM, up to a day old (Geofabrik rebuilds daily), with no
rate limit. If the local path fails for a query, the query goes to the live
rotation below and the reason goes in the error log (sources `geofabrik` and
`osmium`). Failures include osmium missing, no region holding the box, or a
download failing. Each course's report says how many queries each path
answered, and from which region (the job summary's "OSM" column).
`--osm-source overpass` restores the live-only bake. The workflow installs
`osmium-tool` from Ubuntu's archive, and each shard downloads the regions its
courses need into `$RUNNER_TEMP/osm`. `src/__tests__/osmLocal.test.ts` pins
the semantics. It also checks that the tag filter keeps every key the query
builders filter on, so a new key in a query fails the test until it is added.

### Which Overpass server (#1327 FR4, the maintainer 12-13)

The fallback when the Geofabrik path above cannot answer a query.

`src/lib/adapters/overpassEndpoints.ts` holds the one list every Overpass
client uses (maintainer, 12-13: more servers, round robin so none is overloaded):

| Server | Coverage | Notes |
|---|---|---|
| `overpass.kumi.systems` | global | |
| `overpass-api.de` | global | FOSSGIS main instance: < 10,000 queries / 1 GB a day |
| `maps.vk.com/osm/tools/overpass/api/` | global | VK Maps (formerly maps.mail.ru) |
| `overpass.atownsend.org.uk/api/` | Britain and Ireland | one small VM, **IPv6 only**: GitHub-hosted runners have no IPv6, so from the bake it fails fast and cools down; browsers on IPv6 reach it |
| `overpass.geofabrik.de/<key>/api/` | global | **paid**: bake only, and only when the `OVERPASS_GEOFABRIK_KEY` repo secret is set (the key never reaches the browser or the logs) |

The bake, the waterway walk (`OsmWaterwayPathProvider`), `RouteEnrichmentService`
and `LandscapeService` share one rotation each:

- query N starts on eligible server N mod k, and a failure moves straight to
  the next, so no server takes every first try;
- a server that failed (HTTP error, unreachable, timeout, a 200 that is not
  the answer) cools down for 2 minutes: it goes to the back of every order
  until then;
- a regional mirror is offered only for a query whose area (read from its
  `around:` polylines and boxes) lies wholly inside its region, and an empty
  answer from it is treated as a failure, so the next server is asked.

Retries and back-off are unchanged.

### Overpass failures that answer 200 (#1233)

Overpass can fail a query and still answer HTTP 200, with a `remark` such as
`runtime error: Query timed out` and no (or truncated) elements. Every
Overpass caller, in the app and in the bakes, reads replies through
`src/lib/adapters/overpassReply.ts`: such a reply, or a body that is not
Overpass JSON (the mirror's XML error page), is a failure that is retried on
the other server and never kept as "nothing here". In a bundle's `landscape`
record a layer that failed this way is simply absent, so the app asks for it
live. The built form is two queries (footprints within 600 m, then places and
landmarks out to 2 km), and the bakes ask the server for `[timeout:180]`
(`OVERPASS_BAKE_TIMEOUT_S`) where a browser asks for 40 s, so dense city
centres such as Boston's bake their skyline.

### The error log issue (maintainer, 12-13)

Every request the bake makes that fails, to the rownative mirror, Overpass or
Open-Meteo, is recorded on the course's report (`errors`: source, endpoint,
HTTP status, message and the bake stage). This covers a thrown fetch (with
its cause, e.g. `getaddrinfo ENOTFOUND`), an HTTP error with the start of its
body, and an Overpass 200 that is not the answer (kumi's XML "no database"
page, a `runtime error` remark).

The publish job turns the shards' reports into one GitHub issue labelled
`landscape-bake-log` (`scripts/landscape-bake-issue-log.mjs`, pure logic in
`scripts/landscapeBakeLog.mjs`):

- the **body** is rewritten each run with what is wrong now: catalogue
  courses with no bundle (with their last error), bundles this run baked
  incomplete (no elevation, empty land cover or built form), published
  bundles with no elevation (from `index.json`), and this run's errors
  grouped by source, endpoint and message;
- each run adds a **comment** with its counts and failed courses.

Close the issue once the log is empty; the next run with errors opens a new
one. A PR's bake check prints the same comment in its job summary and never
writes the issue.

### A bundle must be rowable (#1744)

Before a course's bundle is written, `scripts/landscapeBundleGuard.ts` checks
two things, and a course that fails either is reported as failed, so the
published bundle stays:

- the walked line (`waterway.path`) has no stretch over land longer than
  `LAND_CROSSING_MIN_M` (20 m), judged against the bundle's own water;
- the app, importing the course from the bundle alone with no network, ends
  on the line the bundle was baked for (`coordinatesKey`). Course 237 failed
  this: the app asked for the bundle's water with its gates out of order,
  kept the straight gate chain across the land by the Montlake Cut, and
  rowed it through scenery laid round the walked line.

The app applies the first rule too: a walked line that runs over land for
more than 20 m is not taken, and the route keeps its gate chain.

## Built courses (#1713)

A course a rower built on rownative.icu never reaches the public catalogue
unless it goes through the library's pull-request process, so it has no
public bundle. VirtualRow bakes it privately instead:

1. The rower picks the course JSON downloaded from rownative.icu's *My
   courses* on the Routes screen (`BuiltCourseImport.svelte`, signed in only).
   The Worker stores it and queues its bake; the route is usable at once as
   `built-<courseKey>` and rows with live scenery until the bundle lands.
2. `.github/workflows/user-bundles.yml` runs every 30 minutes (D4-a). It
   reads the queue from each Worker (`scripts/user-bundles.mjs queue`), bakes
   those files with this same script (`--course-files DIR`), and uploads the
   bundles and chunks to the Worker's KV store, or the failure reason.
3. The loader (`landscapeBundleLoader.ts`) reads a `built-` course's bundle
   from `/api/me/bundles/<key>` with the rower's bearer, never from Pages, and
   keeps it in the same Cache API cache. Signed out, it goes live.
4. At each sign-in the app asks the Worker for the account's built courses
   (`sharedBuiltCourses.ts`): stale and missing bundles are queued again, and
   ready ones are pre-loaded into the cache in the background.

Two rowers who import the same course (same gates and path) share one bake.
Telemetry: `built-course:import`, `built-course:signin-check` and
`built-course:bundle` carry outcomes, counts, ages and timings, never a course
id or name (D6-a). Setup and the Worker API are in [virtualrow-api `docs/d1.md`](https://github.com/maximum-trainer/virtualrow-api/blob/main/docs/d1.md#built-courses-1713).

## Checking a bundle

```bash
# A folder you baked or downloaded from a run's artifact:
LANDSCAPE_BUNDLE_DIR=out/v1 npx vitest run src/__tests__/landscapeBundleContract.test.ts

# The published site (not reachable from the cloud session):
LANDSCAPE_BUNDLE_URL=https://maximum-trainer.github.io/virtualrow/app/ npm run test:contract:landscape
```

`LANDSCAPE_BUNDLE_COURSE=<id>` checks another course with the same rules.

Baking locally needs open access to Overpass and Open-Meteo:

```bash
npx vite-node scripts/bake-landscape-bundles.ts -- --courses 142 --force --out out/v1 --report out/report.json
node scripts/landscape-bundle-report.mjs out/report.json
```

OSM data © OpenStreetMap contributors (ODbL). The app keeps showing the
attribution (`LandscapeAttribution`) on every route that draws map data,
bundled or live.
