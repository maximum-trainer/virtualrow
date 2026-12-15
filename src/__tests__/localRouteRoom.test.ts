// #1424 (RR-26) FR2 — two tabs on one route see each other through the local
// room, driven by the real WsPresenceService, with no Worker.
import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { LocalRouteRoom, type PresenceBus } from '../lib/adapters/localRouteRoom';
import { WsPresenceService } from '../lib/adapters/wsPresenceService';
import { CLOSE_FULL, MAX_ROUTE_ROOM_SIZE } from '../lib/domain/presenceRoom';

/** BroadcastChannel stand-in: a post reaches every other member, not the sender. */
const busNetwork = () => {
  const members: Array<{ deliver: (data: unknown) => void }> = [];
  return (): PresenceBus => {
    const listeners: Array<(ev: { data: unknown }) => void> = [];
    const me = { deliver: (data: unknown) => listeners.forEach((l) => l({ data: structuredClone(data) })) };
    members.push(me);
    return {
      postMessage: (m) => members.filter((x) => x !== me).forEach((x) => x.deliver(m)),
      addEventListener: (_t, l) => void listeners.push(l),
      close: () => void members.splice(members.indexOf(me), 1),
    };
  };
};

const now = () => 10_000;
const now0 = { defer: (fn: () => void) => fn(), now };
const auth = (token: string) => ({ getAccessToken: () => token, getDisplayName: () => 'Sam' });

const tab = (bus: PresenceBus) => {
  const room = new LocalRouteRoom({ ...now0, bus });
  const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor, now });
  return { room, service };
};

describe('LocalRouteRoom (#1424 FR2)', () => {
  it('two tabs on one route each see the other rower', () => {
    const join = busNetwork();
    const a = tab(join());
    const b = tab(join());
    const sa = Effect.runSync(a.service.connect('r1', auth('tok-a')));
    const sb = Effect.runSync(b.service.connect('r1', auth('tok-b')));
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 100, speedMps: 4 }));
    Effect.runSync(b.service.publish(sb, { routeId: 'r1', distanceM: 140, speedMps: 4.2 }));
    expect(sa.getSnapshot().map((r) => r.distanceM)).toEqual([140]);
    expect(sb.getSnapshot().map((r) => r.distanceM)).toEqual([100]);
    expect(a.room.count('r1')).toBe(2);
    expect(b.room.count('r1')).toBe(2);
  });

  // Laptop run 15 Dec 2026: the occluded tab got the other tab's updates
  // seconds late and drew its boat 6-18 m behind: a late bus message was
  // stamped as fresh. All tabs share one clock, so a sample is as old as the
  // time since the sender's room took it.
  it('a bus message that arrives late keeps its age', () => {
    let clock = 10_000;
    const held: Array<() => void> = [];
    let hold = false;
    const members: Array<{ deliver: (data: unknown) => void }> = [];
    const join = (): PresenceBus => {
      const listeners: Array<(ev: { data: unknown }) => void> = [];
      const me = { deliver: (data: unknown) => listeners.forEach((l) => l({ data: structuredClone(data) })) };
      members.push(me);
      return {
        postMessage: (m) =>
          members.filter((x) => x !== me).forEach((x) => (hold ? held.push(() => x.deliver(m)) : x.deliver(m))),
        addEventListener: (_t, l) => void listeners.push(l),
        close: () => void members.splice(members.indexOf(me), 1),
      };
    };
    const clocked = (bus: PresenceBus) => {
      const room = new LocalRouteRoom({ defer: (fn) => fn(), now: () => clock, bus });
      return { room, service: new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor, now: () => clock }) };
    };
    const a = clocked(join());
    const b = clocked(join());
    const sa = Effect.runSync(a.service.connect('r1', auth('tok-a')));
    const sb = Effect.runSync(b.service.connect('r1', auth('tok-b')));
    Effect.runSync(b.service.publish(sb, { routeId: 'r1', distanceM: 0, speedMps: 4 }));
    hold = true;
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 100, speedMps: 4 }));
    clock = 14_000;
    hold = false;
    held.splice(0).forEach((deliver) => deliver());
    const seen = sb.getSnapshot().find((r) => r.distanceM === 100);
    expect(seen?.tReceived).toBe(10_000);
  });

  it('a closed tab leaves the other tab’s roster', () => {
    const join = busNetwork();
    const a = tab(join());
    const b = tab(join());
    const sa = Effect.runSync(a.service.connect('r1', auth('tok-a')));
    const sb = Effect.runSync(b.service.connect('r1', auth('tok-b')));
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 100, speedMps: 4 }));
    expect(sb.getSnapshot()).toHaveLength(1);
    a.room.dispose();
    expect(sb.getSnapshot()).toHaveLength(0);
    expect(b.room.count('r1')).toBe(1);
  });

  it('a late tab learns who is already rowing', () => {
    const join = busNetwork();
    const a = tab(join());
    const sa = Effect.runSync(a.service.connect('r1', auth('tok-a')));
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 250, speedMps: 4 }));
    const b = tab(join());
    expect(b.room.count('r1')).toBe(1);
    const sb = Effect.runSync(b.service.connect('r1', auth('tok-b')));
    Effect.runSync(b.service.publish(sb, { routeId: 'r1', distanceM: 10, speedMps: 3 }));
    expect(sa.getSnapshot().map((r) => r.distanceM)).toEqual([10]);
  });

  // Laptop run 4 (15 Dec 2026): a tab drew the other tab's boat 3-14 m short
  // for the first second after it appeared. The late tab's room was told
  // about the other rower by a replay of its last publish, stamped with the
  // replay's time, so a position seconds old (a background tab publishes only
  // its 5 s keep-alive) read as fresh and was never reckoned forward.
  it('a late tab learns the other rower with the true age of its last publish', async () => {
    let clock = 10_000;
    const join = busNetwork();
    const clocked = (bus: PresenceBus) => {
      // Deliveries after the caller listens, as a real socket's are.
      const room = new LocalRouteRoom({ defer: (fn) => queueMicrotask(fn), now: () => clock, bus });
      return { room, service: new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor, now: () => clock }) };
    };
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    };
    const a = clocked(join());
    const sa = await Effect.runPromise(a.service.connect('r1', auth('tok-a')));
    await settle();
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 250, speedMps: 4 }));
    clock = 14_000;
    const b = clocked(join());
    const sb = await Effect.runPromise(b.service.connect('r1', auth('tok-b')));
    await settle();
    const seen = sb.getSnapshot().find((r) => r.distanceM === 250);
    expect(seen?.tReceived).toBe(10_000);
  });

  it('other routes stay apart', () => {
    const join = busNetwork();
    const a = tab(join());
    const b = tab(join());
    const sa = Effect.runSync(a.service.connect('r1', auth('tok-a')));
    Effect.runSync(b.service.connect('r2', auth('tok-b')));
    Effect.runSync(a.service.publish(sa, { routeId: 'r1', distanceM: 1, speedMps: 1 }));
    expect(b.room.count('r2')).toBe(1);
    expect(a.room.count('r1')).toBe(1);
  });

  it('refuses the socket past the cap with the room-full code, after the caller can listen', async () => {
    const room = new LocalRouteRoom({ now, bus: null });
    for (let i = 0; i < MAX_ROUTE_ROOM_SIZE; i += 1) new room.WebSocketCtor('local:///api/presence/ws/r1');
    const codes: number[] = [];
    const late = new room.WebSocketCtor('local:///api/presence/ws/r1');
    late.addEventListener('close', (ev) => void codes.push(ev.code));
    expect(codes).toEqual([]);
    await Promise.resolve();
    expect(codes).toEqual([CLOSE_FULL]);
    expect(late.readyState).toBe(3);
    expect(room.count('r1')).toBe(MAX_ROUTE_ROOM_SIZE);
  });
});

