import { describe, it, expect, beforeEach } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { MAX_MEDIA_BYTES, runMediaRetention } from '../src/media';
import { migratedDb } from './helpers/sqliteD1';

// #1578 — end-of-row screenshots: uploaded by the athlete, served publicly at
// an unguessable URL the Strava description links, dropped after a year.

const ORIGIN = 'https://maximum-trainer.github.io';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
let env: Env;
let db: ReturnType<typeof migratedDb>;
let now = 1_000;
const handler = createHandler({
  fetchAthlete: async (token) => (token === 'good' ? { id: 'i1', name: 'Ada', email: 'ada@example.com' } : null),
  now: () => now,
});

function put(sessionId: string, body: BodyInit, headers: Record<string, string> = {}) {
  return handler.fetch(
    new Request(`https://api.test/api/media/sessions/${sessionId}`, {
      method: 'PUT',
      headers: { Origin: ORIGIN, Authorization: 'Bearer good', 'Content-Type': 'image/jpeg', ...headers },
      body,
    }),
    env,
  );
}
const get = (path: string) => handler.fetch(new Request(`https://api.test${path}`), env);

beforeEach(() => {
  db = migratedDb();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN };
  now = 1_000;
});

describe('session media (#1578)', () => {
  it('stores a JPEG and serves it at the returned public URL', async () => {
    const res = await put('row-1', JPEG);
    expect(res.status).toBe(201);
    const { url } = (await res.json()) as { url: string };
    expect(url).toMatch(/^https:\/\/api\.test\/media\/[0-9a-f]{32}\.jpg$/);
    const served = await get(new URL(url).pathname);
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/jpeg');
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(JPEG);
  });

  it('replaces a row screenshot under a fresh URL; the old one is gone', async () => {
    const first = ((await (await put('row-1', JPEG)).json()) as { url: string }).url;
    const second = ((await (await put('row-1', JPEG)).json()) as { url: string }).url;
    expect(second).not.toBe(first);
    expect((await get(new URL(first).pathname)).status).toBe(404);
    expect((await get(new URL(second).pathname)).status).toBe(200);
  });

  it('refuses no sign-in, a non-JPEG, the wrong type and an oversized file, storing nothing', async () => {
    expect((await put('r', JPEG, { Authorization: 'Bearer bad' })).status).toBe(401);
    expect((await put('r', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).status).toBe(400);
    expect((await put('r', JPEG, { 'Content-Type': 'image/png' })).status).toBe(415);
    const big = new Uint8Array(MAX_MEDIA_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect((await put('r', big)).status).toBe(413);
    const count = db.raw.prepare('SELECT COUNT(*) AS n FROM session_media').get() as { n: number };
    expect(count.n).toBe(0);
  });

  it('404s an unknown id and a malformed path', async () => {
    expect((await get('/media/0123456789abcdef0123456789abcdef.jpg')).status).toBe(404);
    expect((await get('/media/../etc.jpg')).status).toBe(404);
  });

  it('drops screenshots older than a year', async () => {
    const old = ((await (await put('row-old', JPEG)).json()) as { url: string }).url;
    now = 1_000 + 300 * 24 * 3600 * 1000;
    const fresh = ((await (await put('row-new', JPEG)).json()) as { url: string }).url;
    await runMediaRetention(env.DB, 1_000 + 366 * 24 * 3600 * 1000);
    expect((await get(new URL(old).pathname)).status).toBe(404);
    expect((await get(new URL(fresh).pathname)).status).toBe(200);
  });
});
