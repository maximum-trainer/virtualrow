/**
 * #1512 UX-04 FR4 — the d1 deploy fails when the challenges list, asked from
 * the site's origin, does not answer 200 with a CORS grant.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wf = readFileSync(join(process.cwd(), '.github/workflows/d1.yml'), 'utf8');

describe('#1512 FR4 — d1.yml checks challenges after the deploy', () => {
  it('asks /api/challenges from the site origin and fails on anything but 200 + CORS + a list', () => {
    const at = wf.indexOf("- name: Challenges answer the site's origin");
    expect(at).toBeGreaterThan(wf.indexOf('- name: Curl /health/db'));
    const step = wf.slice(at, wf.indexOf('- name:', at + 1));
    expect(step).toMatch(/\/api\/challenges\?status=active/);
    expect(step).toMatch(/-H "Origin: \$origin"/);
    expect(step).toMatch(/origin="https:\/\/maximum-trainer\.github\.io"/);
    expect(step).toMatch(/if \[ "\$code" != "200" \]/);
    expect(step).toMatch(/access-control-allow-origin/i);
    expect(step).toMatch(/Array\.isArray\(b\.challenges\)/);
  });
});
