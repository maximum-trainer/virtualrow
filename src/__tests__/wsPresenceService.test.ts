// #438 Phase 2d (FR3, FR7): real WebSocket presence adapter.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Effect, Exit } from 'effect';
import {
  WsPresenceService,
  WS_INITIAL_BACKOFF_MS,
  type WebSocketLike,
} from '../lib/adapters/wsPresenceService';
import type { PresenceAuth } from '../lib/adapters/presenceService';

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0; // CONNECTING
  sent: string[] = [];
  readonly url: string;
  readonly protocols: readonly string[];
  readonly listeners: {
    open: Array<() => void>;
    message: Array<(ev: { data: unknown }) => void>;
    close: Array<(ev: { code: number; reason: string }) => void>;
    error: Array<() => void>;
  } = { open: [], message: [], close: [], error: [] };

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = Array.isArray(protocols) ? protocols : protocols ? [protocols] : [];
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }
  close(code = 1000, reason = ''): void {
    this.readyState = 3;
    for (const l of this.listeners.close) l({ code, reason });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(type: any, listener: any): void {
    (this.listeners[type as keyof typeof this.listeners] as unknown[]).push(listener);
  }

  simulateOpen(): void {
    this.readyState = 1;
    for (const l of this.listeners.open) l();
  }
  simulateMessage(data: unknown): void {
    for (const l of this.listeners.message) l({ data });
  }
  simulateClose(code = 1006): void {
    this.readyState = 3;
    for (const l of this.listeners.close) l({ code, reason: '' });
  }
}

const auth: PresenceAuth = {
  getAccessToken: () => 'tok-abc12345',
  getDisplayName: () => 'Ada',
};

function newService(): WsPresenceService {
  return new WsPresenceService({
    baseUrl: 'https://api.test',
    WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
    now: () => 1_000,
  });
}

async function connect(svc: WsPresenceService, routeId = 'demo') {
  const session = await Effect.runPromise(svc.connect(routeId, auth));
  return session;
}

