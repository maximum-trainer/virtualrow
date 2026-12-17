// #1143 — the races API client and the live race connection.
import { Effect, Exit } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { createRaceApiClient, parseOpenRaces } from '../lib/adapters/raceApiClient';
import { CLOCK_PROBES_ON_CONNECT, connectRaceRoom, isRefusal } from '../lib/adapters/raceRoomClient';

const race = { id: 'r1', kind: 'regatta', routeId: 'x', routeName: 'X', distanceM: 2000, hostId: 'h', handicaps: false, handicapVersion: null, state: 'open', goAtMs: null, entries: [], you: 'h' };

describe('raceApiClient (#1143)', () => {
  it('creates a race with the bearer', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(race), { status: 201 }));
    const client = createRaceApiClient({ baseUrl: 'https://api.test/', getToken: () => 'tok', fetch });
    const out = await Effect.runPromise(client.create({ kind: 'regatta', routeId: 'x', routeName: 'X', distanceM: 2000, handicaps: false }));
    expect(out.id).toBe('r1');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/races');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('fails RaceAuthRequired for a guest without calling the Worker', async () => {
    const fetch = vi.fn();
    const client = createRaceApiClient({ baseUrl: 'https://api.test', getToken: () => null, fetch });
    const exit = await Effect.runPromiseExit(client.get('r1'));
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('RaceAuthRequired');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('turns an error body into RaceRejected with its code', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'race-full' }), { status: 409 }));
    const client = createRaceApiClient({ baseUrl: 'https://api.test', getToken: () => 't', fetch });
    const exit = await Effect.runPromiseExit(client.join('r1', {}));
    expect(JSON.stringify(exit)).toContain('race-full');
  });
});

class FakeWs {
  static last: FakeWs;
  static made = 0;
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  listeners: Record<string, ((ev: { data?: unknown; code?: number; reason?: string }) => void)[]> = {};
  readonly url: string;
  readonly protocols: string | string[] | undefined;
  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWs.last = this;
    FakeWs.made += 1;
  }
  send(d: string) {
    this.sent.push(JSON.parse(d) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
    this.emit('close', { code: 1000, reason: '' });
  }
  addEventListener(t: string, l: (ev: { data?: unknown }) => void) {
    (this.listeners[t] ??= []).push(l);
  }
  emit(t: string, ev: { data?: unknown; code?: number; reason?: string } = {}) {
    for (const l of this.listeners[t] ?? []) l(ev);
  }
  open() {
    this.readyState = 1;
    this.emit('open');
  }
  /** The network drops it (or the server refuses it) with `code`. */
  drop(code: number) {
    this.readyState = 3;
    this.emit('close', { code, reason: '' });
  }
  reply(msg: unknown) {
    this.emit('message', { data: JSON.stringify(msg) });
  }
}

describe('raceRoomClient (#1143 FR1)', () => {
  const setup = () => {
    let t = 1000;
    const conn = connectRaceRoom({
      baseUrl: 'https://api.test',
      token: 'tok',
      raceId: 'r1',
      WebSocketCtor: FakeWs as never,
      now: () => t,
      setInterval: () => 0 as never,
      clearInterval: () => undefined,
    });
    return { conn, ws: FakeWs.last, tick: (ms: number) => (t += ms) };
  };

  it('connects over wss with the bearer subprotocol and probes the clock', () => {
    const { ws } = setup();
    expect(ws.url).toBe('wss://api.test/api/races/r1/ws');
    expect(ws.protocols).toEqual(['bearer.tok']);
    ws.open();
    expect(ws.sent.filter((m) => m['kind'] === 'ping')).toHaveLength(CLOCK_PROBES_ON_CONNECT);
  });

  it('lines its clock up with the server from the probes', () => {
    const { conn, ws, tick } = setup();
    ws.open();
    // Server is 60 s ahead; 40 ms round trip.
    tick(40);
    ws.reply({ kind: 'pong', sentMs: 1000, serverMs: 61_020 });
    expect(Math.abs(conn.serverNow() - (1040 + 60_000))).toBeLessThanOrEqual(conn.clockErrorMs()!);
  });

  it('passes state and events to listeners and throttles readings', () => {
    const { conn, ws, tick } = setup();
    ws.open();
    const states: unknown[] = [];
    const events: unknown[] = [];
    conn.onState((s) => states.push(s));
    conn.onEvent((e) => events.push(e));
    ws.reply({ kind: 'state', serverMs: 1, goAtMs: null, finished: false, crews: [], standings: [] });
    ws.reply({ kind: 'false-start', crewId: 'a', count: 1, excluded: false, goAtMs: 9 });
    expect(states).toHaveLength(1);
    expect(events).toHaveLength(1);
    conn.sendReading(10, 120);
    conn.sendReading(11, 120);
    tick(600);
    conn.sendReading(12, 120);
    expect(ws.sent.filter((m) => m['kind'] === 'reading').map((m) => m['metres'])).toEqual([10, 12]);
    conn.start();
    expect(ws.sent.at(-1)).toEqual({ kind: 'start' });
    // #1411 (RR-14) FR1, FR7 — ready and the host's recall; FR7/FR8 events reach the store.
    conn.ready();
    expect(ws.sent.at(-1)).toEqual({ kind: 'ready' });
    conn.recall();
    expect(ws.sent.at(-1)).toEqual({ kind: 'recall' });
    ws.reply({ kind: 'recalled' });
    ws.reply({ kind: 'host-changed', hostId: 'b' });
    expect(events.slice(-2)).toEqual([{ kind: 'recalled' }, { kind: 'host-changed', hostId: 'b' }]);
  });
});

