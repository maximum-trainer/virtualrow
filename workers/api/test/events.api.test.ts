// #1431 (RR-15b) — regatta events through the Worker: enter, draw heats,
// advance to the final, against the real migrated schema.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  host: { id: '100', name: 'Hana', email: 'h@example.test' },
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c${i + 1}`, { id: String(i + 1), name: `Crew ${i + 1}`, email: `c${i + 1}@example.test` }])),
};

let env: Env;
let raw: DatabaseSync;
let handler: ReturnType<typeof createHandler>;

const call = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  const res = await handler.fetch(
    new Request(`https://api.test${path}`, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    env,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

interface Crew { id: string; name: string; lane: number | null; place: number | null }
interface RoundView { kind: string; races: { id: string; index: number; state: string; crews: Crew[] }[] }

beforeEach(() => {
  const db = migratedDb();
  raw = db.raw;
  env = { DB: db.d1 };
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => 5_000 });
});

const userIdOf = (token: string): string =>
  (raw.prepare('SELECT id FROM users WHERE intervals_icu_id = ?').get(TOKENS[token]!.id) as { id: string }).id;

/** Row a race in D1 as the room records it: crews finish in the order given. */
/** `offset` keeps two races' times apart (a random race id gave ties now and then). */
const finishRace = (raceId: string, order: readonly string[], offset = 0) => {
  order.forEach((userId, i) => {
    raw.prepare("UPDATE race_entries SET finish_s = ?, status = 'finished' WHERE race_id = ? AND user_id = ?").run(400 + i * 2 + offset * 0.1, raceId, userId);
  });
  raw.prepare("UPDATE races SET state = 'finished' WHERE id = ?").run(raceId);
};

const makeEvent = async (entries: number) => {
  const made = await call('/api/events', { method: 'POST', token: 'host', body: { name: "Men's single", routeId: 'rownative-142', routeName: 'Charles', distanceM: 2000 } });
  expect(made.status).toBe(201);
  const id = String(made.body['id']);
  for (let i = 1; i <= entries; i++) {
    const res = await call(`/api/events/${id}/entries`, { method: 'POST', token: `c${i}`, body: { seedSeconds: 400 + i } });
    expect(res.status).toBe(201);
  }
  return id;
};

