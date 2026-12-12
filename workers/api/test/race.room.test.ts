// #1143 — the RaceRoom DO: clock probe, host start, readings fan-out, D1 outcome.
import { beforeEach, describe, expect, it } from 'vitest';
import { RaceRoom, parseClientMessage } from '../src/race/raceRoom';
import { START_LEAD_MS } from '../src/race/raceSession';
import { migratedDb } from './helpers/sqliteD1';
import type { DatabaseSync } from 'node:sqlite';

class FakeSocket {
  sent: string[] = [];
  #att: unknown = null;
  readyState = 1;
  send(msg: string): void {
    this.sent.push(msg);
  }
  close(): void {
    this.readyState = 3;
  }
  serializeAttachment(v: unknown): void {
    this.#att = v;
  }
  deserializeAttachment(): unknown {
    return this.#att;
  }
  frames(kind: string): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((f) => f['kind'] === kind);
  }
}

class FakeState {
  #data = new Map<string, unknown>();
  readonly storage = {
    get: async <T>(k: string): Promise<T | undefined> => structuredClone(this.#data.get(k)) as T | undefined,
    put: async (k: string, v: unknown): Promise<void> => void this.#data.set(k, structuredClone(v)),
  };
  #sockets: FakeSocket[] = [];
  acceptWebSocket(ws: FakeSocket): void {
    this.#sockets.push(ws);
  }
  getWebSockets(): FakeSocket[] {
    return this.#sockets.filter((s) => s.readyState < 3);
  }
}

const RACE = '11111111-2222-3333-4444-555555555555';
let raw: DatabaseSync;
let db: D1Database;
let now = 1_000_000;

beforeEach(() => {
  ({ raw, d1: db } = migratedDb());
  now = 1_000_000;
  raw.exec(`
    INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('h', '1', 0, 0), ('a', '2', 0, 0), ('x', '3', 0, 0);
    INSERT INTO races (id, kind, route_id, route_name, distance_m, host_user_id, created_at) VALUES ('${RACE}', 'regatta', 'r', 'River', 500, 'h', 0);
    INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'a', 'Ada', 0);
  `);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).WebSocketPair = class {
    0 = new FakeSocket();
    1 = new FakeSocket();
  };
});

const room = () => {
  const state = new FakeState();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = new RaceRoom(state as any, { DB: db }, () => now);
  return { r, state };
};

const join = async (r: RaceRoom, state: FakeState, user: string): Promise<FakeSocket> => {
  const res = await r.handleUpgrade(user, RACE);
  expect(typeof res).toBe('object');
  return state.getWebSockets().at(-1)!;
};

const say = (r: RaceRoom, ws: FakeSocket, msg: unknown) => r.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(msg));

describe('#1143 RaceRoom', () => {
  it('admits the host and entrants only', async () => {
    const { r } = room();
    await expect(r.handleUpgrade('x', RACE)).resolves.toBe('not-entered');
    await expect(r.handleUpgrade('a', '99999999-2222-3333-4444-555555555555')).resolves.toBe('unknown');
  });

  it('answers a clock probe with server time (FR1)', async () => {
    const { r, state } = room();
    const ws = await join(r, state, 'a');
    await say(r, ws, { kind: 'ping', sentMs: 42 });
    expect(ws.frames('pong')).toEqual([{ kind: 'pong', sentMs: 42, serverMs: now }]);
  });

  it('only the host starts; Go is broadcast and stored', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, ada, { kind: 'start' });
    expect(ada.frames('state').at(-1)!['goAtMs']).toBeNull();
    await say(r, host, { kind: 'start' });
    expect(ada.frames('state').at(-1)!['goAtMs']).toBe(now + START_LEAD_MS);
    const row = raw.prepare('SELECT state, go_at_ms FROM races WHERE id = ?').get(RACE) as { state: string; go_at_ms: number };
    expect(row).toEqual({ state: 'racing', go_at_ms: now + START_LEAD_MS });
    expect((raw.prepare('SELECT lane FROM race_entries').get() as { lane: number }).lane).toBe(1);
  });

  it('fans out standings and writes the finish to D1 (FR2, FR5)', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, host, { kind: 'start' });
    const go = now + START_LEAD_MS;
    now = go - 100;
    await say(r, ada, { kind: 'reading', metres: 0, paceSPer500: null });
    now = go + 99_000;
    await say(r, ada, { kind: 'reading', metres: 495, paceSPer500: 100 });
    now = go + 100_000;
    await say(r, ada, { kind: 'reading', metres: 505, paceSPer500: 100 });
    expect(host.frames('finish')).toHaveLength(1);
    expect(host.frames('state').at(-1)!['finished']).toBe(true);
    const entry = raw.prepare('SELECT finish_s FROM race_entries').get() as { finish_s: number };
    expect(entry.finish_s).toBeCloseTo(99.5, 6);
    expect((raw.prepare('SELECT state FROM races').get() as { state: string }).state).toBe('finished');
  });

  it('parses only well-formed client messages', () => {
    expect(parseClientMessage({ kind: 'reading', metres: -1 })).toBeNull();
    expect(parseClientMessage({ kind: 'reading', metres: 3, paceSPer500: 'x' })).toEqual({ kind: 'reading', metres: 3, paceSPer500: null });
    expect(parseClientMessage({ kind: 'nope' })).toBeNull();
  });
});
