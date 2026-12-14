// #1433 (RR-15d) — time trials through the Worker: created as kind 'trial'
// (stored as a head row with trial = 1), a closing time for one at a time,
// late entries while it is open, and the format read back everywhere.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  h: { id: '1', name: 'Hana', email: 'h@example.test' },
  a: { id: '2', name: 'Ann', email: 'a@example.test' },
};

let env: Env;
let raw: DatabaseSync;
let handler: ReturnType<typeof createHandler>;
const NOW = 1_000_000;

const call = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  const res = await handler.fetch(
    new Request(`https://api.test${path}`, { method: init.method ?? 'GET', headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) }),
    env,
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

beforeEach(() => {
  const db = migratedDb();
  raw = db.raw;
  env = { DB: db.d1 };
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => NOW });
});

const create = (body: Record<string, unknown>) =>
  call('/api/races', { method: 'POST', token: 'h', body: { kind: 'trial', routeId: 'rownative-142', routeName: 'Charles', distanceM: 1000, ...body } });

describe('#1433 (RR-15d) time trials', () => {
  it('creates a one-at-a-time trial, read back as a trial with its closing time', async () => {
    const made = await create({ closesAtMs: NOW + 3_600_000, public: true });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ kind: 'trial', closesAtMs: NOW + 3_600_000 });
    const row = raw.prepare('SELECT kind, trial, closes_at_ms FROM races WHERE id = ?').get(String(made.body['id']));
    expect(row).toEqual({ kind: 'head', trial: 1, closes_at_ms: NOW + 3_600_000 });
    const open = await call('/api/races?state=open', { token: 'a' });
    expect((open.body['races'] as { kind: string }[])[0]!.kind).toBe('trial');
  });

  it('an all-at-once trial has no closing time; other formats ignore one', async () => {
    expect((await create({})).body).toMatchObject({ kind: 'trial', closesAtMs: null });
    const regatta = await create({ kind: 'regatta', closesAtMs: NOW + 1000 });
    expect(regatta.body).toMatchObject({ kind: 'regatta', closesAtMs: null });
  });

  it('refuses a closing time in the past, before the start or over a month ahead', async () => {
    expect((await create({ closesAtMs: NOW - 1 })).body).toEqual({ error: 'invalid-close' });
    expect((await create({ closesAtMs: NOW + 1000, scheduledAtMs: NOW + 2000 })).body).toEqual({ error: 'invalid-close' });
    expect((await create({ closesAtMs: NOW + 40 * 24 * 3_600_000 })).body).toEqual({ error: 'invalid-close' });
    expect((await create({ closesAtMs: 'soon' })).status).toBe(400);
  });

  it('takes entries after the start while open, not once it has closed; an all-at-once trial closes at its start', async () => {
    const solo = String((await create({ closesAtMs: NOW + 3_600_000 })).body['id']);
    raw.prepare("UPDATE races SET state = 'racing' WHERE id = ?").run(solo);
    expect((await call(`/api/races/${solo}/entries`, { method: 'POST', token: 'a', body: {} })).status).toBe(201);
    raw.prepare('UPDATE races SET closes_at_ms = ? WHERE id = ?').run(NOW, solo);
    expect((await call(`/api/races/${solo}/entries`, { method: 'POST', token: 'h', body: {} })).body).toEqual({ error: 'race-closed' });
    const together = String((await create({})).body['id']);
    raw.prepare("UPDATE races SET state = 'racing' WHERE id = ?").run(together);
    expect((await call(`/api/races/${together}/entries`, { method: 'POST', token: 'a', body: {} })).body).toEqual({ error: 'race-closed' });
  });

  it('lists a trial in My races as a trial', async () => {
    const id = String((await create({})).body['id']);
    await call(`/api/races/${id}/entries`, { method: 'POST', token: 'a', body: {} });
    raw.prepare("UPDATE races SET state = 'finished', go_at_ms = ? WHERE id = ?").run(NOW, id);
    raw.prepare("UPDATE race_entries SET status = 'finished', finish_s = 220 WHERE race_id = ?").run(id);
    const mine = await call('/api/races/mine', { token: 'a' });
    expect((mine.body['races'] as { kind: string; place: number }[])[0]).toMatchObject({ kind: 'trial', place: 1 });
  });
});