describe('raceRoomClient reconnects (#1399 RR-02)', () => {
  const setup = () => {
    let t = 1000;
    const timers: { at: number; fn: () => void }[] = [];
    FakeWs.made = 0;
    const conn = connectRaceRoom({
      baseUrl: 'https://api.test',
      token: 'tok',
      raceId: 'r1',
      WebSocketCtor: FakeWs as never,
      now: () => t,
      setInterval: () => 0 as never,
      clearInterval: () => undefined,
      setTimeout: (fn, ms) => (timers.push({ at: t + ms, fn }), timers.length as never),
      clearTimeout: (h) => {
        timers.splice(Number(h) - 1, 1, { at: Infinity, fn: () => undefined });
      },
    });
    const advance = (ms: number) => {
      const until = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        t = due.at;
        due.at = Infinity;
        due.fn();
      }
      t = until;
    };
    return { conn, advance };
  };

  it('Scenario: socket drops mid-race — a new socket opens within 1 s and the next reading reaches the room', () => {
    const { conn, advance } = setup();
    const statuses: string[] = [];
    conn.onStatus((s) => statuses.push(s));
    FakeWs.last.open();
    expect(conn.status()).toBe('open');
    conn.sendReading(500, 110);
    FakeWs.last.drop(1006);
    expect(conn.status()).toBe('reconnecting');
    conn.sendReading(505, 110); // offered while the socket is down
    advance(1000);
    expect(FakeWs.made).toBe(2);
    const second = FakeWs.last;
    second.open();
    expect(statuses).toEqual(['open', 'reconnecting', 'open']);
    // FR3 — fresh clock probes, and the latest reading sent at once.
    expect(second.sent.filter((m) => m['kind'] === 'ping')).toHaveLength(CLOCK_PROBES_ON_CONNECT);
    expect(second.sent.filter((m) => m['kind'] === 'reading').map((m) => m['metres'])).toEqual([505]);
  });

  it('backs off 0.5, 1, 2, 4 s, then every 5 s, until close()', () => {
    const { conn, advance } = setup();
    const gaps = [500, 1000, 2000, 4000, 5000, 5000];
    for (const gap of gaps) {
      const before = FakeWs.made;
      FakeWs.last.drop(1006);
      advance(gap - 1);
      expect(FakeWs.made).toBe(before);
      advance(1);
      expect(FakeWs.made).toBe(before + 1);
    }
    FakeWs.last.drop(1006);
    conn.close();
    const made = FakeWs.made;
    advance(60_000);
    expect(FakeWs.made).toBe(made);
    expect(conn.status()).toBe('closed');
  });

  it('a successful open resets the backoff', () => {
    const { advance } = setup();
    FakeWs.last.drop(1006);
    advance(500);
    FakeWs.last.drop(1006);
    advance(1000);
    FakeWs.last.open();
    const before = FakeWs.made;
    FakeWs.last.drop(1006);
    advance(500);
    expect(FakeWs.made).toBe(before + 1);
  });

  it('FR2 — a refusal stops the retries and says why', () => {
    const { conn, advance } = setup();
    FakeWs.last.drop(4403);
    advance(60_000);
    expect(FakeWs.made).toBe(1);
    expect(conn.status()).toBe('closed');
    expect(conn.refusal()).toBe('not-entered');
    expect(isRefusal(4401)).toBe(true);
    expect(isRefusal(1006)).toBe(false);
  });
});


describe('#1430 (RR-15a) FR1 the open races', () => {
  it('asks for the open public races and keeps only well-formed rows', async () => {
    const good = { id: 'o1', kind: 'head', routeId: 'y', routeName: 'Y', distanceM: 5000, handicaps: true, entries: 3, maxCrews: 20, scheduledAtMs: 9 };
    const body = { races: [good, { ...good, id: 7 }, { ...good, kind: 'sprint' }, 'junk', { ...good, id: 'o2', scheduledAtMs: 'soon' }] };
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    const client = createRaceApiClient({ baseUrl: 'https://api.test', getToken: () => 't', fetch });
    const out = await Effect.runPromise(client.listOpen());
    expect(out).toEqual([good, { ...good, id: 'o2', scheduledAtMs: null }]);
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('https://api.test/api/races?state=open');
  });

  it('reads a body with no list as no races', () => {
    expect(parseOpenRaces({})).toEqual([]);
    expect(parseOpenRaces(null)).toEqual([]);
  });
});
