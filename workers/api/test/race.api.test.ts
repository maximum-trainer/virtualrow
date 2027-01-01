// #1143 — race REST: create, read, join. Signed-in only (maintainer 12-12).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  host: { id: '1', name: 'Hana', email: 'h@example.test' },
  a: { id: '2', name: 'Ada', email: 'a@example.test' },
};

let env: Env;
let handler: ReturnType<typeof createHandler>;

const call = (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return handler.fetch(
    new Request(`https://api.test${path}`, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    env,
  );
};

beforeEach(() => {
  env = { DB: migratedDb().d1 };
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => 5_000 });
});

const create = async (body: unknown = { routeId: 'rownative-142', routeName: 'Head of the Charles' }) => {
  const res = await call('/api/races', { method: 'POST', token: 'host', body });
  return { res, race: (await res.json()) as { id: string; distanceM: number; handicaps: boolean; handicapVersion: string | null; entries: { name: string; category: string | null }[]; you: string; hostId: string } };
};

describe('#1143 races API', () => {
  it('refuses a guest', async () => {
    expect((await call('/api/races', { method: 'POST', body: { routeId: 'x' } })).status).toBe(401);
  });

  it('creates a 2,000 m regatta on the host’s route by default', async () => {
    const { res, race } = await create();
    expect(res.status).toBe(201);
    expect(race.distanceM).toBe(2000);
    expect(race.hostId).toBe(race.you);
    expect(race.handicaps).toBe(false);
  });

  it('rejects a bad route, kind or distance', async () => {
    expect((await create({ routeId: '../etc' })).res.status).toBe(400);
    expect((await create({ routeId: 'r', kind: 'sprint' })).res.status).toBe(400);
    expect((await create({ routeId: 'r', distanceM: 50 })).res.status).toBe(400);
  });

  it('lets a signed-in rower join with a category, required when handicaps are on', async () => {
    const { race } = await create({ routeId: 'r', handicaps: true });
    expect(race.handicapVersion).toContain('World Rowing');
    const bare = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: {} });
    expect(bare.status).toBe(400);
    const ok = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: { scullClass: 'W1x', category: 'F' } });
    expect(ok.status).toBe(201);
    const view = (await ok.json()) as { entries: { name: string; category: string }[] };
    expect(view.entries).toEqual([expect.objectContaining({ name: 'Ada', category: 'F' })]);
    const read = await call(`/api/races/${race.id}`, { token: 'host' });
    expect(((await read.json()) as { entries: unknown[] }).entries).toHaveLength(1);
  });

  it('caps a regatta at six lanes', async () => {
    const { race } = await create();
    for (let i = 0; i < 6; i++) {
      TOKENS[`r${i}`] = { id: `10${i}`, name: `R${i}`, email: `r${i}@example.test` };
      expect((await call(`/api/races/${race.id}/entries`, { method: 'POST', token: `r${i}`, body: {} })).status).toBe(201);
    }
    expect((await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: {} })).status).toBe(409);
  });

  it('#1404 (RR-07) FR4 — a regatta on a narrow river takes only the lanes that fit', async () => {
    const { res, race } = await create({ routeId: 'r', maxCrews: 3 });
    expect(res.status).toBe(201);
    expect((race as unknown as { maxCrews: number | null }).maxCrews).toBe(3);
    for (let i = 0; i < 3; i++) {
      TOKENS[`n${i}`] = { id: `20${i}`, name: `N${i}`, email: `n${i}@example.test` };
      expect((await call(`/api/races/${race.id}/entries`, { method: 'POST', token: `n${i}`, body: {} })).status).toBe(201);
    }
    const full = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: {} });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: 'race-full' });
    // Out-of-range caps are refused; none means the format's own limit.
    expect((await create({ routeId: 'r', maxCrews: 0 })).res.status).toBe(400);
    expect((await create({ routeId: 'r', maxCrews: 7 })).res.status).toBe(400);
    expect((await create({ routeId: 'r', maxCrews: 2.5 })).res.status).toBe(400);
    expect(((await create({ routeId: 'r' })).race as unknown as { maxCrews: number | null }).maxCrews).toBeNull();
  });

  it('#1410 (RR-13) FR1 — a race longer than its route is refused; the route length is kept', async () => {
    const over = await create({ routeId: 'r', distanceM: 8000, routeLengthM: 6000 });
    expect(over.res.status).toBe(400);
    expect(over.race).toEqual({ error: 'distance-exceeds-route', routeLengthM: 6000 });
    const ok = await create({ routeId: 'r', distanceM: 6000, routeLengthM: 6000.4 });
    expect(ok.res.status).toBe(201);
    expect((ok.race as unknown as { routeLengthM: number | null }).routeLengthM).toBe(6000);
    expect((await create({ routeId: 'r', routeLengthM: -5 })).res.status).toBe(400);
    expect(((await create({ routeId: 'r' })).race as unknown as { routeLengthM: number | null }).routeLengthM).toBeNull();
  });

  it('#1407 (RR-10) FR2 — a crew joins with its kit, which the entry keeps; a malformed kit is refused', async () => {
    const { race } = await create({ routeId: 'r' });
    const kit = { crew: 'male', top: [0, 0.2, 0.8], shorts: [0, 0, 0], shoes: [1, 1, 1], hair: [0.1, 0.1, 0.1], hat: [1, 1, 1] };
    const bad = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: { appearance: { crew: 'robot' } } });
    expect(bad.status).toBe(400);
    const ok = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: { appearance: kit } });
    expect(ok.status).toBe(201);
    const got = (await ok.json()) as { entries: { appearance?: unknown }[] };
    expect(got.entries[0]!.appearance).toEqual(kit);
  });

  it('#1411 (RR-14) FR3 — the API does not tell "Go" before it is set', async () => {
    const { race } = await create();
    const db = env.DB;
    await db.prepare("UPDATE races SET state = 'racing', go_at_ms = ? WHERE id = ?").bind(5_001, race.id).run();
    const early = (await (await call(`/api/races/${race.id}`, { token: 'a' })).json()) as { goAtMs: number | null };
    expect(early.goAtMs).toBeNull();
    await db.prepare('UPDATE races SET go_at_ms = ? WHERE id = ?').bind(5_000, race.id).run();
    const set = (await (await call(`/api/races/${race.id}`, { token: 'a' })).json()) as { goAtMs: number | null };
    expect(set.goAtMs).toBe(5_000);
  });

  it('#1413 (RR-16) FR3 — a handicapped regatta may start in pursuit; nothing else can', async () => {
    const on = await create({ routeId: 'rownative-142', routeName: 'X', handicaps: true, pursuit: true });
    expect((on.race as unknown as { pursuit: boolean }).pursuit).toBe(true);
    const off = await create({ routeId: 'rownative-142', routeName: 'X', handicaps: false, pursuit: true });
    expect((off.race as unknown as { pursuit: boolean }).pursuit).toBe(false);
    const head = await create({ routeId: 'rownative-142', routeName: 'X', kind: 'head', handicaps: true, pursuit: true });
    expect((head.race as unknown as { pursuit: boolean }).pursuit).toBe(false);
  });

  it('#1413 FR1 — Open is a category a rower can join with', async () => {
    const { race } = await create({ routeId: 'rownative-142', routeName: 'X', handicaps: true });
    const res = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: { scullClass: 'W1x', category: 'Open' } });
    expect(res.status).toBe(201);
    const view = (await res.json()) as { entries: { category: string | null }[] };
    expect(view.entries[0]!.category).toBe('Open');
  });

  it('404s an unknown race', async () => {
    expect((await call('/api/races/00000000-0000-0000-0000-000000000000', { token: 'a' })).status).toBe(404);
  });

  it('#1402 FR1 — a join pokes the race room so the lobby updates', async () => {
    const fetches: string[] = [];
    env = {
      ...env,
      RACE_ROOM: {
        idFromName: (n: string) => n,
        get: () => ({ fetch: async (u: string) => (fetches.push(u), new Response(null, { status: 204 })) }),
      } as unknown as DurableObjectNamespace,
    };
    const { race } = await create({ routeId: 'r' });
    const res = await call(`/api/races/${race.id}/entries`, { method: 'POST', token: 'a', body: { displayName: 'Ada' } });
    expect(res.status).toBe(201);
    expect(fetches).toEqual([`https://race-room.internal/entries?raceId=${race.id}`]);
  });
});


