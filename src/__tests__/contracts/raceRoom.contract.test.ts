// #1414 (RR-17) — contract: the browser's local race simulator and the
// Worker's RaceRoom Durable Object produce the same snapshots for the same
// scripted readings, so a race played offline obeys the server's rules.
//
// The RaceRoom is imported by a computed path: the app's tsconfig has no
// Cloudflare Workers types, and the Worker's CI installs no app packages, so
// this file lives in the app suite and type-checks against the narrow shape
// below instead of the Durable Object's own declarations.
import { beforeEach, describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { createLocalRaceWorld } from '../../lib/adapters/localRaceRoom';
import type { RaceRoomState } from '../../lib/adapters/raceRoomClient';
import { newSession, START_LEAD_MS, type CrewEntry } from '../../lib/domain/raceSession';

interface RaceRoomLike {
  handleUpgrade(userId: string, raceId: string): Promise<unknown>;
  webSocketMessage(ws: unknown, msg: string): Promise<void>;
}
type RaceRoomCtor = new (state: unknown, env: Record<string, never>, now: () => number, random?: () => number) => RaceRoomLike;

const ROOM_MODULE = '../../../workers/api/src/race/raceRoom';
const loadRaceRoom = async (): Promise<RaceRoomCtor> => {
  const mod: { RaceRoom: RaceRoomCtor } = await import(/* @vite-ignore */ ROOM_MODULE);
  return mod.RaceRoom;
};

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
  states(): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((f) => f['kind'] === 'state');
  }
}

class FakeState {
  readonly data = new Map<string, unknown>();
  readonly storage = {
    get: async <T>(k: string): Promise<T | undefined> => structuredClone(this.data.get(k)) as T | undefined,
    put: async (k: string, v: unknown): Promise<void> => void this.data.set(k, structuredClone(v)),
    setAlarm: async (): Promise<void> => undefined,
    deleteAlarm: async (): Promise<void> => undefined,
  };
  #sockets: FakeSocket[] = [];
  acceptWebSocket(ws: FakeSocket): void {
    this.#sockets.push(ws);
  }
  getWebSockets(): FakeSocket[] {
    return this.#sockets.filter((s) => s.readyState < 3);
  }
}

let now = 5_000_000;

beforeEach(() => {
  now = 5_000_000;
  (globalThis as unknown as { WebSocketPair: unknown }).WebSocketPair = class {
    0 = new FakeSocket();
    1 = new FakeSocket();
  };
});

/** A script of readings: [ms after Go, crew, monitor metres, pace]. */
type Script = readonly (readonly [number, string, number, number | null])[];

const SCRIPT: Script = [
  [-1500, 'bot:1', 0, null],
  [-1500, 'bot:2', 3, null],
  [-1200, 'h', 10, null],
  // #1411 FR5 — first readings inside a standing start (≤ 3 m at 1 s).
  [1000, 'bot:1', 2.5, 100],
  [1000, 'bot:2', 5.5, 110],
  [1100, 'h', 12.5, 120],
  [2000, 'bot:1', 10, 100],
  [2050, 'bot:2', 12, 110],
  [3000, 'bot:1', 900, 100], // rejected: impossible distance
  [20_000, 'bot:1', 99, 100],
  [20_400, 'bot:1', 104, 100], // finishes 100 m
  [21_000, 'bot:2', 90, 110],
  [23_000, 'bot:2', 104, 110],
  [24_000, 'h', 120, 120],
];

const RACE = '00000000-0000-4000-8000-000000000001';
const ENTRIES: CrewEntry[] = [
  { id: 'bot:1', name: 'Ada', scullClass: null, category: null },
  { id: 'bot:2', name: 'Bo', scullClass: null, category: null },
  { id: 'h', name: 'Host', scullClass: null, category: null },
];

const runWorker = async (kind: 'regatta' | 'head'): Promise<Record<string, unknown>[]> => {
  const RaceRoom = await loadRaceRoom();
  const state = new FakeState();
  // No D1: the room plays the session it holds in storage.
  state.data.set('session', newSession({ raceId: RACE, kind, distanceM: 100, handicaps: false, hostId: 'h' }, ENTRIES));
  // #1411 — the same "Attention" to "Go" interval on both sides (3 s).
  const room = new RaceRoom(state, {}, () => now, () => 0.5);
  const sockets = new Map<string, FakeSocket>();
  for (const e of ENTRIES) {
    await room.handleUpgrade(e.id, RACE);
    sockets.set(e.id, state.getWebSockets().at(-1)!);
  }
  const say = (id: string, msg: unknown) => room.webSocketMessage(sockets.get(id)!, JSON.stringify(msg));
  // #1411 FR1 — every crew reports ready (the bench's crews are ready from the start).
  for (const e of ENTRIES) await say(e.id, { kind: 'ready' });
  await say('h', { kind: 'start' });
  const go = now + START_LEAD_MS;
  for (const [dt, id, metres, pace] of SCRIPT) {
    now = go + dt;
    await say(id, { kind: 'reading', metres, paceSPer500: pace });
  }
  // Drop the greeting and the ready marks before the start.
  return sockets.get('h')!.states().slice(1 + ENTRIES.length);
};

const runLocal = (kind: 'regatta' | 'head'): Record<string, unknown>[] => {
  const world = createLocalRaceWorld({
    bots: [
      { name: 'Ada', paceMps: 0, spm: 0, variability: 0 },
      { name: 'Bo', paceMps: 0, spm: 0, variability: 0 },
    ],
    youId: 'h',
    now: () => now,
    random: () => 0.5,
    // No bot ticks: the script is the only source of readings.
    setInterval: () => setTimeout(() => undefined, 0),
    clearInterval: () => undefined,
    setTimeout: () => setTimeout(() => undefined, 0),
  });
  const race = Effect.runSync(world.api.create({ kind, routeId: 'r', routeName: 'River', distanceM: 100, handicaps: false }));
  Effect.runSync(world.api.join(race.id, { displayName: 'Host' }));
  const conn = world.connect(race.id)!;
  const seen: RaceRoomState[] = [];
  conn.onState((s) => seen.push(s));
  conn.start();
  const go = now + START_LEAD_MS;
  for (const [dt, id, metres, pace] of SCRIPT) {
    now = go + dt;
    world.deliver(race.id, id, { kind: 'reading', metres, paceSPer500: pace });
  }
  return JSON.parse(JSON.stringify(seen)) as Record<string, unknown>[];
};

describe('#1414 local race simulator ≡ RaceRoom', () => {
  for (const kind of ['regatta', 'head'] as const) {
    it(`gives the same snapshots for the same readings (${kind})`, async () => {
      const worker = await runWorker(kind);
      now = 5_000_000;
      const local = runLocal(kind);
      expect(local.length).toBeGreaterThan(5);
      expect(local).toEqual(worker);
      expect(local.at(-1)!['finished']).toBe(kind === 'regatta');
    });
  }
});
