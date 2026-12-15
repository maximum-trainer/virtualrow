// #1424 (RR-26) FR1 — the pure presence room both the Worker's RouteRoom and
// the browser's local room run.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_ROUTE_ROOM_SIZE,
  presenceRoomStep,
  roomCount,
  type RoomEvent,
  type RoomPeer,
} from '../lib/domain/presenceRoom';
import { parsePublish } from '../lib/domain/presenceWire';

const connect = (socketId: string, playerId = socketId): RoomEvent => ({
  kind: 'connect',
  socketId,
  playerId,
  routeId: 'r1',
});
const publish = (socketId: string, distanceM: number, extra: Record<string, unknown> = {}): RoomEvent => ({
  kind: 'message',
  socketId,
  data: JSON.stringify({ kind: 'publish', distanceM, speedMps: 4, hueDeg: 120, ...extra }),
});

const run = (events: readonly RoomEvent[], nowMs = 1_000) =>
  events.reduce<{ peers: readonly RoomPeer[]; out: unknown[] }>(
    (acc, e) => {
      const s = presenceRoomStep(acc.peers, e, nowMs);
      return { peers: s.peers, out: [...acc.out, ...s.out] };
    },
    { peers: [], out: [] },
  );

describe('presenceRoomStep (#1424 FR1)', () => {
  it('admits up to the cap and refuses the next socket', () => {
    const joined = run(Array.from({ length: MAX_ROUTE_ROOM_SIZE }, (_, i) => connect(`s${i}`)));
    expect(roomCount(joined.peers)).toBe(MAX_ROUTE_ROOM_SIZE);
    const next = presenceRoomStep(joined.peers, connect('late'), 2_000);
    expect(next.out).toEqual([{ kind: 'refuse', socketId: 'late', reason: 'full' }]);
    expect(next.peers).toBe(joined.peers);
  });

  it('fans a publish out to every other rower, each roster without its own row', () => {
    const { peers } = run([connect('a'), connect('b'), connect('c')]);
    const step = presenceRoomStep(peers, publish('a', 120, { strokeRate: 28 }), 5_000);
    expect(step.out.map((o) => o.socketId)).toEqual(['b', 'c']);
    for (const o of step.out) {
      if (o.kind !== 'send' || o.frame.kind !== 'roster') throw new Error('expected a roster');
      expect(o.frame.tMs).toBe(5_000);
      expect(o.frame.rowers.map((r) => r.playerId)).not.toContain(o.socketId);
      expect(o.frame.rowers.find((r) => r.playerId === 'a')).toMatchObject({ distanceM: 120, strokeRate: 28 });
    }
    expect(step.peers.find((p) => p.socketId === 'a')).toMatchObject({ distanceM: 120, tMs: 5_000 });
  });

  it.each([
    ['binary', null, 1003],
    ['bad JSON', '{not json', 1007],
    ['an invalid publish', JSON.stringify({ kind: 'publish', distanceM: 1, speedMps: 999, hueDeg: 1 }), 1008],
  ])('closes a socket that sends %s and tells the others it left', (_label, data, code) => {
    const { peers } = run([connect('a'), connect('b')]);
    const step = presenceRoomStep(peers, { kind: 'message', socketId: 'a', data }, 2_000);
    expect(step.peers.map((p) => p.socketId)).toEqual(['b']);
    expect(step.out[0]).toMatchObject({ kind: 'close', socketId: 'a', code });
    expect(step.out.slice(1)).toEqual([{ kind: 'send', socketId: 'b', frame: { kind: 'leave', playerId: 'a' } }]);
  });

  it('a close removes the rower and sends a leave to the rest', () => {
    const { peers } = run([connect('a'), connect('b'), connect('c')]);
    const step = presenceRoomStep(peers, { kind: 'close', socketId: 'b' }, 2_000);
    expect(step.peers.map((p) => p.socketId)).toEqual(['a', 'c']);
    expect(step.out).toEqual([
      { kind: 'send', socketId: 'a', frame: { kind: 'leave', playerId: 'b' } },
      { kind: 'send', socketId: 'c', frame: { kind: 'leave', playerId: 'b' } },
    ]);
  });

  it('ignores events for a socket it does not hold', () => {
    const { peers } = run([connect('a')]);
    expect(presenceRoomStep(peers, { kind: 'close', socketId: 'ghost' }, 1).out).toEqual([]);
    expect(presenceRoomStep(peers, publish('ghost', 1), 1).out).toEqual([]);
  });

  it('law: no frame is ever addressed to its own rower, and the room never exceeds the cap', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const event = fc.oneof(
      fc.constantFrom(...ids).map((id) => connect(id)),
      fc.constantFrom(...ids).map((id): RoomEvent => ({ kind: 'close', socketId: id })),
      fc.tuple(fc.constantFrom(...ids), fc.double({ min: 0, max: 5_000, noNaN: true })).map(([id, d]) => publish(id, d)),
    );
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let peers: readonly RoomPeer[] = [];
        for (const e of events) {
          const step = presenceRoomStep(peers, e, 1);
          for (const o of step.out) {
            if (o.kind !== 'send') continue;
            const to = peers.find((p) => p.socketId === o.socketId);
            if (o.frame.kind === 'roster') expect(o.frame.rowers.some((r) => r.playerId === to?.playerId)).toBe(false);
            if (o.frame.kind === 'leave') expect(o.frame.playerId).not.toBe(to?.playerId);
          }
          peers = step.peers;
          expect(peers.length).toBeLessThanOrEqual(MAX_ROUTE_ROOM_SIZE);
        }
      }),
    );
  });

  it('keeps the wire parser the Worker uses', () => {
    expect(parsePublish({ kind: 'publish', distanceM: 1, speedMps: 2, hueDeg: 3 })).not.toBeNull();
  });
});
