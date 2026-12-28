import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';

/**
 * The unit config as Stryker runs it (stryker.config.mjs). Stryker instruments
 * every statement of a shard's files, so a test that exercises them runs far
 * slower than plain: the ripple field's grid loops ~100x, and attach-based
 * engine tests that plan a whole scene ran past the 5 s default in the
 * plan-n-r-4 and plan-s-4 shards' dry runs (28 Dec). A dry-run timeout fails
 * the whole shard, so tests get a minute here. A hung mutant is still cut off
 * by Stryker's own timeoutMS / timeoutFactor.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  }),
);