describe('#1430 (RR-15a) FR1 open public races', () => {
  it('lists open public races only, with their entries and schedule, and never "Go"', async () => {
    const listed = (await create({ routeId: 'r1', routeName: 'River', public: true, scheduledAtMs: 9_000 })).race;
    await create({ routeId: 'r2', routeName: 'Link only' });
    const later = (await create({ routeId: 'r3', routeName: 'Canal', public: true, kind: 'head' })).race;
    await call(`/api/races/${listed.id}/entries`, { method: 'POST', token: 'a', body: {} });
    const res = await call('/api/races?state=open', { token: 'a' });
    expect(res.status).toBe(200);
    const { races } = (await res.json()) as { races: Record<string, unknown>[] };
    expect(races.map((r) => r['id'])).toEqual([listed.id, later.id]);
    expect(races[0]).toEqual(
      expect.objectContaining({ routeName: 'River', distanceM: 2000, kind: 'regatta', entries: 1, maxCrews: 6, scheduledAtMs: 9_000 }),
    );
    expect(races[1]).toEqual(expect.objectContaining({ kind: 'head', entries: 0, scheduledAtMs: null }));
    expect(races.every((r) => !('goAtMs' in r))).toBe(true);
  });

  it('drops a race once it is no longer open', async () => {
    const { race } = await create({ routeId: 'r1', public: true });
    const db = (env.DB as unknown as { prepare: (q: string) => { bind: (...a: unknown[]) => { run: () => Promise<unknown> } } });
    await db.prepare("UPDATE races SET state = 'racing' WHERE id = ?").bind(race.id).run();
    const { races } = (await (await call('/api/races?state=open', { token: 'a' })).json()) as { races: unknown[] };
    expect(races).toEqual([]);
  });

  it('needs a sign-in and state=open', async () => {
    expect((await call('/api/races?state=open')).status).toBe(401);
    expect((await call('/api/races', { token: 'a' })).status).toBe(400);
  });

  it('a race is link-only by default and the view says when it starts', async () => {
    const plain = (await create()).race as unknown as Record<string, unknown>;
    expect(plain['public']).toBe(false);
    expect(plain['scheduledAtMs']).toBeNull();
    const timed = (await create({ routeId: 'r', public: true, scheduledAtMs: 65_000 })).race as unknown as Record<string, unknown>;
    expect(timed['public']).toBe(true);
    expect(timed['scheduledAtMs']).toBe(65_000);
  });

  it('refuses a start in the past, not a whole millisecond, or more than a month ahead', async () => {
    for (const scheduledAtMs of [4_000, 5_000, 6_000.5, '6000', 5_000 + 31 * 24 * 3600_000]) {
      const { res, race } = await create({ routeId: 'r', scheduledAtMs });
      expect(res.status).toBe(400);
      expect(race).toEqual({ error: 'invalid-schedule' });
    }
  });
});