beforeEach(() => {
  FakeSocket.instances = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('WsPresenceService', () => {
  it('opens a WSS to the route endpoint with the bearer subprotocol', async () => {
    const svc = newService();
    await connect(svc);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(FakeSocket.instances[0]!.url).toBe('https://api.test/api/presence/ws/demo');
    expect(FakeSocket.instances[0]!.protocols).toEqual(['bearer.tok-abc12345']);
  });

  it('fails connect when auth returns no token', async () => {
    const svc = newService();
    const result = await Effect.runPromiseExit(
      svc.connect('r', { getAccessToken: () => null, getDisplayName: () => null }),
    );
    expect(Exit.isFailure(result)).toBe(true);
  });

  it('decodes a roster frame into RemoteRowers', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    FakeSocket.instances[0]!.simulateMessage(
      JSON.stringify({
        kind: 'roster',
        tMs: 2_000,
        rowers: [
          { playerId: 'p2', distanceM: 100, speedMps: 4, hueDeg: 120 },
          { playerId: 'p3', distanceM: 50, speedMps: 3, hueDeg: 240, strokeRate: 28 },
        ],
      }),
    );
    const snap = session.getSnapshot();
    expect(snap).toHaveLength(2);
    expect(snap.find((r) => r.playerId === 'p3')?.strokeRate).toBe(28);
  });

  it('carries a rower\'s boat (hull, club blades), and drops only a malformed boat (#1142 FR3)', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    const kit = { crew: 'male', top: [0.1, 0.2, 0.3], shorts: [0.1, 0.2, 0.3], shoes: [0, 0, 0], hair: [0, 0, 0], hat: [0, 0, 0] };
    const boat = { hull: [0.9, 0.4, 0.1], blade: [0.12, 0.3, 0.2], bladeAccent: [0.95, 0.95, 0.94], bladePattern: 'tipBand' };
    FakeSocket.instances[0]!.simulateMessage(
      JSON.stringify({
        kind: 'roster',
        tMs: 2_000,
        rowers: [
          { playerId: 'p2', distanceM: 100, speedMps: 4, hueDeg: 120, appearance: { ...kit, boat } },
          { playerId: 'p3', distanceM: 50, speedMps: 3, hueDeg: 240, appearance: { ...kit, boat: { ...boat, blade: [9, 0, 0] } } },
        ],
      }),
    );
    const snap = session.getSnapshot();
    expect(snap.find((r) => r.playerId === 'p2')?.appearance?.boat).toEqual(boat);
    const p3 = snap.find((r) => r.playerId === 'p3');
    expect(p3?.appearance?.crew).toBe('male');
    expect(p3?.appearance?.boat).toBeUndefined();
  });

  it('drops rowers not mentioned in the next roster', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    FakeSocket.instances[0]!.simulateMessage(
      JSON.stringify({
        kind: 'roster',
        tMs: 1,
        rowers: [
          { playerId: 'p2', distanceM: 1, speedMps: 1, hueDeg: 0 },
          { playerId: 'p3', distanceM: 2, speedMps: 2, hueDeg: 0 },
        ],
      }),
    );
    FakeSocket.instances[0]!.simulateMessage(
      JSON.stringify({ kind: 'roster', tMs: 2, rowers: [{ playerId: 'p2', distanceM: 5, speedMps: 1, hueDeg: 0 }] }),
    );
    const snap = session.getSnapshot();
    expect(snap.map((r) => r.playerId)).toEqual(['p2']);
  });

  it('removes a rower on a leave frame', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    FakeSocket.instances[0]!.simulateMessage(
      JSON.stringify({ kind: 'roster', tMs: 1, rowers: [{ playerId: 'p2', distanceM: 1, speedMps: 1, hueDeg: 0 }] }),
    );
    FakeSocket.instances[0]!.simulateMessage(JSON.stringify({ kind: 'leave', playerId: 'p2' }));
    expect(session.getSnapshot()).toEqual([]);
  });

  it('publishes a valid publish frame when the socket is open', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    await Effect.runPromise(
      svc.publish(session, { routeId: 'demo', distanceM: 123, speedMps: 4, strokeRate: 28 }),
    );
    // #1419 (RR-21) FR2 — the hello goes first, then the publish.
    expect(FakeSocket.instances[0]!.sent).toHaveLength(2);
    expect(JSON.parse(FakeSocket.instances[0]!.sent[0]!)).toEqual({ kind: 'hello', name: 'Ada' });
    const payload = JSON.parse(FakeSocket.instances[0]!.sent[1]!) as Record<string, unknown>;
    expect(payload['kind']).toBe('publish');
    expect(payload['distanceM']).toBe(123);
    expect(payload['speedMps']).toBe(4);
    expect(payload['strokeRate']).toBe(28);
    expect(typeof payload['hueDeg']).toBe('number');
  });

  it('drops a publish silently while the socket is reconnecting', async () => {
    const svc = newService();
    const session = await connect(svc);
    // Not opened yet — readyState is CONNECTING.
    await Effect.runPromise(svc.publish(session, { routeId: 'demo', distanceM: 1, speedMps: 1 }));
    expect(FakeSocket.instances[0]!.sent).toEqual([]);
  });

  it('reconnects after a non-auth close with backoff', async () => {
    const svc = newService();
    await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    FakeSocket.instances[0]!.simulateClose(1006);
    expect(FakeSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(WS_INITIAL_BACKOFF_MS);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('does not reconnect after an auth-failure close (1008)', async () => {
    const svc = newService();
    await connect(svc);
    FakeSocket.instances[0]!.simulateClose(1008);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('close() stops reconnects and clears listeners', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    session.close();
    FakeSocket.instances[0]!.simulateClose(1006);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('ignores a malformed frame rather than throwing', async () => {
    const svc = newService();
    const session = await connect(svc);
    FakeSocket.instances[0]!.simulateOpen();
    FakeSocket.instances[0]!.simulateMessage('not json');
    FakeSocket.instances[0]!.simulateMessage(JSON.stringify({ kind: 'nope' }));
    expect(session.getSnapshot()).toEqual([]);
  });
});

describe('WsPresenceService time base (#1417 RR-19)', () => {
  const row = (playerId: string, tMs: number, distanceM: number) => ({ playerId, tMs, distanceM, speedMps: 4, hueDeg: 0 });

  const open = async (now: () => number) => {
    const svc = new WsPresenceService({
      baseUrl: 'https://api.test',
      WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
      now,
    });
    const session = await Effect.runPromise(svc.connect('demo', auth));
    const sock = FakeSocket.instances[FakeSocket.instances.length - 1]!;
    sock.simulateOpen();
    return { session, sock };
  };

  it('FR2: a row is as old as its own publish, not the roster', async () => {
    const { session, sock } = await open(() => 50_000);
    sock.simulateMessage(JSON.stringify({ kind: 'roster', tMs: 40_000, rowers: [row('A', 1_000, 500), row('B', 40_000, 100)] }));
    const byId = Object.fromEntries(session.getSnapshot().map((r) => [r.playerId, r]));
    expect(byId['A']?.tReceived).toBe(50_000 - 39_000);
    expect(byId['B']?.tReceived).toBe(50_000);
  });

  it('FR2: another rower\'s update does not re-stamp a silent rower', async () => {
    let now = 10_000;
    const { session, sock } = await open(() => now);
    sock.simulateMessage(JSON.stringify({ kind: 'roster', tMs: 10_000, rowers: [row('A', 10_000, 500), row('B', 10_000, 100)] }));
    const before = session.getSnapshot().find((r) => r.playerId === 'A');
    now = 20_000;
    sock.simulateMessage(JSON.stringify({ kind: 'roster', tMs: 20_000, rowers: [row('A', 10_000, 500), row('B', 20_000, 140)] }));
    const after = session.getSnapshot().find((r) => r.playerId === 'A');
    expect(after).toBe(before);
    expect(after?.tReceived).toBe(10_000);
  });

  it('FR2: an older row never replaces a newer sample', async () => {
    let now = 10_000;
    const { session, sock } = await open(() => now);
    sock.simulateMessage(JSON.stringify({ kind: 'roster', tMs: 10_000, rowers: [row('A', 9_500, 480)] }));
    now = 10_100;
    sock.simulateMessage(JSON.stringify({ kind: 'roster', tMs: 10_050, rowers: [row('A', 9_000, 470)] }));
    expect(session.getSnapshot()[0]?.distanceM).toBe(480);
  });

  it('FR6: after 4003 (replaced) it does not reconnect; after 4002 (idle) it does', async () => {
    const { sock } = await open(() => 1_000);
    sock.simulateClose(4003);
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.instances).toHaveLength(1);
    const second = await open(() => 1_000);
    second.sock.simulateClose(4002);
    vi.advanceTimersByTime(WS_INITIAL_BACKOFF_MS + 10);
    expect(FakeSocket.instances).toHaveLength(3);
  });
});

describe('WsPresenceService status and bounds (#1422 RR-24)', () => {
  const open = async () => {
    const svc = new WsPresenceService({
      baseUrl: 'https://api.test',
      WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
      now: () => 1_000,
    });
    const session = await Effect.runPromise(svc.connect('demo', auth));
    return { svc, session, sock: () => FakeSocket.instances[FakeSocket.instances.length - 1]! };
  };

  it('FR1: connecting, live, reconnecting, live again', async () => {
    const { session, sock } = await open();
    const seen: string[] = [];
    session.subscribeStatus?.((s) => seen.push(s));
    expect(session.status?.()).toBe('connecting');
    sock().simulateOpen();
    sock().simulateClose(1006);
    vi.advanceTimersByTime(WS_INITIAL_BACKOFF_MS + 1);
    sock().simulateOpen();
    expect(seen).toEqual(['live', 'reconnecting', 'live']);
  });

  it('FR1: replaced and signed-out end the session', async () => {
    const a = await open();
    a.sock().simulateOpen();
    a.sock().simulateClose(4003);
    expect(a.session.status?.()).toBe('replaced');
    const b = await open();
    b.sock().simulateClose(1008);
    expect(b.session.status?.()).toBe('signed-out');
  });

  it('FR2: clamps what it sends to the wire bounds', async () => {
    const { svc, session, sock } = await open();
    sock().simulateOpen();
    Effect.runSync(
      svc.publish(session, { routeId: 'demo', distanceM: -5, speedMps: 21, strokeRate: 75, strokePhase: 1, driveRatio: 0.9, state: 'rowing' }),
    );
    expect(JSON.parse(sock().sent[1]!)).toMatchObject({ distanceM: 0, speedMps: 20, strokeRate: 60, strokePhase: 0, driveRatio: 0.6, state: 'rowing' });
  });

  it('FR3: reconnects with backoff after 4004 (bad frames)', async () => {
    const { sock } = await open();
    sock().simulateOpen();
    sock().simulateClose(4004);
    vi.advanceTimersByTime(WS_INITIAL_BACKOFF_MS + 1);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('FR5: a full route shows full, draws no one, and is tried again after 60 s', async () => {
    const { session, sock } = await open();
    sock().simulateOpen();
    sock().simulateMessage(JSON.stringify({ kind: 'roster', tMs: 1_000, rowers: [{ playerId: 'p', tMs: 1_000, distanceM: 1, speedMps: 1, hueDeg: 0 }] }));
    expect(session.getSnapshot()).toHaveLength(1);
    sock().simulateClose(4005);
    expect(session.status?.()).toBe('full');
    expect(session.getSnapshot()).toHaveLength(0);
    vi.advanceTimersByTime(59_000);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1_001);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('FR6: a roster row carries the rower\'s state', async () => {
    const { session, sock } = await open();
    sock().simulateOpen();
    sock().simulateMessage(JSON.stringify({ kind: 'roster', tMs: 1_000, rowers: [{ playerId: 'p', tMs: 1_000, distanceM: 1, speedMps: 0, hueDeg: 0, state: 'waiting' }] }));
    expect(session.getSnapshot()[0]?.state).toBe('waiting');
  });
});

describe('WsPresenceService route position (#1418 RR-20)', () => {
  const open = async () => {
    const svc = new WsPresenceService({
      baseUrl: 'https://api.test',
      WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
      now: () => 1_000,
    });
    const session = await Effect.runPromise(svc.connect('demo', auth));
    return { svc, session, sock: () => FakeSocket.instances[FakeSocket.instances.length - 1]! };
  };
  const roster = (row: Record<string, unknown>) =>
    JSON.stringify({ kind: 'roster', tMs: 1_000, rowers: [{ playerId: 'p', tMs: 1_000, speedMps: 4, hueDeg: 0, ...row }] });

  it('FR1: publishes the route position (held to the wire bounds) and the direction', async () => {
    const { svc, session, sock } = await open();
    sock().simulateOpen();
    Effect.runSync(svc.publish(session, { routeId: 'demo', distanceM: 300, speedMps: 4, routeM: 4_700, dir: -1 }));
    Effect.runSync(svc.publish(session, { routeId: 'demo', distanceM: 300, speedMps: 4, routeM: 200_000, dir: 1 }));
    expect(JSON.parse(sock().sent[1]!)).toMatchObject({ distanceM: 300, routeM: 4_700, dir: -1 });
    expect(JSON.parse(sock().sent[2]!)).toMatchObject({ routeM: 100_000, dir: 1 });
  });

  it('FR3: a rower is drawn at its route position, moving its way', async () => {
    const { session, sock } = await open();
    sock().simulateOpen();
    sock().simulateMessage(roster({ distanceM: 300, routeM: 4_700, dir: -1 }));
    expect(session.getSnapshot()[0]).toMatchObject({ distanceM: 4_700, dir: -1 });
  });

  it('FR2: a row from an older Worker is a forward row at its metres rowed', async () => {
    const { session, sock } = await open();
    sock().simulateOpen();
    sock().simulateMessage(roster({ distanceM: 300, dir: 'up' }));
    expect(session.getSnapshot()[0]).toMatchObject({ distanceM: 300, dir: 1 });
  });
});

describe('WsPresenceService names (#1419 RR-21)', () => {
  const open = async (name: string | null) => {
    const svc = new WsPresenceService({
      baseUrl: 'https://api.test',
      WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
      now: () => 1_000,
    });
    const session = await Effect.runPromise(svc.connect('demo', { getAccessToken: () => 'tok', getDisplayName: () => name }));
    return { session, sock: () => FakeSocket.instances[FakeSocket.instances.length - 1]! };
  };
  const roster = (row: Record<string, unknown>) =>
    JSON.stringify({ kind: 'roster', tMs: 1_000, rowers: [{ playerId: 'AAAAAAAAAAAAAAAAAAAAAA', tMs: 1_000, distanceM: 1, speedMps: 4, hueDeg: 0, ...row }] });

  it('FR2: says hello with the chosen name on every open; a Guest sends none', async () => {
    const named = await open('Sam W');
    named.sock().simulateOpen();
    expect(named.sock().sent.map((f) => JSON.parse(f))).toEqual([{ kind: 'hello', name: 'Sam W' }]);
    const guest = await open(null);
    guest.sock().simulateOpen();
    expect(guest.sock().sent).toEqual([]);
  });

  it('FR2: a rower reads by their name; never by a slice of their id', async () => {
    const { session, sock } = await open('Me');
    sock().simulateOpen();
    sock().simulateMessage(roster({ name: 'Sam W' }));
    expect(session.getSnapshot()[0]!.displayName).toBe('Sam W');
    sock().simulateMessage(JSON.stringify({ kind: 'roster', tMs: 2_000, rowers: [{ playerId: 'B', tMs: 2_000, distanceM: 1, speedMps: 4, hueDeg: 0 }] }));
    expect(session.getSnapshot()[0]!.displayName).toBe('Guest');
  });

  it('FR6: an unusable name shows as Guest', async () => {
    const { session, sock } = await open('Me');
    sock().simulateOpen();
    sock().simulateMessage(roster({ name: '\u0007\u0007  ' }));
    expect(session.getSnapshot()[0]!.displayName).toBe('Guest');
  });
});

