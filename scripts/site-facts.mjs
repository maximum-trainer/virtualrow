// #1764 Phase 7 — rewrites src/lib/domain/siteFacts.generated.ts from the
// engine's tables. The writing is done by siteFactsGenerated.test.ts (so no
// script imports src/, per the dependency rule); this only sets its switch.
import { spawnSync } from 'node:child_process';

const run = spawnSync('npx', ['vitest', 'run', 'src/__tests__/siteFactsGenerated.test.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, SITE_FACTS_WRITE: '1' },
});
process.exit(run.status ?? 1);
