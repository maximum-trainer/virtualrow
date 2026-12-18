import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

/**
 * #1512 UX-04 (D1 AGREED) — rownative's Speed Orders API only answers its own
 * origin, so the site reads it through this Worker. Read-only: GET, the list
 * and one challenge's results, nothing else, cached five minutes.
 */

const ORIGIN = 'https://maximum-trainer.github.io';

let env: Env;
let handler: ReturnType<typeof createHandler>;
let upstream: ReturnType<typeof vi.fn>;

function call(path: string, init: RequestInit = {}, origin: string | null = ORIGIN) {
  const headers = new Headers(init.headers);
  if (origin) headers.set('Origin', origin);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

beforeEach(() => {
  const db = migratedDb();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN };
  upstream = vi.fn(async () =>
    new Response(JSON.stringify({ challenges: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  );
  (globalThis as unknown as { fetch: typeof fetch }).fetch = upstream as unknown as typeof fetch;
  handler = createHandler({ fetchAthlete: async () => null, now: () => 1_000 });
});

describe('/api/challenges', () => {
  it('forwards the list to rownative and lets the site read it, cached 5 minutes', async () => {
    const res = await call('/api/challenges?status=active');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenges: [] });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(String(upstream.mock.calls[0]![0])).toBe('https://rownative.icu/api/challenges?status=active');
  });

  it('names itself to rownative: a fetch with no User-Agent is refused (403 on dev d1)', async () => {
    await call('/api/challenges?status=active');
    const init = upstream.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('User-Agent')).toMatch(/^virtualrow-api \(/);
    expect(headers.get('Accept')).toBe('application/json');
  });

  it('forwards one challenge\'s results', async () => {
    upstream.mockResolvedValueOnce(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    const res = await call('/api/challenges/so-123/results');
    expect(res.status).toBe(200);
    expect(String(upstream.mock.calls[0]![0])).toBe('https://rownative.icu/api/challenges/so-123/results');
  });

  it('gives no CORS grant to another origin', async () => {
    const res = await call('/api/challenges?status=active', {}, 'https://evil.example');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('is GET only', async () => {
    const res = await call('/api/challenges?status=active', { method: 'POST', body: '{}' });
    expect(res.status).toBe(405);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses an unknown status or path', async () => {
    expect((await call('/api/challenges?status=all')).status).toBe(400);
    expect((await call('/api/challenges/a%2F..%2Fx/results')).status).toBe(404);
    expect((await call('/api/challenges/so-1/submit')).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('says what a refusing upstream answered, so the dev healthcheck shows who refused (403 on dev d1)', async () => {
    upstream.mockResolvedValueOnce(
      new Response('<html>error code: 1010 '.padEnd(400, 'x'), {
        status: 403,
        headers: { Server: 'cloudflare', 'cf-mitigated': 'challenge' },
      }),
    );
    const res = await call('/api/challenges?status=active');
    expect(res.status).toBe(502);
    const body = (await res.json()) as { status: number; server: string; mitigated: string; snippet: string };
    expect(body.status).toBe(403);
    expect(body.server).toBe('cloudflare');
    expect(body.mitigated).toBe('challenge');
    expect(body.snippet.startsWith('<html>error code: 1010')).toBe(true);
    expect(body.snippet.length).toBeLessThanOrEqual(160);
  });

  it('passes an upstream failure on as 502, never as an empty list', async () => {
    upstream.mockResolvedValueOnce(new Response('down', { status: 503 }));
    expect((await call('/api/challenges?status=past')).status).toBe(502);
    upstream.mockRejectedValueOnce(new Error('network'));
    expect((await call('/api/challenges?status=past')).status).toBe(502);
  });
});
