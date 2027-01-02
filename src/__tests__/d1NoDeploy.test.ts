/**
 * #1764 Phase 2 — the Worker deploys from maximum-trainer/virtualrow-api,
 * dev and production alike. This repository's d1.yml only tests workers/api
 * and db/migrations while they still live here, so the two repositories
 * never both deploy a Worker. The deploy checks (#438 AC15, #1512 FR4) and
 * their tests moved to virtualrow-api with the deploy.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wf = readFileSync(join(process.cwd(), '.github/workflows/d1.yml'), 'utf8');

describe('#1764 Phase 2 — d1.yml no longer deploys a Worker', () => {
  it('has no deploy, migration or healthcheck job', () => {
    expect(wf).not.toMatch(/wrangler deploy/);
    expect(wf).not.toMatch(/migrations apply \S+ --remote/);
    expect(wf).not.toMatch(/CLOUDFLARE_API_TOKEN/);
    expect(wf).not.toMatch(/schedule:/);
  });

  it('still tests every Worker and migration change', () => {
    expect(wf).toMatch(/- 'workers\/api\/\*\*'/);
    expect(wf).toMatch(/- 'db\/migrations\/\*\*'/);
    expect(wf).toMatch(/worker-tests:/);
    expect(wf).toMatch(/run: npm test/);
  });
});
