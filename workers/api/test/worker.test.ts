import { describe, it, expect, vi } from 'vitest';
import worker, { type Env } from '../src/worker';

function makeEnv(first: () => Promise<unknown>): Env {
  const prepare = vi.fn(() => ({ first })) as unknown as D1PreparedStatement['bind'];
  const db = {
    prepare: (_sql: string) => ({ first }),
  } as unknown as D1Database;
  void prepare;
  return { DB: db, TOKEN_ENCRYPTION_KEY: KEY };
}

/** base64 of 32 bytes: a well-formed token key. */
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

describe('virtualrow-api worker', () => {
  it('GET /health/db returns { ok: true } when SELECT 1 succeeds', async () => {
    const env = makeEnv(async () => ({ ok: 1 }));
    const res = await worker.fetch(new Request('https://worker/health/db'), env);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
  });

  it('GET /health/db returns ok:false when the DB throws', async () => {
    const env = makeEnv(async () => {
      throw new Error('bad things');
    });
    const res = await worker.fetch(new Request('https://worker/health/db'), env);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ ok: false, error: 'bad things' });
  });

  it('GET /health/db returns ok:false when the result is unexpected', async () => {
    const env = makeEnv(async () => ({ ok: 0 }));
    const res = await worker.fetch(new Request('https://worker/health/db'), env);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ ok: false, error: 'unexpected-result' });
  });

  // #1707: with no token key the Worker refuses every saved partner link
  // (503 token-storage-disabled) and the app hides it, so the links were
  // never kept in D1. The deploy check curls this route: it must go red.
  it('GET /health/db fails when TOKEN_ENCRYPTION_KEY is missing', async () => {
    const env = { ...makeEnv(async () => ({ ok: 1 })), TOKEN_ENCRYPTION_KEY: undefined };
    const res = await worker.fetch(new Request('https://worker/health/db'), env);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ ok: false, error: 'token-storage-disabled' });
  });

  it('GET /health/db fails when TOKEN_ENCRYPTION_KEY is not 32 bytes of base64', async () => {
    for (const bad of ['short', btoa('sixteen bytes!!!'), '%%not base64%%']) {
      const env = { ...makeEnv(async () => ({ ok: 1 })), TOKEN_ENCRYPTION_KEY: bad };
      const res = await worker.fetch(new Request('https://worker/health/db'), env);
      expect(res.status, bad).toBe(500);
      await expect(res.json()).resolves.toEqual({ ok: false, error: 'token-key-malformed' });
    }
  });

  it('unknown routes return 404', async () => {
    const env = makeEnv(async () => ({ ok: 1 }));
    const res = await worker.fetch(new Request('https://worker/unknown'), env);
    expect(res.status).toBe(404);
  });

  it('non-GET on /health/db returns 404', async () => {
    const env = makeEnv(async () => ({ ok: 1 }));
    const res = await worker.fetch(
      new Request('https://worker/health/db', { method: 'POST' }),
      env,
    );
    expect(res.status).toBe(404);
  });
});
