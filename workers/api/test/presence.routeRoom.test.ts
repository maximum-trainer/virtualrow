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
  const result = await r.handleUpgrade(playerId, routeId);
  if (result === 'full') throw new Error('unexpected: room full');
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

  it('refuses the 21st socket (FR10 cap)', async () => {
    const { r, state } = room();
    for (let i = 0; i < 20; i += 1) await connect(r, state, `p${i}`);
    const result = await r.handleUpgrade('p21', 'willowbrook');
    expect(result).toBe('full');
  });

  it('fans out a publish to other peers, excluding the sender', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
    const c = await connect(r, state, 'p3');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, JSON.stringify({ kind: 'publish', distanceM: 123, speedMps: 4, hueDeg: 10 }));
    expect(a.sent).toEqual([]); // no echo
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
      distanceM: 200,
      speedMps: 4,
      hueDeg: 10,
      strokeRate: 28,
      strokePhase: 0.33,
      driveRatio: 0.4,
    });
  });

  it('closes on a malformed publish', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, '{not json');
    expect(a.readyState).toBe(3);
  });

  it('closes on a publish with out-of-range speed', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await r.webSocketMessage(a as any, JSON.stringify({ kind: 'publish', distanceM: 1, speedMps: 999, hueDeg: 1 }));
    expect(a.readyState).toBe(3);
  });

  it('broadcasts a leave frame when a peer closes', async () => {
    const { r, state } = room();
    const a = await connect(r, state, 'p1');
    const b = await connect(r, state, 'p2');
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
    await connect(r, state, 'p1', 'willowbrook');
    await connect(r, state, 'p2', 'willowbrook');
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
});
