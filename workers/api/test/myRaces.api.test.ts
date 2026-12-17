// #1432 (RR-15c) — GET /api/races/mine: the signed-in rower's past races,
// newest first, own entries only, 50 a page, against the migrated schema.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  me: { id: '1', name: 'Dan', email: 'd@example.test' },
  a: { id: '2', name: 'Ann', email: 'a@example.test' },
  b: { id: '3', name: 'Bob', email: 'b@example.test' },
};

let env: Env;
let raw: DatabaseSync;
let clock = 10_000;
let handler: ReturnType<typeof createHandler>;

const call = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  const res = await handler.fetch(
    new Request(`https://api.test${path}`, { method: init.method ?? 'GET', headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) }),
    env,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

interface Mine { id: string; place: number | null; status: string | null; finishSeconds: number | null; adjustedSeconds: number | null; crews: number; atMs: number; routeName: string; kind: string }

beforeEach(() => {
  const db = migratedDb();
  raw = db.raw;
  env = { DB: db.d1 };
  clock = 10_000;
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => clock });
});

const userIdOf = (token: string): string =>
  (raw.prepare('SELECT id FROM users WHERE intervals_icu_id = ?').get(TOKENS[token]!.id) as { id: string }).id;

/** A race the three row, recorded as the room would: [token, status, raw s, adjusted s]. */
const rowed = async (results: [string, string, number | null, number | null][], opts: { handicaps?: boolean; state?: string; goAtMs?: number } = {}) => {
  clock += 1000;
  const made = await call('/api/races', { method: 'POST', token: 'a', body: { kind: 'regatta', routeId: 'rownative-142', routeName: 'Charles', distanceM: 1000, handicaps: opts.handicaps ?? false } });
  const id = String(made.body['id']);
  for (const [token] of results) {
    await call(`/api/races/${id}/entries`, { method: 'POST', token, body: opts.handicaps ? { scullClass: 'M1x', category: 'C' } : {} });
  }
  for (const [token, status, rawS, adj] of results) {
    raw.prepare('UPDATE race_entries SET status = ?, finish_s = ?, adjusted_s = ? WHERE race_id = ? AND user_id = ?').run(status, rawS, adj, id, userIdOf(token));
  }
  raw.prepare('UPDATE races SET state = ?, go_at_ms = ? WHERE id = ?').run(opts.state ?? 'finished', opts.goAtMs ?? clock, id);
  return id;
};

describe('#1432 (RR-15c) My races', () => {
  it('Scenario: two races rowed — 2nd in one, DNF in the other, newest first', async () => {
    const first = await rowed([['a', 'finished', 400, null], ['me', 'finished', 405, null], ['b', 'finished', 410, null]]);
    const second = await rowed([['a', 'finished', 400, null], ['me', 'dnf', null, null]]);
    const res = await call('/api/races/mine', { token: 'me' });
    expect(res.status).toBe(200);
    const races = res.body['races'] as Mine[];
    expect(races.map((r) => r.id)).toEqual([second, first]);
    expect(races[0]).toMatchObject({ place: null, status: 'dnf', crews: 2 });
    expect(races[1]).toMatchObject({ place: 2, status: 'finished', finishSeconds: 405, crews: 3, routeName: 'Charles', kind: 'regatta' });
    expect(res.body['nextPage']).toBeNull();
  });

  it('places a handicapped race on the adjusted time, as the results table does', async () => {
    await rowed([['a', 'finished', 400, 399], ['me', 'finished', 405, 390]], { handicaps: true });
    const races = (await call('/api/races/mine', { token: 'me' })).body['races'] as Mine[];
    expect(races[0]).toMatchObject({ place: 1, finishSeconds: 405, adjustedSeconds: 390 });
  });

  it('lists only my own entries in races that are over', async () => {
    await rowed([['a', 'finished', 400, null], ['b', 'finished', 401, null]]);
    await rowed([['me', 'finished', 400, null]], { state: 'racing' });
    const called = await rowed([['me', 'dns', null, null]], { state: 'abandoned' });
    const races = (await call('/api/races/mine', { token: 'me' })).body['races'] as Mine[];
    expect(races.map((r) => r.id)).toEqual([called]);
  });

  it('pages 50 at a time', async () => {
    const me = await call('/api/races/mine', { token: 'me' });
    expect(me.body['races']).toEqual([]);
    const id = userIdOf('me');
    const insertRace = raw.prepare("INSERT INTO races (id, kind, route_id, route_name, distance_m, host_user_id, handicaps, state, go_at_ms, created_at) VALUES (?, 'regatta', 'r', 'R', 1000, ?, 0, 'finished', ?, 1)");
    const insertEntry = raw.prepare("INSERT INTO race_entries (race_id, user_id, display_name, status, finish_s, joined_at) VALUES (?, ?, 'Dan', 'finished', 400, 1)");
    for (let i = 0; i < 53; i++) {
      const rid = `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
      insertRace.run(rid, id, 1_000 + i);
      insertEntry.run(rid, id);
    }
    const p1 = await call('/api/races/mine', { token: 'me' });
    expect((p1.body['races'] as Mine[]).length).toBe(50);
    expect((p1.body['races'] as Mine[])[0]!.atMs).toBe(1_052);
    expect(p1.body['nextPage']).toBe(2);
    const p2 = await call('/api/races/mine?page=2', { token: 'me' });
    expect((p2.body['races'] as Mine[]).map((r) => r.atMs)).toEqual([1_002, 1_001, 1_000]);
    expect(p2.body['nextPage']).toBeNull();
    expect((await call('/api/races/mine?page=0', { token: 'me' })).status).toBe(400);
  });

  it('needs a signed-in rower', async () => {
    expect((await call('/api/races/mine')).status).toBe(401);
  });
});
