#!/usr/bin/env node
// #1047 AC6: fail when a production build still carries developer surfaces.
// Usage: node scripts/check-prod-bundle.mjs <build-dir>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Strings that only exist inside code gated on DEBUG_TOOLS / testSeamsEnabled,
// so the production bundle's dead-code elimination must have removed them.
export const DEBUG_MARKERS = [
  'Toggle Debug Mode',
  '__PLAYWRIGHT_TESTING',
  '__TEST_SET_GHOST_CHOICE',
  '__VIRTUALROW_SIMULATE_BOUNDARY__',
  '__TEST_REMOTE_ROWERS',
  // The signed-in race lobby journey's local races (sharedRaceStore.testRaceDeps).
  '__TEST_LOCAL_RACE_CREWS',
  // ('local:you', the local race room's crew id, ships since #1516 UX-08 D1: Practice race.)
  // #1424 (RR-26) FR6: the local presence room and its seam.
  '__TEST_LOCAL_PRESENCE',
  'virtualrow-presence-local',
  // #1707: the mocked-Worker seam the partner-link specs use.
  '__VIRTUALROW_TEST_API_BASE_URL',
];

/** @param {{ path: string, text: string }[]} files */
export function findDebugMarkers(files) {
  const hits = [];
  for (const { path, text } of files) {
    if (/(^|\/)smoke(\/|\.html$)/.test(path)) hits.push({ path, marker: 'smoke route' });
    if (!/\.(js|html)$/.test(path)) continue;
    for (const marker of DEBUG_MARKERS) {
      if (text.includes(marker)) hits.push({ path, marker });
    }
  }
  return hits;
}

function walk(dir, root = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(root, full).split('\\').join('/');
    if (statSync(full).isDirectory()) {
      if (name === 'smoke') out.push({ path: `${rel}/`, text: '' });
      walk(full, root, out);
    } else {
      out.push({ path: rel, text: /\.(js|html)$/.test(name) ? readFileSync(full, 'utf8') : '' });
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: check-prod-bundle.mjs <build-dir>');
    process.exit(2);
  }
  const hits = findDebugMarkers(walk(dir));
  if (hits.length > 0) {
    for (const { path, marker } of hits) console.error(`debug surface in production bundle: ${path} (${marker})`);
    process.exit(1);
  }
  console.log(`production bundle clean: no debug surfaces under ${dir}`);
}
