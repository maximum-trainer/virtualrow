// #1414 (RR-17) — contract: the browser's local race simulator and the
// Worker's RaceRoom Durable Object produce the same snapshots for the same
// scripted readings, so a race played offline obeys the server's rules.
import { beforeEach, describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { RaceRoom } from '../src/race/raceRoom';
import { createLocalRaceWorld } from '../../../src/lib/adapters/localRaceRoom';
import type { RaceRoomState } from '../../../src/lib/adapters/raceRoomClient';
import { START_LEAD_MS } from '../src/race/raceSession';
import { migratedDb } from './helpers/sqliteD1';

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

let now = 5_000_000;

beforeEach(() => {
  now = 5_000_000;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).WebSocketPair = class {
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
  [1000, 'bot:1', 5, 100],
  [1000, 'bot:2', 7.5, 110],
  [1100, 'h', 14, 120],
  [2000, 'bot:1', 10, 100],
  [2050, 'bot:2', 12, 110],
  [3000, 'bot:1', 900, 100], // rejected: impossible distance
  [20_000, 'bot:1', 99, 100],
  [20_400, 'bot:1', 104, 100], // finishes 100 m
  [21_000, 'bot:2', 90, 110],
  [23_000, 'bot:2', 104, 110],
  [24_000, 'h', 120, 120],
];

const runWorker = async (kind: 'regatta' | 'head'): Promise<Record<string, unknown>[]> => {
  const { raw, d1 } = migratedDb();
  const RACE = '00000000-0000-4000-8000-000000000001';
  raw.exec(`
    INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('h', '1', 0, 0), ('bot:1', '2', 0, 0), ('bot:2', '3', 0, 0);
    INSERT INTO races (id, kind, route_id, route_name, distance_m, host_user_id, created_at) VALUES ('${RACE}', '${kind}', 'r', 'River', 100, 'h', 0);
    INSERT INTO race_entries (race_id, user_id, display_name, joined_at) VALUES
      ('${RACE}', 'bot:1', 'Ada', 0), ('${RACE}', 'bot:2', 'Bo', 1), ('${RACE}', 'h', 'Host', 2);
  `);
  const state = new FakeState();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const room = new RaceRoom(state as any, { DB: d1 }, () => now);
  const sockets = new Map<string, FakeSocket>();
  for (const id of ['bot:1', 'bot:2', 'h']) {
    await room.handleUpgrade(id, RACE);
    sockets.set(id, state.getWebSockets().at(-1)!);
  }
  const say = (id: string, msg: unknown) => room.webSocketMessage(sockets.get(id)! as unknown as WebSocket, JSON.stringify(msg));
  await say('h', { kind: 'start' });
  const go = now + START_LEAD_MS;
  for (const [dt, id, metres, pace] of SCRIPT) {
    now = go + dt;
    await say(id, { kind: 'reading', metres, paceSPer500: pace });
  }
  return sockets.get('h')!.states().slice(1); // drop the greeting before the start
};

const runLocal = (kind: 'regatta' | 'head'): Record<string, unknown>[] => {
  const world = createLocalRaceWorld({
    bots: [
      { name: 'Ada', paceMps: 0, spm: 0, variability: 0 },
      { name: 'Bo', paceMps: 0, spm: 0, variability: 0 },
    ],
    youId: 'h',
    now: () => now,
    // No bot ticks: the script is the only source of readings.
    setInterval: () => 0 as unknown as ReturnType<typeof setInterval>,
    clearInterval: () => undefined,
    setTimeout: () => 0 as unknown as ReturnType<typeof setTimeout>,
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
