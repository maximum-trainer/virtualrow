/**
 * #1764 Phase 2 — the Worker, its D1 migrations and its deploy live in
 * maximum-trainer/virtualrow-api. Nothing of them stays here to drift, and
 * nothing here deploys a Worker.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('#1764 Phase 2 — the Worker lives in virtualrow-api', () => {
  it('keeps no Worker source, migrations or d1 workflow here', () => {
    expect(existsSync('workers/api')).toBe(false);
    expect(existsSync('db/migrations')).toBe(false);
    expect(existsSync('.github/workflows/d1.yml')).toBe(false);
  });

  it('has no workflow that deploys a Worker', () => {
    const workflows = readdirSync('.github/workflows').filter((f) => f.endsWith('.yml'));
    const deploying = workflows.filter((f) => /^\s*(?:-\s*)?(?:run:\s*)?(?:npx\s+)?wrangler\s+deploy\b|^\s*command:\s*deploy\b/m.test(readFileSync(`.github/workflows/${f}`, 'utf8')));
    expect(deploying).toEqual([]);
  });
});
