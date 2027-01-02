/**
 * #1764 Phase 2 — the dev Worker deploys from maximum-trainer/virtualrow-api.
 * This repository's d1.yml deploys production only (from main), so the two
 * repositories never both deploy the dev Worker.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wf = readFileSync(join(process.cwd(), '.github/workflows/d1.yml'), 'utf8');

function deployJobCondition(): string {
  const at = wf.indexOf('  migrate-and-deploy:');
  expect(at).toBeGreaterThan(-1);
  const next = wf.indexOf('\n  scheduled-healthcheck:', at);
  const job = wf.slice(at, next);
  const line = job.split('\n').find((l) => l.trim().startsWith('if:'));
  expect(line).toBeDefined();
  return line ?? '';
}

describe('#1764 Phase 2 — d1.yml no longer deploys the dev Worker', () => {
  it('runs migrate-and-deploy only on main', () => {
    expect(deployJobCondition()).toContain("github.ref == 'refs/heads/main'");
  });

  it('still tests every Worker change', () => {
    expect(wf).toMatch(/worker-tests:\n\s+if: github\.event_name != 'schedule'/);
  });
});
