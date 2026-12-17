// #438 Phase 3b — RouteRoom DO fan-out, close propagation, and snapshot alarm.
//
// The DO's Cloudflare-side hibernatable methods (`acceptWebSocket`,
// `getWebSockets`, storage.setAlarm) are mocked with a small hand-rolled
// fake. That keeps the test fast and framework-free; the real DO
// contract is covered by the live Worker tests in the CI integration
// stage.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RouteRoom, SNAPSHOT_INTERVAL_MS } from '../src/presence/routeRoom';
import { migratedDb } from './helpers/sqliteD1';

class FakeSocket {
  sent: string[] = [];
  #att: unknown = null;
  readyState = 1;
  send(msg: string): void {
    this.sent.push(msg);
  }
  close(_code?: number, _reason?: string): void {
    this.readyState = 3;
  }
  serializeAttachment(v: unknown): void {
    this.#att = v;
  }
  deserializeAttachment(): unknown {
    return this.#att;
  }
}

class FakeStorage {
  #alarm: number | null = null;
  readonly data = new Map<string, unknown>();
  async get<T>(k: string): Promise<T | undefined> {
    return this.data.get(k) as T | undefined;
  }
  async put(k: string, v: unknown): Promise<void> {
    this.data.set(k, v);
  }
  async getAlarm(): Promise<number | null> {
    return this.#alarm;
  }
  async setAlarm(when: number): Promise<void> {
    this.#alarm = when;
  }
}

class FakeState {
  readonly storage = new FakeStorage();
  #sockets: FakeSocket[] = [];
  acceptWebSocket(ws: FakeSocket, _tags: string[]): void {
    this.#sockets.push(ws);
  }
  getWebSockets(): FakeSocket[] {
    return this.#sockets.filter((ws) => ws.readyState < 3);
  }
  drop(ws: FakeSocket): void {
    ws.readyState = 3;
  }
}

function room(now = () => 1_000, db?: D1Database): { r: RouteRoom; state: FakeState } {
  const state = new FakeState();
  const env = db ? { DB: db } : {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = new RouteRoom(state as any, env, now);
  return { r, state };
}

beforeEach(() => {
  // Intercept WebSocketPair; `undici`'s Response rejects 101 so the test
  // never calls r.fetch for the upgrade — it uses handleUpgrade() directly.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).WebSocketPair = class {
    0: FakeSocket;
    1: FakeSocket;
    constructor() {
      this[0] = new FakeSocket();
      this[1] = new FakeSocket();
    }
  };
});

async function connect(
  r: RouteRoom,
  state: FakeState,
  playerId: string,
  routeId = 'willowbrook',
): Promise<FakeSocket> {
  const before = state.getWebSockets().length;
  await r.handleUpgrade(playerId, routeId);
  const after = state.getWebSockets();
  expect(after.length).toBe(before + 1);
  return after[after.length - 1]!;
}

function roster(ws: FakeSocket): Array<{ playerId: string; distanceM: number }> {
  const frames = ws.sent.map((s) => JSON.parse(s) as { kind: string; rowers?: unknown });
  const last = frames.filter((f) => f.kind === 'roster').pop();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((last?.rowers as any[]) ?? []).map((r) => ({ playerId: r.playerId, distanceM: r.distanceM }));
}

