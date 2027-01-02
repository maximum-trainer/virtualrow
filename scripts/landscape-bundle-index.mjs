// #1181 — write index.json beside the published landscape bundles.
//
//   node scripts/landscape-bundle-index.mjs <dir>
//
// One row per <courseId>.json in <dir>: when it was baked, from which
// rownative file, how big it is on the wire, and whether it has a traced
// centreline and a landscape record. For people and tools; the app fetches a
// course's own file and never reads the index.
//
// #1327 FR1 / FR3, with `--catalogue <rownative-index.json>`:
//   - `missing` names every established course with no bundle, and why
//     (the failure reason from the shard reports passed with `--reports`);
//   - `--prune` first deletes the bundle and chunks of every course that is
//     no longer in the catalogue.

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { catalogueIds, missingBundles, prunableFiles } from './landscapeCatalogue.mjs';

const argv = process.argv.slice(2);
const dir = argv[0];
if (!dir || dir.startsWith('--')) {
  console.error('usage: node scripts/landscape-bundle-index.mjs <dir> [--catalogue <file>] [--prune] [--reports <report.json>...]');
  process.exit(2);
}
const flag = (name) => argv.indexOf(name);
const cataloguePath = flag('--catalogue') > 0 ? argv[flag('--catalogue') + 1] : null;
const prune = flag('--prune') > 0;
const reportPaths = flag('--reports') > 0 ? argv.slice(flag('--reports') + 1).filter((a) => !a.startsWith('--')) : [];
const catalogue = cataloguePath ? catalogueIds(JSON.parse(readFileSync(cataloguePath, 'utf8'))) : null;

// FR3 — a course that left the catalogue takes its bundle and chunks with it.
if (catalogue && prune) {
  const gone = prunableFiles(readdirSync(dir), catalogue);
  for (const name of gone) rmSync(join(dir, name));
  if (gone.length > 0) console.log(`pruned ${gone.length} file(s) of courses no longer in the catalogue: ${gone.join(', ')}`);
}

const courses = {};
// `<id>.c<k>.json` are the 5 km chunks of a course over 20 km, `<id>.terrain.json` its 30 m terrain,
// `<id>.buildings.json` the buildings seen from it: not bundles.
const isChunk = (name) => /\.c\d+\.json$/.test(name);
const chunkCount = (courseId) => readdirSync(dir).filter((n) => n.startsWith(`${courseId}.c`) && isChunk(n)).length;
for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json' && !isChunk(n) && !n.endsWith('.terrain.json') && !n.endsWith('.buildings.json')).sort()) {
  const text = readFileSync(join(dir, name), 'utf8');
  try {
    const bundle = JSON.parse(text);
    courses[bundle.courseId] = {
      bakedAt: bundle.bakedAt,
      sourceSha: bundle.sourceSha,
      bytes: Buffer.byteLength(text),
      gzBytes: gzipSync(text).length,
      waterway: bundle.waterway !== null,
      landscape: bundle.landscape !== null,
      // the maintainer 12-13: a bundle baked while Open-Meteo was down has none, and the
      // client then asks Open-Meteo live. The error log lists them.
      elevation: Array.isArray(bundle.elevation) && bundle.elevation.length > 0,
      buildings: existsSync(join(dir, `${bundle.courseId}.buildings.json`)),
      terrain: existsSync(join(dir, `${bundle.courseId}.terrain.json`)),
      ...(bundle.trimmed ? { trimmed: bundle.trimmed } : {}),
      ...(bundle.chunks ? { chunks: chunkCount(bundle.courseId) } : {}),
    };
  } catch (error) {
    console.warn(`::warning::${name} is not valid JSON: ${error}`);
  }
}
const schemaVersion = Number(/v(\d+)\/?$/.exec(dir)?.[1] ?? 1);
// FR1 — the catalogue courses with no bundle, each with a reason.
const reports = reportPaths.flatMap((path) => {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
});
const missing = catalogue ? missingBundles(catalogue, Object.keys(courses), reports) : undefined;
writeFileSync(
  join(dir, 'index.json'),
  `${JSON.stringify({ schemaVersion, writtenAt: new Date().toISOString(), ...(catalogue ? { catalogue: catalogue.length } : {}), courses, ...(missing ? { missing } : {}) }, null, 1)}\n`,
);
console.log(`index.json: ${Object.keys(courses).length} course(s)${missing ? `, ${Object.keys(missing).length} of ${catalogue.length} catalogue course(s) missing` : ''}`);
