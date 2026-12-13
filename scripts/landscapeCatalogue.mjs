// #1327 FR1-FR3 — what the landscape bake owes the rownative catalogue.
// Pure helpers, shared by landscape-bundle-index.mjs, landscape-catalogue-diff.mjs
// and their tests (src/__tests__/landscapeCatalogue.test.ts).

/** D3 (Dan 12-13, as recommended): only established courses, as the app lists. */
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

/** FR3 — `<id>.json` and its `<id>.c<k>.json` chunks for every id no longer in the catalogue. */
export const prunableFiles = (fileNames, catalogue) => {
  const keep = new Set(catalogue);
  return fileNames.filter((name) => {
    const match = /^([^.]+)(?:\.c\d+)?\.json$/.exec(name);
    return match !== null && match[1] !== 'index' && !keep.has(match[1]);
  });
};
