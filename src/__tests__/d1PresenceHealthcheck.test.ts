/**
 * #438 AC15 (NFR7) — the d1 deploy checks live rowers: after the Worker
 * deploys, `/api/presence/counts` must answer 200 with JSON, and a missing
 * `PRESENCE_ID_KEY` is reported as skipped, not failed (maintainer, 15 Dec).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wf = readFileSync(join(process.cwd(), '.github/workflows/d1.yml'), 'utf8');

describe('#438 AC15 — d1.yml checks presence after the deploy', () => {
  it('runs on Worker and migration changes', () => {
    expect(wf).toMatch(/- 'workers\/api\/\*\*'/);
    expect(wf).toMatch(/- 'db\/migrations\/\*\*'/);
  });

  it('curls /api/presence/counts after /health/db, and fails on anything but 200 JSON', () => {
    const health = wf.indexOf('- name: Curl /health/db');
    const counts = wf.indexOf('- name: Curl /api/presence/counts');
    expect(health).toBeGreaterThan(0);
    expect(counts).toBeGreaterThan(health);
    const step = wf.slice(counts, wf.indexOf('- name:', counts + 1));
    expect(step).toMatch(/if \[ "\$code" != "200" \]/);
    expect(step).toMatch(/JSON\.parse/);
  });

  it('treats a missing PRESENCE_ID_KEY as skipped (503 presence-disabled), a set key as 401, anything else as a failure', () => {
    const at = wf.indexOf('- name: Check the presence key is set');
    expect(at).toBeGreaterThan(wf.indexOf('- name: Curl /api/presence/counts'));
    const step = wf.slice(at, wf.indexOf('scheduled-healthcheck:'));
    expect(step).toMatch(/"\$code" = "401"/);
    expect(step).toMatch(/"\$code" = "503" \] && grep -q 'presence-disabled'/);
    expect(step).toMatch(/::notice::PRESENCE_ID_KEY not set/);
    expect(step).toMatch(/exit 1/);
  });

  it('sends a full WebSocket handshake over HTTP/1.1, or the edge drops Upgrade and the Worker answers 426', () => {
    const at = wf.indexOf('- name: Check the presence key is set');
    const step = wf.slice(at, wf.indexOf('scheduled-healthcheck:'));
    expect(step).toMatch(/--http1\.1/);
    expect(step).toMatch(/-H "Connection: Upgrade"/);
    expect(step).toMatch(/-H "Upgrade: websocket"/);
    expect(step).toMatch(/-H "Sec-WebSocket-Version: 13"/);
    expect(step).toMatch(/-H "Sec-WebSocket-Key: /);
  });

  it('matches what the Worker answers: 503 presence-disabled without the key, before any sign-in', () => {
    const worker = readFileSync(join(process.cwd(), 'workers/api/src/worker.ts'), 'utf8');
    const ws = worker.slice(worker.indexOf("url.pathname.startsWith('/api/presence/ws/')"));
    const disabled = ws.indexOf("{ error: 'presence-disabled' }, { status: 503 }");
    const unauthorized = ws.indexOf("{ error: 'unauthorized' }, { status: 401 }");
    expect(disabled).toBeGreaterThan(0);
    expect(unauthorized).toBeGreaterThan(disabled);
  });
});
