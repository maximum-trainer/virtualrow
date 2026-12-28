// #588 AC4 — the whole-scope mutation score of a sharded run (maintainer, 17 Dec
// 2026: split across parallel jobs). Each shard writes a Stryker JSON report
// (mutation-<shard>.json); this sums their mutants and fails under the
// breaking score in stryker.config.mjs, as one unsharded run would. A
// missing shard report fails too: a shard that timed out tested nothing.
//
//   node scripts/mutation-score.mjs <reports dir>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DETECTED = new Set(['Killed', 'Timeout']);
const UNDETECTED = new Set(['Survived', 'NoCoverage']);

/** Mutant counts of one Stryker JSON report. */
export const countMutants = (report) => {
  const counts = { detected: 0, undetected: 0 };
  for (const file of Object.values(report.files ?? {})) {
    for (const mutant of file.mutants ?? []) {
      if (DETECTED.has(mutant.status)) counts.detected += 1;
      else if (UNDETECTED.has(mutant.status)) counts.undetected += 1;
    }
  }
  return counts;
};

/** Score (0-100) over several reports' counts; null when nothing was tested. */
export const mutationScore = (counts) => {
  const detected = counts.reduce((n, c) => n + c.detected, 0);
  const total = detected + counts.reduce((n, c) => n + c.undetected, 0);
  return total === 0 ? null : (detected / total) * 100;
};

/** Every `mutation-<shard>.json` under `dir`, at any depth (one artifact folder per shard). */
const reportsUnder = (dir) =>
  readdirSync(dir, { recursive: true })
    .map((f) => join(dir, String(f)))
    .filter((f) => /mutation-[a-z0-9-]+\.json$/.test(f) && statSync(f).isFile());

const main = async () => {
  const dir = process.argv[2] ?? 'reports';
  const { MUTATION_SHARDS, MUTATION_BREAK } = await import(pathToFileURL(join(process.cwd(), 'stryker.config.mjs')).href);
  const files = reportsUnder(dir);
  const found = new Set(files.map((f) => f.match(/mutation-([a-z0-9-]+)\.json$/)[1]));
  const missing = Object.keys(MUTATION_SHARDS).filter((s) => !found.has(s));
  const counts = files.map((f) => countMutants(JSON.parse(readFileSync(f, 'utf8'))));
  const score = mutationScore(counts);
  console.log(`Shard reports: ${found.size} of ${Object.keys(MUTATION_SHARDS).length}`);
  console.log(`Whole-scope mutation score: ${score === null ? 'n/a' : score.toFixed(2)} (break ${MUTATION_BREAK})`);
  if (missing.length > 0) {
    console.error(`Missing shard reports: ${missing.join(', ')}`);
    process.exit(1);
  }
  if (score === null || score < MUTATION_BREAK) process.exit(1);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
