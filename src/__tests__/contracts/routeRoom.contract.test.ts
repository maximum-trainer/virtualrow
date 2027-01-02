// #1424 (RR-26) FR5 — contract: the Worker's RouteRoom Durable Object and the
// browser's local room send each rower the same frames for the same script,
// so a free row tested with no server keeps the server's rules.
//
// The RouteRoom is imported by a computed path, as in raceRoom.contract.test.ts:
// the app's tsconfig has no Cloudflare Workers types.
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalRouteRoom } from '../../lib/adapters/localRouteRoom';
import { MAX_ROUTE_ROOM_SIZE } from '../../lib/domain/presenceRoom';
import {
  ROUTE_ROOM_ID,
  ROUTE_ROOM_NOW,
  ROUTE_ROOM_SCRIPT,
  normaliseRoomFrame,
  type RouteRoomHeard,
} from '../../lib/domain/roomContract';
import { ROUTE_ROOM_TRANSCRIPT } from '../../lib/domain/roomContractTranscripts';

interface RouteRoomLike {
  handleUpgrade(playerId: string, routeId: string): Promise<unknown>;
  webSocketMessage(ws: unknown, msg: string | ArrayBuffer): Promise<void>;
  webSocketClose(ws: unknown, code: number, reason: string, wasClean: boolean): Promise<void>;
}
type RouteRoomCtor = new (state: unknown, env: Record<string, never>, now: () => number) => RouteRoomLike;

const ROOM_MODULE = '../../../workers/api/src/presence/routeRoom';
const loadRouteRoom = async (): Promise<RouteRoomCtor> => {
  const mod: { RouteRoom: RouteRoomCtor } = await import(/* @vite-ignore */ ROOM_MODULE);
  return mod.RouteRoom;
};

class FakeSocket {
  sent: string[] = [];
  closed: number | null = null;
  #att: unknown = null;
  readyState = 1;
  send(msg: string): void {
    this.sent.push(msg);
  }
  close(code?: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closed = code ?? 1005;
  }
  serializeAttachment(v: unknown): void {
    this.#att = v;
  }
  deserializeAttachment(): unknown {
    return this.#att;
  }
}

class FakeState {
  readonly storage = {
    getAlarm: async () => 1,
    setAlarm: async () => undefined,
    get: async () => undefined,
    put: async () => undefined,
  };
  #sockets: FakeSocket[] = [];
  acceptWebSocket(ws: FakeSocket): void {
    this.#sockets.push(ws);
  }
  getWebSockets(): FakeSocket[] {
    return this.#sockets.filter((ws) => ws.readyState < 3);
  }
}

type Heard = RouteRoomHeard;
const SCRIPT = ROUTE_ROOM_SCRIPT;
const NOW = ROUTE_ROOM_NOW;
const normalise = normaliseRoomFrame;

const runWorker = async (): Promise<Heard> => {
  const RouteRoom = await loadRouteRoom();
  const state = new FakeState();
  const room = new RouteRoom(state, {}, () => NOW);
  const sockets = new Map<string, FakeSocket>();
  const names = new Map<string, string>();
  for (const step of SCRIPT) {
    if (step.kind === 'join') {
      const before = state.getWebSockets().length;
      await room.handleUpgrade(`id-${step.who}`, ROUTE_ROOM_ID);
      const ws = state.getWebSockets()[before];
      if (!ws) throw new Error('no socket');
      sockets.set(step.who, ws);
      names.set(`id-${step.who}`, step.who);
    } else {
      const ws = sockets.get(step.who);
      if (step.kind === 'say') await room.webSocketMessage(ws, step.data);
      else {
        ws?.close(1000);
        await room.webSocketClose(ws, 1000, 'bye', true);
      }
    }
  }
  const heard: Heard = {};
  for (const [who, ws] of sockets) heard[who] = { frames: ws.sent.map((s) => normalise(s, names)), closed: ws.closed };
  return heard;
};

const runLocal = (): Heard => {
  // Deliveries queue as a real socket's would, and run after each step, once
  // the listeners are attached.
  const queue: Array<() => void> = [];
  const flush = () => {
    while (queue.length > 0) queue.shift()?.();
  };
  const room = new LocalRouteRoom({ bus: null, now: () => NOW, defer: (fn) => void queue.push(fn) });
  const sockets = new Map<string, InstanceType<typeof room.WebSocketCtor>>();
  const heard: Heard = {};
  const names = new Map<string, string>();
  for (const step of SCRIPT) {
    if (step.kind === 'join') {
      const before = new Set(room.peers(ROUTE_ROOM_ID).map((p) => p.playerId));
      const ws = new room.WebSocketCtor('local:///api/presence/ws/r1');
      const mine = room.peers(ROUTE_ROOM_ID).find((p) => !before.has(p.playerId));
      if (!mine) throw new Error('no peer');
      names.set(mine.playerId, step.who);
      const entry: Heard[string] = { frames: [], closed: null };
      heard[step.who] = entry;
      ws.addEventListener('message', (ev) => void (typeof ev.data === 'string' && entry.frames.push(ev.data)));
      ws.addEventListener('close', (ev) => {
        if (entry.closed === null) entry.closed = ev.code;
      });
      sockets.set(step.who, ws);
    } else {
      const ws = sockets.get(step.who);
      if (step.kind === 'say') ws?.send(step.data);
      else ws?.close(1000);
    }
    flush();
  }
  for (const entry of Object.values(heard)) {
    entry.frames = entry.frames.map((f) => (typeof f === 'string' ? normalise(f, names) : f));
  }
  return heard;
};

describe('RouteRoom ↔ local room contract (#1424 FR5)', () => {
  beforeEach(() => {
    Reflect.set(
      globalThis,
      'WebSocketPair',
      class {
        0 = new FakeSocket();
        1 = new FakeSocket();
      },
    );
  });

  it('every rower hears the same frames and the same closes', async () => {
    const worker = await runWorker();
    const local = runLocal();
    expect(local).toEqual(worker);
    // #1764 Phase 2 — and both match the shared transcript the Worker's own
    // repo checks its rooms against, so the guarantee survives the split.
    expect(local).toEqual(ROUTE_ROOM_TRANSCRIPT);
    expect(worker).toEqual(ROUTE_ROOM_TRANSCRIPT);
    // The script exercises what it claims to.
    // Five bad frames close with 4004 (#1422 FR3); one is ignored.
    expect(worker['cat']?.closed).toBe(4004);
    expect(worker['ben']?.closed).toBeNull();
    expect(worker['ann']?.closed).toBe(1000);
    expect(worker['dan']?.frames).toContainEqual({ kind: 'leave', playerId: 'ann' });
  });

  it('both refuse the socket past the cap', async () => {
    const RouteRoom = await loadRouteRoom();
    const state = new FakeState();
    const room = new RouteRoom(state, {}, () => NOW);
    const local = new LocalRouteRoom({ bus: null, now: () => NOW, defer: (fn) => fn() });
    for (let i = 0; i < MAX_ROUTE_ROOM_SIZE; i += 1) {
      await room.handleUpgrade(`p${i}`, 'r1');
      new local.WebSocketCtor('local:///api/presence/ws/r1');
    }
    const before = state.getWebSockets().length;
    await room.handleUpgrade('late', 'r1');
    expect(state.getWebSockets()).toHaveLength(before);
    const codes: number[] = [];
    const late = new local.WebSocketCtor('local:///api/presence/ws/r1');
    late.addEventListener('close', (ev) => void codes.push(ev.code));
    expect(late.readyState).toBe(3);
    // Both accept and close with 4005 (#1422 FR5).
  });
});