describe('#1431 (RR-15b) regatta events', () => {
  it('Scenario: ten entries in one event — two heats of five, the first three of each to a six-lane final, the fastest two in lanes 3 and 4', async () => {
    const id = await makeEvent(10);
    const drawn = await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' });
    expect(drawn.status).toBe(200);
    expect(drawn.body['round']).toBe('heat');
    const heats = (drawn.body['rounds'] as RoundView[])[0]!;
    expect(heats.kind).toBe('heat');
    expect(heats.races.map((r) => r.crews.length)).toEqual([5, 5]);
    // Seeded: the fastest 2,000 m time (crew 1) leads heat 1 from lane 3.
    expect(heats.races[0]!.crews.find((c) => c.id === userIdOf('c1'))!.lane).toBe(3);

    // The round cannot go on until both heats are rowed.
    expect((await call(`/api/events/${id}/advance`, { method: 'POST', token: 'host' })).body).toEqual({ error: 'round-not-finished' });
    // Each heat finishes in lane order 3, 4, 2, 5, 1: the heat-1 winner is a tenth faster than heat 2's.
    heats.races.forEach((race, k) => {
      const byLane = [...race.crews].sort((a, b) => [3, 4, 2, 5, 1, 6].indexOf(a.lane!) - [3, 4, 2, 5, 1, 6].indexOf(b.lane!));
      finishRace(race.id, byLane.map((c) => c.id), k);
    });
    const winners = heats.races.map((race) => {
      const time = (raw.prepare('SELECT MIN(finish_s) AS t FROM race_entries WHERE race_id = ?').get(race.id) as { t: number }).t;
      const winner = race.crews.find((c) => c.lane === 3)!.id;
      return { winner, time };
    }).sort((a, b) => a.time - b.time);

    const advanced = await call(`/api/events/${id}/advance`, { method: 'POST', token: 'host' });
    expect(advanced.status).toBe(200);
    expect(advanced.body['round']).toBe('final');
    const final = (advanced.body['rounds'] as RoundView[]).find((r) => r.kind === 'final')!;
    expect(final.races).toHaveLength(1);
    const lanes = new Map(final.races[0]!.crews.map((c) => [c.id, c.lane]));
    expect(lanes.size).toBe(6);
    expect(lanes.get(winners[0]!.winner)).toBe(3);
    expect(lanes.get(winners[1]!.winner)).toBe(4);
    // The final's lanes are stored with its entries, for the room to use at the start.
    const stored = raw.prepare('SELECT COUNT(*) AS n FROM race_entries WHERE race_id = ? AND lane IS NOT NULL').get(final.races[0]!.id) as { n: number };
    expect(stored.n).toBe(6);

    // After the final, the event is done.
    finishRace(final.races[0]!.id, final.races[0]!.crews.map((c) => c.id));
    const done = await call(`/api/events/${id}/advance`, { method: 'POST', token: 'host' });
    expect(done.body['round']).toBe('done');
    const finalView = (done.body['rounds'] as RoundView[]).find((r) => r.kind === 'final')!;
    expect(finalView.races[0]!.crews.map((c) => c.place).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('six or fewer go straight to a final; only the host draws; no entries after the draw', async () => {
    const id = await makeEvent(4);
    expect((await call(`/api/events/${id}/draw`, { method: 'POST', token: 'c1' })).status).toBe(403);
    const drawn = await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' });
    expect(drawn.body['round']).toBe('final');
    expect((await call(`/api/events/${id}/entries`, { method: 'POST', token: 'c9', body: {} })).body).toEqual({ error: 'event-drawn' });
    expect((await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' })).body).toEqual({ error: 'event-drawn' });
  });

  it('a race of a round is rowed only by the crews it drew', async () => {
    const id = await makeEvent(4);
    const drawn = await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' });
    const raceId = (drawn.body['rounds'] as RoundView[])[0]!.races[0]!.id;
    expect((await call(`/api/races/${raceId}/entries`, { method: 'POST', token: 'c9', body: {} })).body).toEqual({ error: 'event-race' });
    const mine = await call(`/api/races/${raceId}/entries`, { method: 'POST', token: 'c1', body: {} });
    expect(mine.status).toBe(200);
    expect(mine.body['event']).toEqual({ id, round: 'final', index: 0 });
  });

  it('refuses a bad seed time, a lone entry and an unknown event', async () => {
    const made = await call('/api/events', { method: 'POST', token: 'host', body: { routeId: 'r' } });
    const id = String(made.body['id']);
    expect(made.body['name']).toBe('2000 m single sculls');
    expect((await call(`/api/events/${id}/entries`, { method: 'POST', token: 'c1', body: { seedSeconds: 30 } })).body).toEqual({ error: 'invalid-seed' });
    await call(`/api/events/${id}/entries`, { method: 'POST', token: 'c1', body: {} });
    expect((await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' })).body).toEqual({ error: 'too-few-entries' });
    expect((await call('/api/events/11111111-2222-3333-4444-555555555555', { token: 'c1' })).status).toBe(404);
    expect((await call('/api/events', { method: 'POST', body: { routeId: 'r' } })).status).toBe(401);
  });
});

describe('#1526 (UX-18) finding and following an event', () => {
  const make = (body: Record<string, unknown>) =>
    call('/api/events', { method: 'POST', token: 'host', body: { name: "Women's single", routeId: 'rownative-142', routeName: 'Charles', distanceM: 2000, ...body } });

  it('FR1/FR2: a public event is listed while entries are open; a private one is not', async () => {
    const listed = await make({ public: true, entriesCloseAtMs: 9_000 });
    expect(listed.status).toBe(201);
    expect(listed.body).toMatchObject({ public: true, entriesCloseAtMs: 9_000 });
    await make({});
    await call(`/api/events/${String(listed.body['id'])}/entries`, { method: 'POST', token: 'c1', body: {} });
    const open = await call('/api/events', { token: 'c2' });
    expect(open.status).toBe(200);
    const events = open.body['events'] as Record<string, unknown>[];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: listed.body['id'], name: "Women's single", routeName: 'Charles', distanceM: 2000, entries: 1, maxEntries: 24, entriesCloseAtMs: 9_000 });
  });

  it('FR2: a close time must be in the future; after it, entries are closed and the event leaves the list', async () => {
    expect((await make({ entriesCloseAtMs: 4_000 })).body).toEqual({ error: 'invalid-entries-close' });
    const ev = await make({ public: true, entriesCloseAtMs: 6_000 });
    const id = String(ev.body['id']);
    handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => 7_000 });
    expect((await call(`/api/events/${id}/entries`, { method: 'POST', token: 'c1', body: {} })).body).toEqual({ error: 'entries-closed' });
    expect((await call('/api/events', { token: 'c2' })).body['events']).toEqual([]);
  });

  it('FR3: My events lists the events I entered, with my round and lane once drawn', async () => {
    const id = await makeEvent(8);
    const before = await call('/api/events/mine', { token: 'c1' });
    expect(before.body['events']).toEqual([expect.objectContaining({ id, name: "Men's single", round: 'entries', raceId: null, raceRound: null, lane: null })]);
    await call(`/api/events/${id}/draw`, { method: 'POST', token: 'host' });
    const after = (await call('/api/events/mine', { token: 'c1' })).body['events'] as Record<string, unknown>[];
    expect(after[0]).toMatchObject({ id, round: 'heat', raceRound: 'heat', lane: 3 });
    expect(typeof after[0]!['raceId']).toBe('string');
    expect((await call('/api/events/mine', { token: 'c12' })).body['events']).toEqual([]);
  });
});
