// StrykerJS mutation-testing config (#588 FR4 / AC4, D3-a).
//
// Scope is deliberately narrow: the WebGPU engine's plan layer, the
// smoothing/physics helper on the engine seam, and the FIT encoder.
// These are the modules where a passing test can silently stop
// exercising behaviour — a hole in the engine's pure CPU plans or in
// the FIT bytes we hand intervals.icu is the exact failure mode the
// pre-#549 black-canvas bug trained us to watch for.
//
// `test:mutation` runs it; `test:mutation:ci` is the gated variant the
// CI workflow calls — it adds a wall-clock cap (NFR3) and tightens the
// non-zero-exit codes.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PLAN = 'src/lib/renderer/plan';
const DOMAIN = 'src/lib/domain';

/**
 * D3-a: engine plan layer + physics-adjacent helpers + FIT encoder, and
 * (#892 D7-a) the modules with property-based tests and every adapter
 * migrated to Effect. Nothing else is mutated.
 *
 * By December 2026 that is ~14,000 mutants, far past one 60-minute job, so
 * the scheduled run splits it into shards (`STRYKER_SHARD`, one matrix job
 * per shard in mutation.yml; the maintainer, 17 Dec). Unset runs the whole scope
 * (`npm run test:mutation` locally).
 *
 * Each group is cut into `parts` shards of about equal source lines, file by
 * file in name order. `parts` comes from the first sharded run on 17 Dec
 * (run 49999788035): minutes each group took or would have taken on a
 * 4-core runner, over a ~35-minute target per shard. A new file joins its
 * group by first letter; when a shard nears the hour, raise its `parts`
 * (and add the new names to mutation.yml; mutationShards.test.ts checks).
 */
const GROUPS = {
  // bankStrip.ts alone ran past the hour (17 Dec): it has shards of its own,
  // by line range (SPLIT_BY_LINES).
  'plan-a-b': { dir: PLAN, first: /^[a-b]/, parts: 6 }, // ~240 min
  'plan-c-f': { dir: PLAN, first: /^[c-f]/, parts: 3 }, // ~75 min
  'plan-g-m': { dir: PLAN, first: /^[g-m]/, parts: 4 }, // ~62 min then; a third ran past the hour (27 Dec)
  'plan-n-r': { dir: PLAN, first: /^[n-r]/, parts: 4 }, // 45 min then; a half ran past the hour with the ripple field (27 Dec)
  'plan-s': { dir: PLAN, first: /^s/, parts: 5 }, // ~115 min (one quarter took 56 min)
  'plan-t-z': { dir: PLAN, first: /^[t-z]/, parts: 3 }, // ~62 min; a half ran past the hour once terrainMesh grew (1 Jan)
  'domain-a-l': { dir: DOMAIN, first: /^[a-l]/, parts: 2 }, // ~60 min with the helpers
  'domain-m-p': { dir: DOMAIN, first: /^[m-p]/, parts: 1 }, // 9 min
  'domain-race': { dir: DOMAIN, first: /^race/, parts: 1 }, // 13 min
  'domain-q-r': { dir: DOMAIN, first: /^(q|r[e-z])/, parts: 1 }, // 25 min
  'domain-s-z': { dir: DOMAIN, first: /^[s-z]/, parts: 1 }, // 7 min
};

const isSource = (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts');

/** Source files under `dir` (any depth, tests excluded), by path. */
const sourcesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && isSource(e.name))
    .map((e) => join(e.parentPath, e.name).split('\\').join('/'))
    .filter((f) => !f.includes('/__tests__/'))
    .sort();

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').length;

/** Cut `files` (in order) into `parts` runs of about equal line count. */
const cut = (files, parts) => {
  const total = files.reduce((n, f) => n + linesOf(f), 0);
  const out = Array.from({ length: parts }, () => []);
  let acc = 0;
  for (const f of files) {
    const lines = linesOf(f);
    const at = Math.min(parts - 1, Math.floor(((acc + lines / 2) / total) * parts));
    out[at].push(f);
    acc += lines;
  }
  return out;
};

/** Files too slow for one shard: mutated in line ranges (`path:from-to`). */
// bankStrip: its middle third took 57 min (17 Dec). gpuGovernor: its shard
// (with grass, ground plane, instance cells) ran past the hour on main.
// terrainMesh: its plan-t-z third still ran past the hour on main (1 Jan).
const SPLIT_BY_LINES = { [`${PLAN}/bankStrip.ts`]: 5, [`${PLAN}/gpuGovernor.ts`]: 2, [`${PLAN}/terrainMesh.ts`]: 3 };

const byLines = (file, parts) => {
  const lines = linesOf(file);
  const step = Math.ceil(lines / parts);
  return Array.from({ length: parts }, (_, i) => `${file}:${i * step + 1}-${Math.min(lines, (i + 1) * step)}`);
};

