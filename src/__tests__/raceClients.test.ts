// #1143 — the races API client and the live race connection.
import { Effect, Exit } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { createRaceApiClient } from '../lib/adapters/raceApiClient';
import { CLOCK_PROBES_ON_CONNECT, connectRaceRoom } from '../lib/adapters/raceRoomClient';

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
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  listeners: Record<string, ((ev: { data?: unknown; code?: number; reason?: string }) => void)[]> = {};
  readonly url: string;
  readonly protocols: string | string[] | undefined;
  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWs.last = this;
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
  });
});