describe('RouteRoom', () => {
  it('upgrades a WebSocket and primes the snapshot alarm', async () => {
    const { r, state } = room();
    const ws = await connect(r, state, 'p1');
    expect(ws.readyState).toBe(1);
    await expect(state.storage.getAlarm()).resolves.toBe(1_000 + SNAPSHOT_INTERVAL_MS);
  });

  it('rejects a non-WebSocket request with 426', async () => {
    const { r } = room();
    const res = await r.fetch(new Request('https://x/connect?playerId=p1&routeId=r'));
    expect(res.status).toBe(426);
  });

  it('accepts the 21st socket and closes it with 4005 full (FR10 cap, #1422 FR5)', async () => {
    const { r, state } = room();
    for (let i = 0; i < 20; i += 1) await connect(r, state, `p${i}`);
    const closes: number[] = [];
    const origAccept = state.acceptWebSocket.bind(state);
    state.acceptWebSocket = (ws: FakeSocket, tags: string[]) => {
      ws.close = (code?: number) => {
        closes.push(code ?? 0);
        ws.readyState = 3;
      };
      origAccept(ws, tags);
    };
    await r.handleUpgrade('p21', 'willowbrook');
    expect(closes).toEqual([4005]);
    expect(state.getWebSockets()).toHaveLength(20);
  });

  it('fans out a publish to other peers, excluding the sender', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    const c = await connect(r, state, 'p3');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, JSON.stringify({ kind: 'publish', distanceM: 123, speedMps: 4, hueDeg: 10 }));
    expect(a.sent.map((m) => JSON.parse(m) as { kind: string; rowers: unknown[] })).toEqual([
      { kind: 'roster', tMs: 1_000, rowers: [] },
    ]); // the newcomer's roster (#1417 FR4), and no echo
    expect(roster(b).some((p) => p.playerId === 'p1' && p.distanceM === 123)).toBe(true);
    expect(roster(c).some((p) => p.playerId === 'p1' && p.distanceM === 123)).toBe(true);
  });

  it('forwards stroke phase and drive ratio in the roster (#1083 D1)', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    await r.webSocketMessage(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      a as any,
      JSON.stringify({
        kind: 'publish',
        distanceM: 200,
        speedMps: 4,
        hueDeg: 10,
        strokeRate: 28,
        strokePhase: 0.33,
        driveRatio: 0.4,
      }),
    );
    const frames = b.sent.map((raw) => JSON.parse(raw) as { kind: string; rowers?: Array<Record<string, unknown>> });
    const last = frames.filter((f) => f.kind === 'roster').pop();
    const p1 = last?.rowers?.find((row) => row['playerId'] === 'p1');
    expect(p1).toEqual({
      playerId: 'p1',
      tMs: 1_000,
      distanceM: 200,
      speedMps: 4,
      hueDeg: 10,
      strokeRate: 28,
      strokePhase: 0.33,
      driveRatio: 0.4,
      // #1418 (RR-20) FR2 — a publish without them reads as a forward row.
      routeM: 200,
      dir: 1,
    });
  });

  it('ignores a bad frame, and closes with 4004 at the fifth in 10 s (#1422 FR3)', async () => {
    let t = 1_000;
    const { r, state } = room(() => t);
    const a = await connect(r, state, 'p1');
    const closes: number[] = [];
    a.close = (code?: number) => {
      closes.push(code ?? 0);
      a.readyState = 3;
    };
    const bad = ['{not json', JSON.stringify({ kind: 'publish', distanceM: 1, speedMps: 999, hueDeg: 1 })];
    for (let i = 0; i < 4; i += 1) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, bad[i % 2]!);
      t += 1_000;
    }
    expect(a.readyState).toBe(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, new ArrayBuffer(2));
    expect(closes).toEqual([4004]);
  });

  it('forgets bad frames older than 10 s (#1422 FR3)', async () => {
    let t = 1_000;
    const { r, state } = room(() => t);
    const a = await connect(r, state, 'p1');
    for (let i = 0; i < 8; i += 1) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, '{not json');
      t += 3_000;
    }
    expect(a.readyState).toBe(1);
  });

  it('broadcasts a leave frame when a peer closes', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, JSON.stringify({ kind: 'publish', distanceM: 5, speedMps: 4, hueDeg: 10 }));
    state.drop(a);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketClose(a as any, 1000, 'bye', true);
    const leaves = b.sent.map((s) => JSON.parse(s) as { kind: string; playerId?: string })
      .filter((f) => f.kind === 'leave');
    expect(leaves).toEqual([{ kind: 'leave', playerId: 'p1' }]);
  });

  it('alarm upserts the counts row and re-arms while peers remain', async () => {
    const { d1, raw } = migratedDb();
    let t = 1_000;
    const { r, state } = room(() => t, d1);
    const a = await connect(r, state, 'p1', 'willowbrook');
    const b = await connect(r, state, 'p2', 'willowbrook');
    await connect(r, state, 'p3', 'willowbrook'); // never publishes: not counted (#1417 FR3)
    const pub = JSON.stringify({ kind: 'publish', distanceM: 5, speedMps: 4, hueDeg: 10 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, pub);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(b as any, pub);
    t = 5_000;
    await r.alarm();
    const row = raw.prepare('SELECT * FROM route_presence_counts WHERE route_id = ?').get('willowbrook') as {
      count: number;
      updated_at: number;
    };
    expect(row).toEqual(expect.objectContaining({ count: 2, updated_at: 5_000 }));
    await expect(state.storage.getAlarm()).resolves.toBe(5_000 + SNAPSHOT_INTERVAL_MS);
  });

  it('alarm does not re-arm when the room is empty', async () => {
    const { d1 } = migratedDb();
    const { r, state } = room(() => 2_000, d1);
    const spy = vi.spyOn(state.storage, 'setAlarm');
    await r.alarm();
    expect(spy).not.toHaveBeenCalled();
  });

  describe('#1417 (RR-19) time base and newcomers', () => {
    const pub = (d: number) => JSON.stringify({ kind: 'publish', distanceM: d, speedMps: 4, hueDeg: 10 });
    const frames = (ws: FakeSocket) => ws.sent.map((m) => JSON.parse(m) as Record<string, unknown>);

    it('each roster row carries the time of that rower\'s own last publish (FR1)', async () => {
      let t = 1_000;
      const { r, state } = room(() => t);
      const a = await connect(r, state, 'A');
      const b = await connect(r, state, 'B');
      const c = await connect(r, state, 'C');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, pub(500));
      t = 9_000;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(b as any, pub(100));
      const last = frames(c).filter((f) => f['kind'] === 'roster').pop() as { tMs: number; rowers: { playerId: string; tMs: number }[] };
      expect(last.tMs).toBe(9_000);
      expect(Object.fromEntries(last.rowers.map((row) => [row.playerId, row.tMs]))).toEqual({ A: 1_000, B: 9_000 });
    });

    it('leaves a rower who has not published out of rosters (FR3)', async () => {
      const { r, state } = room();
      const a = await connect(r, state, 'A');
      await connect(r, state, 'B');
      const c = await connect(r, state, 'C');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, pub(10));
      expect(roster(c).map((row) => row.playerId)).toEqual(['A']);
    });

    it('sends a newcomer the current roster on connect (FR4)', async () => {
      const { r, state } = room();
      const a = await connect(r, state, 'A');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, pub(250));
      const d = await connect(r, state, 'D');
      expect(roster(d)).toEqual([{ playerId: 'A', distanceM: 250 }]);
    });

    it('the alarm closes a socket silent for 30 s with 4002 and tells the others (FR5)', async () => {
      let t = 1_000;
      const { r, state } = room(() => t);
      const a = await connect(r, state, 'A');
      const b = await connect(r, state, 'B');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, pub(500));
      t = 20_000;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(b as any, pub(100));
      t = 31_000;
      const closes: number[] = [];
      a.close = (code?: number) => {
        closes.push(code ?? 0);
        a.readyState = 3;
      };
      await r.alarm();
      expect(closes).toEqual([4002]);
      expect(frames(b).pop()).toEqual({ kind: 'leave', playerId: 'A' });
      expect(state.getWebSockets()).toEqual([b]);
    });

    it('a second socket for the player replaces the first with 4003, and no leave is sent (FR6)', async () => {
      const { r, state } = room();
      const a1 = await connect(r, state, 'A');
      const c = await connect(r, state, 'C');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a1 as any, pub(300));
      const closes: number[] = [];
      a1.close = (code?: number) => {
        closes.push(code ?? 0);
        a1.readyState = 3;
      };
      await r.handleUpgrade('A', 'willowbrook');
      const a2 = state.getWebSockets().find((ws) => ws !== c)!;
      expect(state.getWebSockets()).toHaveLength(2);
      expect(closes).toEqual([4003]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketClose(a1 as any, 4003, 'replaced', true);
      expect(frames(c).some((f) => f['kind'] === 'leave')).toBe(false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a2 as any, pub(310));
      expect(roster(c)).toEqual([{ playerId: 'A', distanceM: 310 }]);
    });
  });

  describe('#1423 (RR-25) counts', () => {
    const pub = (d: number) => JSON.stringify({ kind: 'publish', distanceM: d, speedMps: 4, hueDeg: 10 });
    const countOf = (raw: ReturnType<typeof migratedDb>['raw'], routeId: string) =>
      raw.prepare('SELECT count, updated_at FROM route_presence_counts WHERE route_id = ?').get(routeId) as
        | { count: number; updated_at: number }
        | undefined;

    it('the last rower out writes a zero at once, from the route kept in storage (FR1)', async () => {
      const { d1, raw } = migratedDb();
      let t = 1_000;
      const { r, state } = room(() => t, d1);
      const a = await connect(r, state, 'A', 'loch-ness');
      expect(state.storage.data.get('routeId')).toBe('loch-ness');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a as any, pub(10));
      t = 2_000;
      await r.alarm();
      expect(countOf(raw, 'loch-ness')).toEqual({ count: 1, updated_at: 2_000 });
      t = 3_000;
      state.drop(a);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketClose(a as any, 1000, 'bye', true);
      expect(countOf(raw, 'loch-ness')).toEqual({ count: 0, updated_at: 3_000 });
    });

    it('an alarm in an empty room still writes its zero (FR1)', async () => {
      const { d1, raw } = migratedDb();
      let t = 1_000;
      const { r, state } = room(() => t, d1);
      const a = await connect(r, state, 'A', 'loch-ness');
      state.drop(a);
      t = 20_000;
      await r.alarm();
      expect(countOf(raw, 'loch-ness')).toEqual({ count: 0, updated_at: 20_000 });
    });

    it('counts distinct rowers who published in the last 30 s (FR2)', async () => {
      const { d1, raw } = migratedDb();
      let t = 1_000;
      const { r, state } = room(() => t, d1);
      const a1 = await connect(r, state, 'A');
      const b = await connect(r, state, 'B');
      await connect(r, state, 'C'); // never publishes
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(a1 as any, pub(10));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(b as any, pub(10));
      t = 25_000;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await r.webSocketMessage(b as any, pub(20));
      t = 29_000;
      await r.alarm();
      expect(countOf(raw, 'willowbrook')?.count).toBe(2);
      t = 31_500; // A silent 30.5 s: closed by the tick and not counted
      await r.alarm();
      expect(countOf(raw, 'willowbrook')?.count).toBe(1);
    });
  });
});

