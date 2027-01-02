// #1424 (RR-26) FR5 — contract: the browser's local room sends each rower the
// frames in the shared transcript (@virtualrow/domain roomContractTranscripts),
// recorded while it and the Worker's RouteRoom agreed. Since #1764 Phase 2 the
// Worker's own repository (maximum-trainer/virtualrow-api) holds its RouteRoom
// to the same transcript, so a free row tested with no server keeps the
// server's rules.
import { describe, expect, it } from 'vitest';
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

type Heard = RouteRoomHeard;
const SCRIPT = ROUTE_ROOM_SCRIPT;
const NOW = ROUTE_ROOM_NOW;
const normalise = normaliseRoomFrame;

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

describe('local room ≡ shared RouteRoom transcript (#1424 FR5, #1764)', () => {
  it('every rower hears the transcript frames and closes', () => {
    const local = runLocal();
    expect(local).toEqual(ROUTE_ROOM_TRANSCRIPT);
    // The script exercises what it claims to.
    // Five bad frames close with 4004 (#1422 FR3); one is ignored.
    expect(local['cat']?.closed).toBe(4004);
    expect(local['ben']?.closed).toBeNull();
    expect(local['ann']?.closed).toBe(1000);
    expect(local['dan']?.frames).toContainEqual({ kind: 'leave', playerId: 'ann' });
  });

  it('refuses the socket past the cap', () => {
    const local = new LocalRouteRoom({ bus: null, now: () => NOW, defer: (fn) => fn() });
    for (let i = 0; i < MAX_ROUTE_ROOM_SIZE; i += 1) new local.WebSocketCtor('local:///api/presence/ws/r1');
    const late = new local.WebSocketCtor('local:///api/presence/ws/r1');
    expect(late.readyState).toBe(3);
  });
});
