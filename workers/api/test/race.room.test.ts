// #1143 — the RaceRoom DO: clock probe, host start, readings fan-out, D1 outcome.
import { beforeEach, describe, expect, it } from 'vitest';
import { RaceRoom, parseClientMessage } from '../src/race/raceRoom';
import { HOST_AWAY_MS, START_LEAD_MS } from '../src/race/raceSession';
import { GO_INTERVAL_MAX_MS, GO_INTERVAL_MIN_MS, GO_TO_START_MS } from '../../../src/lib/domain/race';
import { migratedDb } from './helpers/sqliteD1';
import type { DatabaseSync } from 'node:sqlite';

class FakeSocket {
  sent: string[] = [];
  #att: unknown = null;
  readyState = 1;
  send(msg: string): void {
    this.sent.push(msg);
  }
  closedWith: { code?: number; reason?: string } | null = null;
  accept(): void {
    this.readyState = 1;
  }
  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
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
    setAlarm: async (at: number): Promise<void> => void (this.alarmAt = at),
    deleteAlarm: async (): Promise<void> => void (this.alarmAt = null),
  };
  alarmAt: number | null = null;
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
  // #1411 — a fixed "Attention" to "Go" interval (3 s) so "Go" is known to the tests.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = new RaceRoom(state as any, { DB: db }, () => now, () => 0.5);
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
    // #1411 FR3 — "Attention" is told; "Go" only once it is set.
    expect(ada.frames('state').at(-1)!['goAtMs']).toBeNull();
    expect(ada.frames('state').at(-1)!['attentionAtMs']).toBe(now + GO_TO_START_MS);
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
    // #1398 — readings keep coming (a 99 s silence would make Ada DNS / DNF).
    for (let t = 1; t <= 98; t++) {
      now = go + t * 1000;
      // #1411 FR5 — 3 m at 1 s: inside a standing start.
      await say(r, ada, { kind: 'reading', metres: t * 5 - 2, paceSPer500: 100 });
    }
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

  it('#1525 (UX-17) FR1: stores each crew\'s average split and rate at its finish', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, host, { kind: 'start' });
    const go = now + START_LEAD_MS;
    now = go - 100;
    await say(r, ada, { kind: 'reading', metres: 0, paceSPer500: null });
    for (let t = 1; t <= 98; t++) {
      now = go + t * 1000;
      await say(r, ada, { kind: 'reading', metres: t * 5 - 2, paceSPer500: 100, spm: t % 2 === 0 ? 30 : 32, strokePhase: 0, driveRatio: 0.4 });
    }
    now = go + 99_000;
    await say(r, ada, { kind: 'reading', metres: 495, paceSPer500: 100, spm: 30, strokePhase: 0, driveRatio: 0.4 });
    now = go + 100_000;
    await say(r, ada, { kind: 'reading', metres: 505, paceSPer500: 100, spm: 32, strokePhase: 0, driveRatio: 0.4 });
    const entry = raw.prepare('SELECT finish_s, avg_split_s, avg_rate FROM race_entries').get() as { finish_s: number; avg_split_s: number; avg_rate: number };
    // 500 m in 99.5 s: 1:39.5 /500m; rates alternate 30 / 32.
    expect(entry.avg_split_s).toBeCloseTo(entry.finish_s, 6);
    expect(entry.avg_rate).toBe(31);
  });

  it('parses only well-formed client messages', () => {
    expect(parseClientMessage({ kind: 'reading', metres: -1 })).toBeNull();
    expect(parseClientMessage({ kind: 'reading', metres: 3, paceSPer500: 'x' })).toEqual({ kind: 'reading', metres: 3, paceSPer500: null });
    expect(parseClientMessage({ kind: 'nope' })).toBeNull();
  });

  it('#1398 Scenario: one crew stops — DNF after 60 s silent, race-finished broadcast, races.state finished', async () => {
    raw.exec(`INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'x', 'Xan', 1)`);
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    const xan = await join(r, state, 'x');
    await say(r, host, { kind: 'start' });
    const go = now + START_LEAD_MS;
    now = go - 100;
    await say(r, ada, { kind: 'reading', metres: 0, paceSPer500: null });
    await say(r, xan, { kind: 'reading', metres: 0, paceSPer500: null });
    for (let t = 1; t <= 101; t++) {
      now = go + t * 1000;
      await say(r, ada, { kind: 'reading', metres: t * 5 - 2, paceSPer500: 100 });
      if (t === 1) await say(r, xan, { kind: 'reading', metres: 3, paceSPer500: 120 });
    }
    // Xan has been silent since go + 1 s: the alarm is set for go + 61 s and has passed.
    expect(host.frames('finish')).toHaveLength(1);
    expect(host.frames('dnf')).toEqual([{ kind: 'dnf', crewId: 'x' }]);
    expect(host.frames('race-finished')).toHaveLength(1);
    expect((raw.prepare('SELECT state FROM races').get() as { state: string }).state).toBe('finished');
    expect(raw.prepare("SELECT status FROM race_entries WHERE user_id = 'x'").get()).toEqual({ status: 'dnf' });
    expect(raw.prepare("SELECT status FROM race_entries WHERE user_id = 'a'").get()).toEqual({ status: 'finished' });
    expect(state.alarmAt).toBeNull();
  });

  it('#1398 Scenario: nobody is connected — the alarm closes the race at the time limit and D1 holds the result', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    await say(r, host, { kind: 'start' });
    const go = now + START_LEAD_MS;
    // #1411 FR3 — the room wakes for "Attention" first, then "Go", then the DNS clock.
    expect(state.alarmAt).toBe(now + GO_TO_START_MS);
    for (const ws of state.getWebSockets()) ws.close();
    now = go + 30_000;
    await r.alarm();
    expect((raw.prepare('SELECT state FROM races').get() as { state: string }).state).toBe('finished');
    expect(raw.prepare("SELECT status FROM race_entries WHERE user_id = 'a'").get()).toEqual({ status: 'dns' });
    expect(state.alarmAt).toBeNull();
  });

  it('#1398 FR6 — the host abandons the race; D1 records abandoned', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, ada, { kind: 'abandon' });
    expect((raw.prepare('SELECT state FROM races').get() as { state: string }).state).toBe('open');
    await say(r, host, { kind: 'abandon' });
    expect(ada.frames('race-abandoned')).toHaveLength(1);
    expect(ada.frames('state').at(-1)!['abandoned']).toBe(true);
    expect((raw.prepare('SELECT state FROM races').get() as { state: string }).state).toBe('abandoned');
    // Re-reading the open race from D1 keeps it off: the host cannot start it.
    await say(r, host, { kind: 'start' });
    expect(ada.frames('state').at(-1)!['goAtMs']).toBeNull();
  });

  it('#1403 FR6 — "Row it again" announces the next race to everyone in the old room', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, host, { kind: 'abandon' });
    const next = '00000000-0000-4000-8000-0000000000aa';
    await say(r, ada, { kind: 'announce', raceId: next });
    expect(host.frames('next-race')).toEqual([{ kind: 'next-race', raceId: next, by: 'a' }]);
    expect(host.frames('state').at(-1)!['nextRaceId']).toBe(next);
  });

  it('#1407 (RR-10) FR1 — relays a reading’s stroke; a malformed stroke is dropped, the reading kept', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, host, { kind: 'start' });
    const go = now + START_LEAD_MS;
    now = go - 100;
    await say(r, ada, { kind: 'reading', metres: 0, paceSPer500: null });
    now = go + 1000;
    await say(r, ada, { kind: 'reading', metres: 3, paceSPer500: 100, spm: 34, strokePhase: 0.5, driveRatio: 0.4 });
    const crew = () => (host.frames('state').at(-1)!['crews'] as Record<string, unknown>[]).find((c) => c['id'] === 'a')!;
    expect(crew()['stroke']).toEqual({ spm: 34, strokePhase: 0.5, driveRatio: 0.4, atMs: now });
    now = go + 2000;
    await say(r, ada, { kind: 'reading', metres: 8, paceSPer500: 100, spm: 400, strokePhase: 7, driveRatio: -1 });
    expect(crew()['metres']).toBe(8);
    expect((crew()['stroke'] as { atMs: number }).atMs).toBe(go + 1000);
  });

  it('#1407 FR2 — a new socket hears every crew’s kit; ordinary updates leave it out', async () => {
    const kit = { crew: 'female', top: [1, 0, 0], shorts: [0, 0, 0], shoes: [1, 1, 1], hair: [0.2, 0.1, 0], hat: [0, 0, 1] };
    raw.prepare('UPDATE race_entries SET appearance = ? WHERE user_id = ?').run(JSON.stringify(kit), 'a');
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = (host.frames('state').at(-1)!['crews'] as Record<string, unknown>[]).find((c) => c['id'] === 'a')!;
    expect(ada['appearance']).toEqual(kit);
    const adaWs = await join(r, state, 'a');
    await say(r, host, { kind: 'start' });
    const after = (adaWs.frames('state').at(-1)!['crews'] as Record<string, unknown>[]).find((c) => c['id'] === 'a')!;
    expect(after['appearance']).toBeUndefined();
  });

  it('#1399 FR2 — refuses a socket with a 44xx close code the client will not retry', async () => {
    const pairs: FakeSocket[][] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).WebSocketPair = class {
      0 = new FakeSocket();
      1 = new FakeSocket();
      constructor() {
        pairs.push([this[0], this[1]]);
      }
    };
    const RealResponse = globalThis.Response;
    // Node's Response refuses status 101; the Workers runtime allows it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).Response = class {
      readonly status: number;
      constructor(_body: unknown, init: { status: number }) {
        this.status = init.status;
      }
      static json = RealResponse.json.bind(RealResponse);
    };
    try {
      const { r } = room();
      const upgrade = (user: string, race = RACE) =>
        r.fetch(new Request(`https://race-room.internal/connect?userId=${user}&raceId=${race}`, { headers: { Upgrade: 'websocket' } }));
      await upgrade('x');
      expect(pairs.at(-1)![1]!.closedWith).toEqual({ code: 4403, reason: 'not-entered' });
      await upgrade('a', '99999999-2222-3333-4444-555555555555');
      expect(pairs.at(-1)![1]!.closedWith).toEqual({ code: 4404, reason: 'unknown-race' });
    } finally {
      globalThis.Response = RealResponse;
    }
  });

  it('#1400 FR5 — reports who is connected, on open and on close', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const crewOf = (ws: FakeSocket) => (ws.frames('state').at(-1)!['crews'] as { id: string; connected: boolean }[])[0]!;
    expect(crewOf(host)).toMatchObject({ id: 'a', connected: false });
    const ada = await join(r, state, 'a');
    expect(crewOf(host)).toMatchObject({ id: 'a', connected: true });
    ada.close();
    await r.webSocketClose(ada as unknown as WebSocket, 1006, '');
    expect(crewOf(host)).toMatchObject({ id: 'a', connected: false });
  });

  it('#1402 FR1 — a join reloads the entries and broadcasts them before the start', async () => {
    const { r, state } = room();
    const host = await join(r, state, 'h');
    raw.exec(`INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'x', 'Xan', 1)`);
    await r.entriesChanged(RACE);
    expect((host.frames('state').at(-1)!['crews'] as { id: string }[]).map((c) => c.id)).toEqual(['a', 'x']);
  });

  describe('#1411 (RR-14) a fair start', () => {
    it('parses ready and recall; a start never carries the client\'s interval', () => {
      expect(parseClientMessage({ kind: 'ready' })).toEqual({ kind: 'ready' });
      expect(parseClientMessage({ kind: 'recall' })).toEqual({ kind: 'recall' });
      expect(parseClientMessage({ kind: 'start', intervalMs: 2000 })).toEqual({ kind: 'start' });
    });

    it('the room draws the interval: "Go" 2–4 s after "Attention"', async () => {
      for (const u of [0, 0.999]) {
        raw.exec(`UPDATE races SET state = 'open', go_at_ms = NULL`);
        const state = new FakeState();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const r = new RaceRoom(state as any, { DB: db }, () => now, () => u);
        const host = await join(r, state, 'h');
        await say(r, host, { kind: 'start' });
        const goAt = (raw.prepare('SELECT go_at_ms FROM races').get() as { go_at_ms: number }).go_at_ms;
        expect(goAt - now - GO_TO_START_MS).toBe(u === 0 ? GO_INTERVAL_MIN_MS : Math.round(GO_INTERVAL_MIN_MS + 0.999 * (GO_INTERVAL_MAX_MS - GO_INTERVAL_MIN_MS)));
      }
    });

    it('ready marks survive the re-read of the entries before the start; a not-ready crew is DNS', async () => {
      raw.exec(`INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'x', 'Xan', 1)`);
      const { r, state } = room();
      const host = await join(r, state, 'h');
      const ada = await join(r, state, 'a');
      await join(r, state, 'x');
      await say(r, ada, { kind: 'ready' });
      await say(r, host, { kind: 'ping', sentMs: 1 });
      const crews = () => host.frames('state').at(-1)!['crews'] as Record<string, unknown>[];
      expect(crews().map((c) => [c['id'], c['ready']])).toEqual([['a', true], ['x', false]]);
      await say(r, host, { kind: 'start' });
      expect(host.frames('dns')).toEqual([{ kind: 'dns', crewId: 'x' }]);
      expect(raw.prepare("SELECT status, lane FROM race_entries WHERE user_id = 'x'").get()).toEqual({ status: 'dns', lane: null });
    });

    it('FR7 — the host\'s recall opens the race again in D1', async () => {
      const { r, state } = room();
      const host = await join(r, state, 'h');
      const ada = await join(r, state, 'a');
      await say(r, host, { kind: 'start' });
      now += 5000;
      await say(r, host, { kind: 'recall' });
      expect(ada.frames('recalled')).toHaveLength(1);
      expect(raw.prepare('SELECT state, go_at_ms FROM races').get()).toEqual({ state: 'open', go_at_ms: null });
      expect(ada.frames('state').at(-1)!['attentionAtMs']).toBeNull();
    });

    it('FR8 — the host away 30 s before the start: the earliest entrant hosts, in D1 too', async () => {
      const { r, state } = room();
      const host = await join(r, state, 'h');
      const ada = await join(r, state, 'a');
      host.close();
      await r.webSocketClose(host as unknown as WebSocket, 1000, 'bye');
      expect(state.alarmAt).toBe(now + HOST_AWAY_MS);
      now += HOST_AWAY_MS;
      await r.alarm();
      expect(ada.frames('host-changed')).toEqual([{ kind: 'host-changed', hostId: 'a' }]);
      expect(ada.frames('state').at(-1)!['hostId']).toBe('a');
      expect(raw.prepare('SELECT host_user_id FROM races').get()).toEqual({ host_user_id: 'a' });
      await say(r, ada, { kind: 'start' });
      expect(ada.frames('state').at(-1)!['attentionAtMs']).toBe(now + GO_TO_START_MS);
    });
  });

  describe('#1430 (RR-15a) FR2 a scheduled start', () => {
    it('Scenario: a scheduled public race — the alarm calls "Go to the start" with no host action, D1 holds the start', async () => {
      const at = now + 60_000;
      raw.exec(`UPDATE races SET public = 1, scheduled_at_ms = ${at}`);
      raw.exec(`INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'x', 'Xan', 1)`);
      const { r, state } = room();
      // The Worker pokes the room when the race is made: the alarm is set before anyone connects.
      await r.entriesChanged(RACE);
      expect(state.alarmAt).toBe(at);
      const host = await join(r, state, 'h');
      const ada = await join(r, state, 'a');
      const xan = await join(r, state, 'x');
      await say(r, ada, { kind: 'ready' });
      await say(r, xan, { kind: 'ready' });
      expect(host.frames('state').at(-1)!['scheduledAtMs']).toBe(at);
      now = at;
      await r.alarm();
      const last = ada.frames('state').at(-1)!;
      expect(last['attentionAtMs']).toBe(at + GO_TO_START_MS);
      expect(last['scheduledAtMs']).toBeNull();
      expect(raw.prepare('SELECT state FROM races').get()).toEqual({ state: 'racing' });
      expect((raw.prepare("SELECT COUNT(*) AS n FROM race_entries WHERE lane IS NOT NULL").get() as { n: number }).n).toBe(2);
    });

    it('too few ready at the time: the race stays open, the host is told, D1 drops the schedule', async () => {
      const at = now + 60_000;
      raw.exec(`UPDATE races SET scheduled_at_ms = ${at}`);
      const { r, state } = room();
      const host = await join(r, state, 'h');
      const ada = await join(r, state, 'a');
      await say(r, ada, { kind: 'ready' });
      expect(state.alarmAt).toBe(at);
      now = at;
      await r.alarm();
      expect(host.frames('schedule-missed')).toEqual([{ kind: 'schedule-missed', readyCrews: 1 }]);
      expect(raw.prepare('SELECT state, scheduled_at_ms FROM races').get()).toEqual({ state: 'open', scheduled_at_ms: null });
      await say(r, host, { kind: 'start' });
      expect(host.frames('state').at(-1)!['attentionAtMs']).toBe(now + GO_TO_START_MS);
    });
  });
});

