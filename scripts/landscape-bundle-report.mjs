// #1181 — the bake's per-course reports as a Markdown table, for the job summary.
//
//   node scripts/landscape-bundle-report.mjs report-1.json [report-2.json …]

import { readFileSync } from 'node:fs';

const rows = process.argv.slice(2).flatMap((file) => JSON.parse(readFileSync(file, 'utf8')));
const count = (status) => rows.filter((r) => r.status === status).length;
const kb = (bytes) => (bytes ? `${Math.round(bytes / 1024)}` : '');

console.log(`### Landscape bundles: ${count('baked')} baked, ${count('skipped')} skipped, ${count('failed')} failed\n`);
console.log('| course | status | kB gz | points | buildings | drawn | unseen | trimmed | traced | landscape (land cover / built) | elevation | OSM (Geofabrik / live Overpass) | s | note |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows.filter((row) => row.status !== 'skipped')) {
  // the maintainer 12-13 (option 1): how many Overpass queries the Geofabrik extracts answered, and which region.
  const osm = r.osm ? `${r.osm.geofabrik} / ${r.osm.overpass}${r.osm.regions?.length ? ` (${r.osm.regions.join(', ')})` : ''}` : '';
  const landscape = r.landscape ? `${r.landscape.landCover} / ${r.landscape.built}` : r.status === 'baked' ? 'none' : '';
  console.log(
    `| ${r.courseId} | ${r.status} | ${kb(r.gzBytes)}${r.chunks ? ` + ${r.chunks} chunks ≤ ${kb(r.chunkGzBytes)}` : ''} | ${r.points ?? ''} | ${r.buildings ?? ''} | ${r.footprints ?? ''} | ${r.unseenBuildings || ''} | ${r.trimmedBuildings || ''} | ${r.waterway ? 'yes' : r.status === 'baked' ? 'no' : ''} | ${landscape} | ${r.elevation === false ? 'missing' : r.elevation ? 'yes' : ''} | ${osm} | ${r.seconds ?? ''} | ${(r.reason ?? '').replace(/\|/g, '/').slice(0, 120)} |`,
  );
}
