// #1327 FR1-FR3 — what the landscape bake owes the rownative catalogue.
// Pure helpers, shared by landscape-bundle-index.mjs, landscape-catalogue-diff.mjs
// and their tests (src/__tests__/landscapeCatalogue.test.ts).

/** D3 (maintainer 12-13, as recommended): only established courses, as the app lists. */
export const catalogueIds = (rows) =>
  (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row.id === 'string' && (row.status ?? 'established') === 'established')
    .map((row) => row.id);

/**
 * FR2 — between two catalogue snapshots: courses to re-bake (added, or their
 * row changed) and courses that left it (their bundles are pruned, FR3).
 */
export const catalogueChanges = (beforeRows, afterRows) => {
  const index = (rows) => {
    const map = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row && typeof row.id === 'string' && (row.status ?? 'established') === 'established') map.set(row.id, JSON.stringify(row));
    }
    return map;
  };
  const before = index(beforeRows);
  const after = index(afterRows);
  const rebake = [...after.keys()].filter((id) => before.get(id) !== after.get(id));
  const removed = [...before.keys()].filter((id) => !after.has(id));
  return { rebake, removed };
};

/**
 * FR1 — every catalogue course with no published bundle, and why: the last
 * bake's failure reason when this run tried it, else "not baked yet".
 */
export const missingBundles = (catalogue, bundleIds, reports = []) => {
  const have = new Set(bundleIds);
  const reasons = new Map();
  for (const report of reports) {
    if (report && report.status === 'failed' && typeof report.courseId === 'string') reasons.set(report.courseId, String(report.reason ?? 'failed'));
  }
  const missing = {};
  for (const id of catalogue) if (!have.has(id)) missing[id] = reasons.get(id) ?? 'not baked yet';
  return missing;
};

/** FR3 — `<id>.json`, its `<id>.c<k>.json` chunks its `<id>.terrain.json` and `<id>.buildings.json` for every id no longer in the catalogue. */
export const prunableFiles = (fileNames, catalogue) => {
  const keep = new Set(catalogue);
  return fileNames.filter((name) => {
    const match = /^([^.]+)(?:\.c\d+|\.terrain|\.buildings)?\.json$/.exec(name);
    return match !== null && match[1] !== 'index' && !keep.has(match[1]);
  });
};

/** the maintainer 12-13 — a course whose bundle was refreshed this recently is left out of the daily refresh. */
export const REFRESH_FRESH_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The maintainer 12-13 — what the daily job refreshes, in order:
 *   1. new courses (no bundle, and the last published index did not know them),
 *   2. courses with no published bundle (known, but never baked or failed),
 *   3. edited courses (bundle from an older version of the course file).
 * A course refreshed in the past REFRESH_FRESH_DAYS is omitted. An unchanged
 * course keeps its bundle until it is `staleDays` old: then it is refreshed
 * last of all (4.), so it never reaches the client's 180-day limit
 * (LANDSCAPE_BUNDLE_MAX_AGE_DAYS), past which the app ignores a bundle.
 * A bundle the buildings-only trim packed (`trimmedByBuildingsOnly`) is
 * refreshed before the stale ones, whatever its age.
 *
 * `published`: id → { bakedAt, sourceSha, trimmed? } of the bundles already published.
 * `known`: ids the last published index listed (bundled or missing), or null
 * when there is no index yet. `sourceShas`: id → sha of today's course file
 * (absent when the file could not be read).
 */
/** Refresh an unchanged bundle this old: 30 days inside the client's 180-day limit. */
export const REFRESH_STALE_DAYS = 150;

/**
 * Before the farthest-of-anything trim (2026-12-21), a bundle over its budget
 * lost only buildings, so a city whose trees are mapped one by one with their
 * species, age and girth (Hamburg's street-tree cadastre) lost every one of
 * them: course 124 kept no building at all. Those index entries count trimmed
 * buildings and, unlike today's, no trimmed scenery.
 */
export const trimmedByBuildingsOnly = (trimmed) =>
  trimmed !== undefined && trimmed !== null && (trimmed.buildings ?? 0) > 0 && trimmed.scenery === undefined;

export const refreshPlan = ({ catalogue, published, known, sourceShas, now = Date.now(), freshDays = REFRESH_FRESH_DAYS, staleDays = REFRESH_STALE_DAYS }) => {
  const knownSet = known ? new Set(known) : null;
  const buckets = { new: [], unpublished: [], edited: [], trimmed: [], stale: [] };
  const omitted = {};
  for (const id of catalogue) {
    const bundle = published[id];
    if (!bundle) {
      buckets[knownSet && !knownSet.has(id) ? 'new' : 'unpublished'].push(id);
      continue;
    }
    const sha = sourceShas[id];
    const baked = Date.parse(bundle.bakedAt);
    const ageDays = Number.isFinite(baked) ? (now - baked) / DAY_MS : Infinity;
    if (sha !== undefined && sha !== bundle.sourceSha && ageDays >= freshDays) {
      buckets.edited.push(id);
    } else if (trimmedByBuildingsOnly(bundle.trimmed)) {
      buckets.trimmed.push(id);
    } else if (ageDays >= staleDays) {
      buckets.stale.push(id);
    } else if (sha === undefined) {
      omitted[id] = 'course file unreadable, bundle kept';
    } else if (sha === bundle.sourceSha) {
      omitted[id] = 'unchanged';
    } else {
      omitted[id] = `refreshed ${bundle.bakedAt}, within ${freshDays} days`;
    }
  }
  const order = [
    ...buckets.new.map((id) => ({ id, reason: 'new' })),
    ...buckets.unpublished.map((id) => ({ id, reason: 'unpublished' })),
    ...buckets.edited.map((id) => ({ id, reason: 'edited' })),
    ...buckets.trimmed.map((id) => ({ id, reason: 'trimmed' })),
    ...buckets.stale.map((id) => ({ id, reason: 'stale' })),
  ];
  return { order, omitted };
};