// #1425 (RR-27) FR1 — the read-only roster the route dialog lists.
describe('RouteRoom roster (#1425 RR-27)', () => {
  it('lists published rowers with their route position, leaving out the asker', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    await connect(r, state, 'p3'); // never publishes: not listed
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, JSON.stringify({ kind: 'publish', distanceM: 2_300, routeM: 2_300, dir: 1, speedMps: 4, hueDeg: 10 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(b as any, JSON.stringify({ kind: 'publish', distanceM: 50, speedMps: 3, hueDeg: 20 }));
    const res = await r.fetch(new Request('https://route-room.internal/roster?exclude=p2'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { serverNowMs: number; rowers: Array<{ playerId: string; routeM: number; dir: number }> };
    expect(body.serverNowMs).toBe(1_000);
    expect(body.rowers.map((x) => [x.playerId, x.routeM, x.dir])).toEqual([['p1', 2_300, 1]]);
  });
});

// #438 AC13 (NFR3) — a roster carries only the presence fields. Whatever a
// client puts in its publish, no account or location field reaches the
// other rowers.
describe('#438 AC13 — roster payload fields', () => {
  it('passes on no email, token, athlete id or coordinates, even when a client sends them', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    await r.webSocketMessage(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      a as any,
      JSON.stringify({
        kind: 'publish', distanceM: 50, speedMps: 4, hueDeg: 10,
        email: 'a@b.c', access_token: 'tok', athleteId: 'i123', lat: 51.5, lng: -0.1,
      }),
    );
    const frames = b.sent.join('\n');
    for (const field of ['email', 'access_token', 'athleteId', 'lat', 'lng']) expect(frames).not.toContain(`"${field}"`);
    expect(frames).not.toContain('a@b.c');
    expect(frames).not.toContain('i123');
    expect(roster(b).some((p) => p.playerId === 'p1' && p.distanceM === 50)).toBe(true);
  });
});