describe('#1433 (RR-15d) RaceRoom — a time trial rowed one at a time', () => {
  it('a crew entered after the start joins, says ready, and gets its own start; the trial is a head row with trial = 1', async () => {
    raw.exec(`UPDATE races SET kind = 'head', trial = 1, closes_at_ms = ${now + 3_600_000} WHERE id = '${RACE}'`);
    const { r, state } = room();
    const host = await join(r, state, 'h');
    const ada = await join(r, state, 'a');
    await say(r, ada, { kind: 'ready' });
    await say(r, host, { kind: 'start' });
    const first = ada.frames('state').at(-1)!;
    expect(first['closesAtMs']).toBe(now + 3_600_000);
    // x enters after the start (the API lets a one-at-a-time trial take crews till it closes).
    now += 60_000;
    raw.exec(`INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES ('${RACE}', 'x', 'Xan', ${now})`);
    await r.entriesChanged(RACE);
    const xan = await join(r, state, 'x');
    const waiting = (xan.frames('state').at(-1)!['crews'] as { id: string; awaitingStart: boolean }[]).find((c) => c.id === 'x')!;
    expect(waiting.awaitingStart).toBe(true);
    await say(r, xan, { kind: 'ready' });
    const own = (xan.frames('state').at(-1)!['crews'] as { id: string; awaitingStart: boolean; startOffsetMs: number }[]).find((c) => c.id === 'x')!;
    expect(own.awaitingStart).toBe(false);
    // Its own "Go": 10 s to the start, then the room's 3 s to "Go", measured from the trial's "Go".
    expect(own.startOffsetMs).toBe(now + GO_TO_START_MS + 3000 - (first['attentionAtMs'] as number) - 3000);
  });
});
