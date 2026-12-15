// #1424 (RR-26) FR1 — the pure presence room both the Worker's RouteRoom and
// the browser's local room run.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BAD_FRAME_LIMIT,
  CLOSE_BAD_FRAMES,
  CLOSE_FULL,
  CLOSE_IDLE,
  CLOSE_REPLACED,
  MAX_ROUTE_ROOM_SIZE,
  PRESENCE_IDLE_MS,
  presenceRoomStep,
  roomCount,
  roomRoster,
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
    expect(joined.peers).toHaveLength(MAX_ROUTE_ROOM_SIZE);
    const next = presenceRoomStep(joined.peers, connect('late'), 2_000);
    expect(next.out).toEqual([{ kind: 'close', socketId: 'late', code: CLOSE_FULL, reason: 'full' }]);
    expect(next.peers).toBe(joined.peers);
  });

  it('fans a publish out to every other rower, each roster without its own row', () => {
    const { peers } = run([connect('a'), connect('b'), connect('c')]);
    const step = presenceRoomStep(peers, publish('a', 120, { strokeRate: 28 }), 5_000);
    expect(step.out.map((o) => o.socketId)).toEqual(['b', 'c']);
    expect(roomCount(step.peers, 5_000)).toBe(1);
    for (const o of step.out) {
      if (o.kind !== 'send' || o.frame.kind !== 'roster') throw new Error('expected a roster');
      expect(o.frame.tMs).toBe(5_000);
      expect(o.frame.rowers.map((r) => r.playerId)).not.toContain(o.socketId);
      expect(o.frame.rowers.find((r) => r.playerId === 'a')).toMatchObject({ distanceM: 120, strokeRate: 28 });
    }
    expect(step.peers.find((p) => p.socketId === 'a')).toMatchObject({ distanceM: 120, tMs: 5_000 });
  });

  it.each([
    ['binary', null],
    ['bad JSON', '{not json'],
    ['an invalid publish', JSON.stringify({ kind: 'publish', distanceM: 1, speedMps: 999, hueDeg: 1 })],
  ])('#1422 FR3: ignores %s, and closes with 4004 at the fifth in 10 s, telling the others', (_label, data) => {
    let { peers } = run([connect('a'), connect('b'), publish('a', 10)]);
    for (let i = 0; i < BAD_FRAME_LIMIT - 1; i += 1) {
      const step = presenceRoomStep(peers, { kind: 'message', socketId: 'a', data }, 2_000 + i * 1_000);
      expect(step.out).toEqual([]);
      peers = step.peers;
    }
    expect(peers.map((p) => p.socketId)).toEqual(['a', 'b']);
    const step = presenceRoomStep(peers, { kind: 'message', socketId: 'a', data }, 6_500);
    expect(step.peers.map((p) => p.socketId)).toEqual(['b']);
    expect(step.out[0]).toMatchObject({ kind: 'close', socketId: 'a', code: CLOSE_BAD_FRAMES });
    expect(step.out.slice(1)).toEqual([{ kind: 'send', socketId: 'b', frame: { kind: 'leave', playerId: 'a' } }]);
  });

  it('#1422 FR3: bad frames older than 10 s are forgotten', () => {
    let { peers } = run([connect('a')]);
    for (let i = 0; i < 10; i += 1) peers = presenceRoomStep(peers, { kind: 'message', socketId: 'a', data: 'x' }, i * 3_000).peers;
    expect(peers).toHaveLength(1);
  });

  it('#1422 FR6: relays the rower\'s state', () => {
    const { peers } = run([connect('a'), connect('b')]);
    const step = presenceRoomStep(peers, publish('a', 10, { state: 'paused' }), 1);
    const o = step.out[0];
    expect(o?.kind === 'send' && o.frame.kind === 'roster' ? o.frame.rowers[0]?.state : null).toBe('paused');
    expect(presenceRoomStep(peers, publish('a', 10, { state: 'asleep' }), 1).out).toEqual([]);
  });

  describe('#1419 (RR-21) FR2 / FR6', () => {
    const hello = (socketId: string, name: unknown): RoomEvent => ({ kind: 'message', socketId, data: JSON.stringify({ kind: 'hello', name }) });
    const rowsTo = (step: ReturnType<typeof presenceRoomStep>, socketId: string) => {
      const o = step.out.find((x) => x.socketId === socketId);
      return o?.kind === 'send' && o.frame.kind === 'roster' ? o.frame.rowers : [];
    };
    it('relays the cleaned name in roster rows; the id is still the only key', () => {
      const { peers } = run([connect('a'), connect('b'), hello('a', '  Sam\u0000 W ')]);
      expect(rowsTo(presenceRoomStep(peers, publish('a', 10), 2), 'b')[0]).toMatchObject({ playerId: 'a', name: 'Sam W' });
    });
    it('a hello after publishing tells the others at once', () => {
      const { peers } = run([connect('a'), connect('b'), publish('a', 10)]);
      expect(rowsTo(presenceRoomStep(peers, hello('a', 'Sam W'), 3), 'b')[0]).toMatchObject({ name: 'Sam W' });
    });
    it('an unusable name is Guest (no name), and never counts against the socket', () => {
      let { peers } = run([connect('a'), connect('b')]);
      for (let i = 0; i < 10; i += 1) peers = presenceRoomStep(peers, hello('a', '\u0007'), i).peers;
      expect(peers.map((p) => p.socketId)).toEqual(['a', 'b']);
      expect(rowsTo(presenceRoomStep(peers, publish('a', 10), 20), 'b')[0]).not.toHaveProperty('name');
    });
  });

  describe('#1418 (RR-20) FR2', () => {
    const rowOf = (step: ReturnType<typeof presenceRoomStep>) => {
      const o = step.out[0];
      return o?.kind === 'send' && o.frame.kind === 'roster' ? o.frame.rowers[0] : undefined;
    };
    it('relays a route position and direction', () => {
      const { peers } = run([connect('a'), connect('b')]);
      expect(rowOf(presenceRoomStep(peers, publish('a', 300, { routeM: 4_700, dir: -1 }), 1))).toMatchObject({
        distanceM: 300,
        routeM: 4_700,
        dir: -1,
      });
    });
    it('reads a publish without them as a forward row at its metres rowed', () => {
      const { peers } = run([connect('a'), connect('b')]);
      expect(rowOf(presenceRoomStep(peers, publish('a', 300), 1))).toMatchObject({ distanceM: 300, routeM: 300, dir: 1 });
    });
    it('refuses a dir other than 1 or -1, and a routeM off the wire bounds', () => {
      const { peers } = run([connect('a'), connect('b')]);
      expect(presenceRoomStep(peers, publish('a', 300, { dir: 0 }), 1).out).toEqual([]);
      expect(presenceRoomStep(peers, publish('a', 300, { routeM: -5 }), 1).out).toEqual([]);
    });
  });

  it('a close removes the rower and sends a leave to the rest', () => {
    const { peers } = run([connect('a'), connect('b'), connect('c'), publish('b', 10)]);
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

  describe('#1417 (RR-19)', () => {
    const rosterTo = (out: readonly unknown[], socketId: string) =>
      out.find((o): o is { kind: 'send'; socketId: string; frame: { kind: 'roster'; tMs: number; rowers: { playerId: string; tMs: number }[] } } =>
        typeof o === 'object' && o !== null && 'socketId' in o && o.socketId === socketId && 'frame' in o,
      )?.frame;

    it('FR1: rows carry their own publish time; the roster its send time', () => {
      let peers = run([connect('a'), connect('b'), connect('c')]).peers;
      peers = presenceRoomStep(peers, publish('a', 500), 1_000).peers;
      const step = presenceRoomStep(peers, publish('b', 100), 9_000);
      const frame = rosterTo(step.out, 'c');
      expect(frame?.tMs).toBe(9_000);
      expect(frame?.rowers.map((r) => [r.playerId, r.tMs])).toEqual([['a', 1_000], ['b', 9_000]]);
    });

    it('FR3: a socket that never published is in no roster and no count', () => {
      const { peers } = run([connect('a'), connect('b')]);
      expect(roomCount(peers, 1_000)).toBe(0);
      const step = presenceRoomStep(peers, publish('a', 10), 1);
      expect(rosterTo(step.out, 'b')?.rowers.map((r) => r.playerId)).toEqual(['a']);
    });

    it('FR4: a newcomer is sent the roster at once', () => {
      const { peers } = run([connect('a'), publish('a', 250)]);
      const step = presenceRoomStep(peers, connect('d'), 7_000);
      expect(step.out).toEqual([
        { kind: 'send', socketId: 'd', frame: { kind: 'roster', tMs: 7_000, rowers: [expect.objectContaining({ playerId: 'a', distanceM: 250 })] } },
      ]);
    });

    it('FR5: a tick closes sockets silent for 30 s with 4002, and the rest hear them leave', () => {
      let peers = run([connect('a'), connect('b')], 0).peers;
      peers = presenceRoomStep(peers, publish('a', 1), 1_000).peers;
      peers = presenceRoomStep(peers, publish('b', 1), 20_000).peers;
      expect(presenceRoomStep(peers, { kind: 'tick' }, 1_000 + PRESENCE_IDLE_MS - 1).out).toEqual([]);
      const step = presenceRoomStep(peers, { kind: 'tick' }, 1_000 + PRESENCE_IDLE_MS);
      expect(step.peers.map((p) => p.socketId)).toEqual(['b']);
      expect(step.out).toEqual([
        { kind: 'close', socketId: 'a', code: CLOSE_IDLE, reason: 'idle' },
        { kind: 'send', socketId: 'b', frame: { kind: 'leave', playerId: 'a' } },
      ]);
    });

    it('FR6: a second socket replaces the first with 4003, keeps its place, and no leave goes out', () => {
      let peers = run([connect('a1', 'A'), connect('c')]).peers;
      peers = presenceRoomStep(peers, publish('a1', 300), 1_000).peers;
      const step = presenceRoomStep(peers, connect('a2', 'A'), 2_000);
      expect(step.out[0]).toEqual({ kind: 'close', socketId: 'a1', code: CLOSE_REPLACED, reason: 'replaced' });
      expect(step.out.some((o) => o.kind === 'send' && o.frame.kind === 'leave')).toBe(false);
      expect(step.peers.map((p) => p.socketId)).toEqual(['c', 'a2']);
      expect(step.peers.find((p) => p.socketId === 'a2')).toMatchObject({ distanceM: 300, published: true, tMs: 1_000 });
      // The replaced socket's own close event finds nothing to do.
      expect(presenceRoomStep(step.peers, { kind: 'close', socketId: 'a1' }, 2_001).out).toEqual([]);
    });

    it('FR6: a replacement is not refused by a full room', () => {
      const joined = run(Array.from({ length: MAX_ROUTE_ROOM_SIZE }, (_, i) => connect(`s${i}`)));
      const step = presenceRoomStep(joined.peers, connect('s0-again', 's0'), 1);
      expect(step.peers).toHaveLength(MAX_ROUTE_ROOM_SIZE);
      expect(step.out[0]).toMatchObject({ kind: 'close', socketId: 's0', code: CLOSE_REPLACED });
    });
  });

  it('keeps the wire parser the Worker uses', () => {
    expect(parsePublish({ kind: 'publish', distanceM: 1, speedMps: 2, hueDeg: 3 })).not.toBeNull();
  });
});

// #1425 (RR-27) FR1 — the read-only roster the route dialog lists.
describe('roomRoster (#1425 RR-27)', () => {
  const peer = (playerId: string, over: Partial<RoomPeer> = {}): RoomPeer => ({
    socketId: `s-${playerId}`,
    playerId,
    routeId: 'r',
    distanceM: 100,
    speedMps: 4,
    hueDeg: 0,
    tMs: 1_000,
    published: true,
    ...over,
  });

  it('lists fresh, rowing rowers once each, without the asker', () => {
    const rows = roomRoster(
      [
        peer('a', { routeM: 2_300, dir: -1, state: 'rowing' }),
        peer('a', { socketId: 's-a-old', tMs: 500, routeM: 10 }),
        peer('me'),
        peer('silent', { published: false }),
        peer('stale', { tMs: 1_000 - PRESENCE_IDLE_MS }),
        peer('waiting', { state: 'waiting' }),
        peer('done', { state: 'finished' }),
        peer('paused', { state: 'paused' }),
      ],
      1_000,
      'me',
    );
    expect(rows.map((r) => [r.playerId, r.routeM, r.dir])).toEqual([
      ['a', 2_300, -1],
      ['paused', 100, 1],
    ]);
  });
});