/** Physics-adjacent helper, FIT encoder, Effect adapter (#588, #892). */
const HELPERS = [
  'src/lib/renderer/engine/distanceSmoother.ts',
  'src/lib/adapters/fitEncoderService.ts',
  // #1714: the record timeline, lap totals, device_info and hrv the encoder writes.
  'src/lib/adapters/fitRowingData.ts',
  'src/lib/utils/coordinateUtils.ts',
  'src/lib/adapters/intervalsIcuActivityService.ts',
];

/** Shard name -> the files it mutates. */
export const MUTATION_SHARDS = (() => {
  const shards = { helpers: HELPERS };
  for (const [name, g] of Object.entries(GROUPS)) {
    // Top-level files by first letter; files in sub-folders go to the group
    // that owns the folder's first letter.
    const files = sourcesUnder(g.dir).filter((f) => g.first.test(f.slice(g.dir.length + 1)) && !(f in SPLIT_BY_LINES));
    const pieces = cut(files, g.parts);
    pieces.forEach((piece, i) => {
      shards[g.parts === 1 ? name : `${name}-${i + 1}`] = piece;
    });
  }
  for (const [file, parts] of Object.entries(SPLIT_BY_LINES)) {
    const stem = file.split('/').pop().replace(/\.ts$/, '').toLowerCase();
    byLines(file, parts).forEach((range, i) => {
      shards[`${stem}-${i + 1}`] = [range];
    });
  }
  return shards;
})();

const mutateScope = (shard) => {
  if (shard === undefined || shard === '') return Object.values(MUTATION_SHARDS).flat();
  const files = MUTATION_SHARDS[shard];
  if (!files) throw new Error(`Unknown STRYKER_SHARD '${shard}': one of ${Object.keys(MUTATION_SHARDS).join(', ')}`);
  return files;
};

/** The whole scope's breaking score (#588 AC4), also read by scripts/mutation-score.mjs. */
export const MUTATION_BREAK = 60;

const shardSuffix = process.env.STRYKER_SHARD ? `-${process.env.STRYKER_SHARD}` : '';

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  reporters: ['html', 'json', 'clear-text', 'progress'],
  testRunner: 'vitest',
  // The unit config with longer test timeouts: instrumented code runs far
  // slower than plain, and one dry-run timeout fails the whole shard (28 Dec).
  vitest: {
    configFile: 'vitest.mutation.config.ts',
  },
  coverageAnalysis: 'perTest',
  // Static mutants land at module-top-level code; our 17-file scope's
  // first run flagged 24% of mutants as static and estimated 70% of
  // the run spent on them. Skipping them trades a small coverage loss
  // for a ~3x speedup — critical for the "every build" directive
  // (D10 override) staying under the CI wall-clock cap. Keep them off
  // unless a specific module's static initialisation becomes the
  // bug source.
  ignoreStatic: true,
  // D3-a: engine plan layer + physics-adjacent helpers + FIT encoder.
  // Nothing else is mutated — StrykerJS runs expand quadratically with
  // the file set and this scope keeps a full run comfortably under the
  // NFR3 cap. Extend with care; a wider scope deserves its own PR.
  mutate: mutateScope(process.env.STRYKER_SHARD),
  // #588 AC4 — baseline survived-mutant count stays in CLAUDE.md.
  // Thresholds here mirror it: the gate flips red when the ratio drops
  // enough that the baseline no longer holds. Starts permissive; raise
  // as surviving mutants are killed.
  thresholds: {
    high: 90,
    low: 70,
    // A shard is a slice, not the scope: the 60% gate is on the whole scope's
    // score, summed from every shard's JSON report by the `score` job in
    // mutation.yml (scripts/mutation-score.mjs). One run (unset) gates itself.
    break: shardSuffix ? null : MUTATION_BREAK,
  },
  jsonReporter: {
    fileName: `reports/mutation/mutation${shardSuffix}.json`,
  },
  htmlReporter: {
    fileName: `reports/mutation/mutation${shardSuffix}.html`,
  },
  // NFR3 — individual spec-run timeout. Keeps a hung mutant from
  // monopolising the wall clock.
  // A mutant that loops costs this on top of its tests; 60 s with dozens of
  // timeouts per shard was minutes of each job (Dec 2026).
  timeoutMS: 10_000,
  // The initial run is the whole related suite under per-test coverage:
  // 9.5 min on a 4-core runner in Dec 2026, past Stryker's 5-minute default,
  // which failed every scheduled run.
  dryRunTimeoutMinutes: 20,
  timeoutFactor: 3,
  // Concurrency defaults to the host's CPU count, which starves CI
  // runners of memory. A conservative cap (`maxTestRunnerReuse` not
  // supported by the vitest runner — rely on concurrency alone).
  concurrency: 4,
  tempDirName: '.stryker-tmp',
  // Keep the HTML report small on disk by only emitting the survived
  // and killed states in detail; untested mutants are summarised.
  logLevel: 'info',
  fileLogLevel: 'warn',
};
