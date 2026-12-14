// #1337 (RV-25b) — opt-in rankings per standard piece, by age band and weight
// class, validated server-side against the uploaded 1 Hz stream.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';
import { ageBand, weightClass } from '../src/rankings';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  ada: { id: '1', name: 'Ada Lovelace', email: 'a@example.test' },
  bo: { id: '2', name: 'Bo', email: 'b@example.test' },
};
// 12 Dec 2026, so a rower born 1981 is 45.
const NOW = Date.UTC(2026, 11, 12);

let env: Env;
let handler: ReturnType<typeof createHandler>;
let db: ReturnType<typeof migratedDb>;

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

/** A steady row of `metres` in `seconds`, sampled at 1 Hz. */
const steadyStream = (metres: number, seconds: number) => {
  const out: { t: number; d: number }[] = [];
  for (let t = 0; t <= Math.ceil(seconds); t += 1) out.push({ t, d: Math.min(metres, (metres * t) / seconds) });
  return out;
};

const optIn = (token = 'ada', body: Record<string, unknown> = {}) =>
  call('/api/rankings/me', {
    method: 'PUT',
    token,
    body: { displayName: 'Ada L', birthYear: 1981, sex: 'M', weightKg: 88, ...body },
  });

const submit2k = (token: string, seconds: number, streamSeconds = seconds) =>
  call('/api/rankings/entries', {
    method: 'POST',
    token,
    body: { pieceId: '2k', seconds, achievedAt: NOW, stream: steadyStream(2000, streamSeconds) },
  });

beforeEach(() => {
  db = migratedDb();
  env = { DB: db.d1 };
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => NOW });
});

describe('#1337 categories', () => {
  it('age bands follow Concept2', () => {
    expect(ageBand(1981, NOW)).toBe('40-49');
    expect(ageBand(2010, NOW)).toBe('U19');
    expect(ageBand(1997, NOW)).toBe('19-29');
    expect(ageBand(1930, NOW)).toBe('90+');
  });
  it('weight class follows Concept2 (lightweight men <= 75 kg, women <= 61.5 kg)', () => {
    expect(weightClass('M', 75)).toBe('lightweight');
    expect(weightClass('M', 75.1)).toBe('heavyweight');
    expect(weightClass('F', 61.5)).toBe('lightweight');
    expect(weightClass('F', 62)).toBe('heavyweight');
  });
});

describe('#1337 rankings API', () => {
  it('is off by default: a signed-in rower who has not opted in cannot submit', async () => {
    expect((await call('/api/rankings/me', { token: 'ada' })).status).toBe(404);
    expect((await submit2k('ada', 430)).status).toBe(403);
  });

  it('only signed-in rowers can opt in or submit', async () => {
    expect((await call('/api/rankings/me', { method: 'PUT', body: {} })).status).toBe(401);
    expect((await call('/api/rankings/entries', { method: 'POST', body: {} })).status).toBe(401);
  });

  it('rejects a bad opt-in body', async () => {
    expect((await optIn('ada', { displayName: '' })).status).toBe(400);
    expect((await optIn('ada', { sex: 'X' })).status).toBe(400);
    expect((await optIn('ada', { birthYear: 1800 })).status).toBe(400);
    expect((await optIn('ada', { weightKg: 10 })).status).toBe(400);
  });

  it('Scenario: a verified time is ranked', async () => {
    expect((await optIn()).status).toBe(200);
    const res = await submit2k('ada', 430);
    expect(res.status).toBe(201);
    const table = await call('/api/rankings?piece=2k&sex=M&age=40-49&class=heavyweight');
    expect(table.status).toBe(200);
    const body = (await table.json()) as { entries: { rank: number; displayName: string; seconds: number }[] };
    expect(body.entries).toEqual([expect.objectContaining({ rank: 1, displayName: 'Ada L', seconds: 430 })]);
  });

  it('Scenario: a tampered time is rejected and nothing is stored', async () => {
    await optIn();
    const res = await submit2k('ada', 300, 430);
    expect(res.status).toBe(422);
    const table = (await (await call('/api/rankings?piece=2k&sex=M&age=40-49&class=heavyweight')).json()) as { entries: unknown[] };
    expect(table.entries).toEqual([]);
  });

  it('rejects a stream that is not monotonic, or an impossible pace', async () => {
    await optIn();
    const backwards = steadyStream(2000, 430);
    backwards[100] = { t: 100, d: 10 };
    expect((await call('/api/rankings/entries', { method: 'POST', token: 'ada', body: { pieceId: '2k', seconds: 430, achievedAt: NOW, stream: backwards } })).status).toBe(422);
    // 2k in 4:30 is far under the world record (5:35.8).
    expect((await submit2k('ada', 270)).status).toBe(422);
  });

  it('keeps each rower\'s best only, and orders the table by time', async () => {
    await optIn();
    await optIn('bo', { displayName: 'Bo', birthYear: 1983 });
    await submit2k('ada', 440);
    await submit2k('ada', 450);
    await submit2k('bo', 425);
    const body = (await (await call('/api/rankings?piece=2k&sex=M&age=40-49&class=heavyweight')).json()) as { entries: { rank: number; displayName: string; seconds: number }[] };
    expect(body.entries.map((e) => [e.rank, e.displayName, e.seconds])).toEqual([[1, 'Bo', 425], [2, 'Ada L', 440]]);
  });

  it('a time piece ranks by metres', async () => {
    await optIn();
    const res = await call('/api/rankings/entries', { method: 'POST', token: 'ada', body: { pieceId: '30min', metres: 7200, achievedAt: NOW, stream: steadyStream(7200, 1800) } });
    expect(res.status).toBe(201);
    const body = (await (await call('/api/rankings?piece=30min&sex=M&age=40-49&class=heavyweight')).json()) as { entries: { metres: number }[] };
    expect(body.entries[0]?.metres).toBeCloseTo(7200, 0);
  });

  it('FR4: leaving removes every entry', async () => {
    await optIn();
    await submit2k('ada', 430);
    expect((await call('/api/rankings/me', { method: 'DELETE', token: 'ada' })).status).toBe(204);
    const body = (await (await call('/api/rankings?piece=2k&sex=M&age=40-49&class=heavyweight')).json()) as { entries: unknown[] };
    expect(body.entries).toEqual([]);
    expect((await call('/api/rankings/me', { token: 'ada' })).status).toBe(404);
  });

  it('rejects an unknown table query', async () => {
    expect((await call('/api/rankings?piece=3k&sex=M&age=40-49&class=heavyweight')).status).toBe(400);
  });
});
