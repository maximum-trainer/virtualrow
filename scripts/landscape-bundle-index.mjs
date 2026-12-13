// #1181 — write index.json beside the published landscape bundles.
//
//   node scripts/landscape-bundle-index.mjs <dir>
//
// One row per <courseId>.json in <dir>: when it was baked, from which
// rownative file, how big it is on the wire, and whether it has a traced
// centreline and a landscape record. For people and tools; the app fetches a
// course's own file and never reads the index.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/landscape-bundle-index.mjs <dir>');
  process.exit(2);
}

const courses = {};
// `<id>.c<k>.json` are the 5 km chunks of a course over 20 km, not bundles.
const isChunk = (name) => /\.c\d+\.json$/.test(name);
const chunkCount = (courseId) => readdirSync(dir).filter((n) => n.startsWith(`${courseId}.c`) && isChunk(n)).length;
for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'index.json' && !isChunk(n)).sort()) {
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
      // Dan 12-13: a bundle baked while Open-Meteo was down has none, and the
      // client then asks Open-Meteo live. The error log lists them.
      elevation: Array.isArray(bundle.elevation) && bundle.elevation.length > 0,
      ...(bundle.trimmed ? { trimmed: bundle.trimmed } : {}),
      ...(bundle.chunks ? { chunks: chunkCount(bundle.courseId) } : {}),
    };
  } catch (error) {
    console.warn(`::warning::${name} is not valid JSON: ${error}`);
  }
}
const schemaVersion = Number(/v(\d+)\/?$/.exec(dir)?.[1] ?? 1);
writeFileSync(join(dir, 'index.json'), `${JSON.stringify({ schemaVersion, writtenAt: new Date().toISOString(), courses }, null, 1)}\n`);
console.log(`index.json: ${Object.keys(courses).length} course(s)`);