describe('LocalRouteRoom bots (#1424 FR3)', () => {
  it('bots reach another tab through the room and follow their script', () => {
    const join = busNetwork();
    let t = 10_000;
    const ticks: Array<() => void> = [];
    const clock = {
      defer: (fn: () => void) => fn(),
      now: () => t,
      setInterval: (fn: () => void) => {
        ticks.push(fn);
        return setTimeout(() => undefined, 0);
      },
      clearInterval: () => void ticks.splice(0),
    };
    const botTab = new LocalRouteRoom({ ...clock, bus: join() });
    const rowerTab = new LocalRouteRoom({ ...clock, bus: join() });
    const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: rowerTab.WebSocketCtor, now: clock.now });
    const session = Effect.runSync(service.connect('r1', auth('tok')));
    expect(rowerTab.rowerRoutes()).toEqual(['r1']);
    const stop = botTab.startBots('r1', [
      { name: 'Bot 1', startM: 50, speedMps: 4, strokeRate: 24, direction: 'up', leaveAtS: 3 },
      { name: 'Bot 2', startM: 20, speedMps: 4, strokeRate: 24, direction: 'up', stopAtM: 24 },
    ]);
    expect(botTab.rowerRoutes()).toEqual([]);
    expect(session.getSnapshot().map((r) => r.distanceM).sort((a, b) => a - b)).toEqual([20, 50]);
    t += 2_000;
    ticks.forEach((f) => f());
    expect(session.getSnapshot().map((r) => r.distanceM).sort((a, b) => a - b)).toEqual([24, 58]);
    t += 2_000;
    ticks.forEach((f) => f());
    expect(session.getSnapshot()).toHaveLength(1);
    stop();
    expect(session.getSnapshot()).toHaveLength(0);
  });

  it('#1418 (RR-20) a bot rowing down the route publishes its route position and dir -1', () => {
    const join = busNetwork();
    let t = 10_000;
    const ticks: Array<() => void> = [];
    const clock = {
      defer: (fn: () => void) => fn(),
      now: () => t,
      setInterval: (fn: () => void) => {
        ticks.push(fn);
        return setTimeout(() => undefined, 0);
      },
      clearInterval: () => void ticks.splice(0),
    };
    const botTab = new LocalRouteRoom({ ...clock, bus: join() });
    const rowerTab = new LocalRouteRoom({ ...clock, bus: join() });
    const service = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: rowerTab.WebSocketCtor, now: clock.now });
    const session = Effect.runSync(service.connect('r1', auth('tok')));
    const stop = botTab.startBots('r1', [{ name: 'Bot 1', startM: 500, speedMps: 4, strokeRate: 24, direction: 'down' }]);
    expect(session.getSnapshot()[0]).toMatchObject({ distanceM: 500, dir: -1 });
    t += 2_000;
    ticks.forEach((f) => f());
    expect(session.getSnapshot()[0]).toMatchObject({ distanceM: 492, dir: -1 });
    stop();
  });
});
