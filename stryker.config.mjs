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

const PLAN = 'src/lib/renderer/plan';
const DOMAIN = 'src/lib/domain';
const NOT_TESTS = [`!${PLAN}/**/__tests__/**`, `!${PLAN}/**/*.test.ts`, `!${DOMAIN}/**/__tests__/**`, `!${DOMAIN}/**/*.test.ts`];

/**
 * D3-a: engine plan layer + physics-adjacent helpers + FIT encoder, and
 * (#892 D7-a) the modules with property-based tests and every adapter
 * migrated to Effect. Nothing else is mutated.
 *
 * By December 2026 that is ~14,000 mutants, far past one 60-minute job, so
 * the scheduled run splits it into shards of ~1,500 source lines each (a heavy ~3,300-mutant shard took ~45 min locally)
 * (`STRYKER_SHARD`, one matrix job per shard in mutation.yml). Unset runs the
 * whole scope (`npm run test:mutation` locally). A new file lands in a shard
 * by its first letter; rebalance when one shard nears the cap.
 */
export const MUTATION_SHARDS = {
  'plan-a-b': [`${PLAN}/[a-b]*.ts`],
  'plan-c-f': [`${PLAN}/[c-f]*.ts`],
  'plan-g-m': [`${PLAN}/[g-m]*.ts`],
  'plan-n-r': [`${PLAN}/[n-r]*.ts`],
  'plan-s': [`${PLAN}/s*.ts`],
  'plan-t-z': [`${PLAN}/[t-z]*.ts`, `${PLAN}/*/**/*.ts`],
  'domain-a-l': [
    `${DOMAIN}/[a-l]*.ts`,
    'src/lib/renderer/engine/distanceSmoother.ts',
    'src/lib/adapters/fitEncoderService.ts',
    'src/lib/utils/coordinateUtils.ts',
    'src/lib/adapters/intervalsIcuActivityService.ts',
  ],
  'domain-m-p': [`${DOMAIN}/[m-p]*.ts`],
  // race.ts + raceSession.ts: the heaviest tests in the scope.
  'domain-race': [`${DOMAIN}/race*.ts`],
  'domain-q-r': [`${DOMAIN}/q*.ts`, `${DOMAIN}/r[e-z]*.ts`],
  'domain-s-z': [`${DOMAIN}/[s-z]*.ts`, `${DOMAIN}/*/**/*.ts`],
};

const mutateScope = (shard) => {
  if (shard === undefined || shard === '') return [...Object.values(MUTATION_SHARDS).flat(), ...NOT_TESTS];
  const files = MUTATION_SHARDS[shard];
  if (!files) throw new Error(`Unknown STRYKER_SHARD '${shard}': one of ${Object.keys(MUTATION_SHARDS).join(', ')}`);
  return [...files, ...NOT_TESTS];
};

const shardSuffix = process.env.STRYKER_SHARD ? `-${process.env.STRYKER_SHARD}` : '';

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  reporters: ['html', 'clear-text', 'progress'],
  testRunner: 'vitest',
  // The vitest runner picks up `vitest.config.ts` on its own; nothing to
  // forward here.
  vitest: {
    configFile: 'vitest.config.ts',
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
    break: 60,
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
