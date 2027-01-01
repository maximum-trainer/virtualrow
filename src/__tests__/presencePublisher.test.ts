// #1083 Phase 3 — throttled presence publisher.
import { describe, it, expect, vi } from 'vitest';
import { Effect, Either } from 'effect';
import {
  PresenceAuthFailed,
  PresenceOffline,
  PresenceService,
  type PresenceAuth,
  type PresenceSession,
  type PresenceUpdate,
  type RemoteRower,
} from '../lib/adapters/presenceService';
import { createPresencePublisher } from '../lib/adapters/presencePublisher';

const auth: PresenceAuth = {
  getAccessToken: () => 'tok_123',
  getDisplayName: () => 'Sam',
};

const update = (routeId: string, distanceM = 50, speedMps = 4, extras: Partial<PresenceUpdate> = {}): PresenceUpdate => ({
  routeId,
  distanceM,
  speedMps,
  ...extras,
});

// Synchronous Effect runner so each tick's I/O completes before the next.
const runEitherSync = async <A, E>(effect: Effect.Effect<A, E>): Promise<Either.Either<A, E>> =>
  Effect.runPromise(Effect.either(effect));

/** Flush pending microtasks. Several awaits because connect schedules its own .then. */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

describe('createPresencePublisher', () => {
  it('throttles publish calls to the configured interval', async () => {
    let t = 0;
    const service = new PresenceService();
    const publishSpy = vi.spyOn(service, 'publish');
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      now: () => t,
      minIntervalMs: 500,
      runEither: runEitherSync,
    });

    publisher.tick(update('r1')); // opens the session; no publish yet
    await flush();
    t = 10;
    publisher.tick(update('r1')); // t < interval since connect: publish
    t = 200;
    publisher.tick(update('r1')); // 190 ms later, throttled out
    t = 600;
    publisher.tick(update('r1')); // 590 ms later: publishes
    await flush();

    expect(publishSpy).toHaveBeenCalledTimes(2);
  });

  it('is a no-op while the opt-in gate is off', async () => {
    const service = new PresenceService();
    const publishSpy = vi.spyOn(service, 'publish');
    const connectSpy = vi.spyOn(service, 'connect');
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => false,
      runEither: runEitherSync,
    });
    publisher.tick(update('r1'));
    publisher.tick(update('r1'));
    await flush();
    expect(connectSpy).not.toHaveBeenCalled();
    expect(publishSpy).not.toHaveBeenCalled();
    expect(publisher.playerId).toBeNull();
  });

  it('closes the old session and opens a new one on route change', async () => {
    let t = 0;
    const service = new PresenceService();
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      now: () => t,
      minIntervalMs: 100,
      runEither: runEitherSync,
    });
    publisher.tick(update('alpha'));
    await flush();
    const first = publisher.playerId;
    t = 200;
    publisher.tick(update('beta'));
    await flush();
    const second = publisher.playerId;
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(second).not.toEqual(first);
  });

  it('carries strokePhase + driveRatio through to the service', async () => {
    const seen: PresenceUpdate[] = [];
    const service = new PresenceService();
    vi.spyOn(service, 'publish').mockImplementation((_s: PresenceSession, u: PresenceUpdate) => {
      seen.push(u);
      return Effect.void;
    });
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      minIntervalMs: 0,
      runEither: runEitherSync,
    });
    publisher.tick(update('r1')); // opens
    await flush();
    publisher.tick(update('r1', 100, 4, { strokePhase: 0.33, driveRatio: 0.4, strokeRate: 28 }));
    await flush();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ strokePhase: 0.33, driveRatio: 0.4, strokeRate: 28 });
  });

  it('logs each failure class only once and keeps publishing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const service = new PresenceService();
    vi.spyOn(service, 'publish').mockImplementation(() =>
      Effect.fail(new PresenceOffline({ message: 'nope' })),
    );
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      minIntervalMs: 0,
      runEither: runEitherSync,
    });
    publisher.tick(update('r1'));
    await flush();
    publisher.tick(update('r1'));
    await flush();
    publisher.tick(update('r1'));
    await flush();
    // One warn only for PresenceOffline (plus any connect-time noise).
    const offlineLogs = warn.mock.calls.filter((c) => String(c[0]).includes('PresenceOffline'));
    expect(offlineLogs).toHaveLength(1);
    warn.mockRestore();
  });

  it('close() shuts down the current session', async () => {
    const service = new PresenceService();
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      minIntervalMs: 0,
      runEither: runEitherSync,
    });
    publisher.tick(update('r1'));
    await flush();
    expect(publisher.playerId).not.toBeNull();
    publisher.close();
    expect(publisher.playerId).toBeNull();
  });
});

// Keep the RemoteRower import live (asserts the file compiles without unused-only imports).
void ({} as RemoteRower);

describe('#1416 (RR-18) FR2 — the publisher tells the page about its session', () => {
  it('hands over each session it opens, and null when it closes one', async () => {
    const seen: (string | null)[] = [];
    const publisher = createPresencePublisher({
      service: new PresenceService(),
      auth,
      optInGate: () => true,
      runEither: runEitherSync,
      onSession: (s) => seen.push(s ? s.routeId : null),
    });
    publisher.tick(update('r1'));
    await flush();
    publisher.tick(update('r2')); // route change closes r1, opens r2
    await flush();
    publisher.close();
    expect(seen).toEqual(['r1', null, 'r2', null]);
  });

  it('closes the session (null) on opt-out mid-row, and opens again on opt-in, without a reload', async () => {
    let on = true;
    const seen: (string | null)[] = [];
    const publisher = createPresencePublisher({
      service: new PresenceService(),
      auth,
      optInGate: () => on,
      runEither: runEitherSync,
      onSession: (s) => seen.push(s ? s.routeId : null),
    });
    publisher.tick(update('r1'));
    await flush();
    on = false;
    publisher.tick(update('r1'));
    on = true;
    publisher.tick(update('r1'));
    await flush();
    expect(seen).toEqual(['r1', null, 'r1']);
  });

  it('never connects with the setting off (FR6)', async () => {
    const service = new PresenceService();
    const connect = vi.spyOn(service, 'connect');
    const onSession = vi.fn();
    const publisher = createPresencePublisher({ service, auth, optInGate: () => false, runEither: runEitherSync, onSession });
    for (let i = 0; i < 5; i += 1) publisher.tick(update('r1', i * 10));
    await flush();
    expect(connect).not.toHaveBeenCalled();
    expect(onSession).not.toHaveBeenCalled();
  });

  it('#1417 (RR-19) FR7: re-sends the last update every 5 s when no frame publishes', async () => {
    let t = 0;
    const ticks: Array<() => void> = [];
    const cleared: unknown[] = [];
    const service = new PresenceService();
    const publishSpy = vi.spyOn(service, 'publish');
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      now: () => t,
      runEither: runEitherSync,
      setInterval: (fn) => {
        ticks.push(fn);
        return setTimeout(() => undefined, 0);
      },
      clearInterval: (h) => void cleared.push(h),
    });
    publisher.tick(update('r1', 100, 0));
    await flush();
    expect(ticks).toHaveLength(1);
    t = 100;
    publisher.tick(update('r1', 100, 0)); // sitting easy, still sent
    await flush();
    expect(publishSpy).toHaveBeenCalledTimes(1);
    t = 2_000;
    ticks[0]!(); // under 5 s since the last send: nothing
    expect(publishSpy).toHaveBeenCalledTimes(1);
    t = 5_100;
    ticks[0]!(); // the tab stopped drawing: the last update again
    await flush();
    expect(publishSpy).toHaveBeenCalledTimes(2);
    expect(publishSpy.mock.calls[1]?.[1]).toMatchObject({ routeId: 'r1', distanceM: 100 });
    publisher.close();
    expect(cleared).toHaveLength(1);
  });

  // Laptop run 4 (15 Dec 2026): a tab that drew no frames sent its last
  // position again every 5 s as if it were current, so the other tab drew
  // that boat up to 14 m short. The keep-alive says where the boat has got
  // to at its last speed, and a boat that is not rowing stays put.
  it('the keep-alive reckons a rowing boat forward from its last frame, and leaves a still one', async () => {
    let t = 0;
    const ticks: Array<() => void> = [];
    const service = new PresenceService();
    const publishSpy = vi.spyOn(service, 'publish');
    const publisher = createPresencePublisher({
      service,
      auth,
      optInGate: () => true,
      now: () => t,
      runEither: runEitherSync,
      setInterval: (fn) => (ticks.push(fn), setTimeout(() => undefined, 0)),
      clearInterval: () => undefined,
    });
    publisher.tick(update('r1', 100, 4, { routeM: 900, dir: -1, state: 'rowing' }));
    await flush();
    t = 10;
    publisher.tick(update('r1', 100, 4, { routeM: 900, dir: -1, state: 'rowing' }));
    await flush();
    t = 5_010;
    ticks[0]!();
    await flush();
    t = 10_010;
    ticks[0]!();
    await flush();
    const sent = publishSpy.mock.calls.map((c) => c[1]);
    expect(sent[sent.length - 2]).toMatchObject({ distanceM: 120, routeM: 880 });
    expect(sent[sent.length - 1]).toMatchObject({ distanceM: 140, routeM: 860 });

    publisher.tick(update('r1', 200, 4, { routeM: 700, dir: 1, state: 'paused' }));
    await flush();
    t = 20_000;
    ticks[0]!();
    await flush();
    expect(publishSpy.mock.calls.at(-1)?.[1]).toMatchObject({ distanceM: 200, routeM: 700 });
    publisher.close();
  });

  describe('#1422 (RR-24)', () => {
    const timers = () => {
      const pending: Array<{ fn: () => void; ms: number }> = [];
      return {
        pending,
        setTimeout: (fn: () => void, ms: number) => {
          pending.push({ fn, ms });
          return setTimeout(() => undefined, 0);
        },
        clearTimeout: () => void pending.splice(0),
        setInterval: () => setTimeout(() => undefined, 0),
        clearInterval: () => undefined,
      };
    };

    it('FR4: retries a failed connect, and connects as soon as the rower signs in (FR1 signed-out first)', async () => {
      let token: string | null = null;
      const t = timers();
      const statuses: string[] = [];
      const service = new PresenceService();
      service.connect = (routeId, a) =>
        a.getAccessToken() ? PresenceService.prototype.connect.call(service, routeId, a) : Effect.fail(new PresenceAuthFailed({ message: 'no token' }));
      const publisher = createPresencePublisher({
        service,
        auth: { getAccessToken: () => token, getDisplayName: () => 'Ada' },
        optInGate: () => true,
        runEither: runEitherSync,
        onStatus: (s) => statuses.push(s),
        ...t,
      });
      publisher.tick(update('r1'));
      await flush();
      expect(publisher.status).toBe('signed-out');
      expect(t.pending).toHaveLength(1); // a retry is queued
      token = 'tok-late';
      publisher.tick(update('r1'));
      await flush();
      expect(publisher.status).toBe('live');
      expect(publisher.playerId).not.toBeNull();
      expect(statuses).toEqual(['connecting', 'signed-out', 'live']);
    });

    it('FR4: a connect that throws is retried, quietly, with the status left as it was', async () => {
      const t = timers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const publisher = createPresencePublisher({
        service: new PresenceService(),
        auth,
        optInGate: () => true,
        runEither: () => Promise.reject(new Error('boom')),
        ...t,
      });
      publisher.tick(update('r1'));
      await flush();
      expect(publisher.status).toBe('connecting');
      expect(publisher.playerId).toBeNull();
      expect(t.pending).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith('[PresencePublisher] connect threw:', expect.any(Error));
      warn.mockRestore();
    });

    it('FR4: a route change while a connect is in flight ends with a session for the new route', async () => {
      const resolvers: Array<() => void> = [];
      const service = new PresenceService();
      const real = service.connect.bind(service);
      const routes: string[] = [];
      service.connect = (routeId, a) => {
        routes.push(routeId);
        return Effect.promise(() => new Promise<void>((r) => resolvers.push(r))).pipe(Effect.flatMap(() => real(routeId, a)));
      };
      const sessions: Array<string | null> = [];
      const publisher = createPresencePublisher({
        service,
        auth,
        optInGate: () => true,
        onSession: (s) => sessions.push(s?.routeId ?? null),
        ...timers(),
      });
      publisher.tick(update('r1'));
      publisher.tick(update('r2')); // r1 still connecting
      resolvers.shift()?.();
      await flush();
      await flush();
      resolvers.shift()?.();
      await flush();
      await flush();
      expect(routes).toEqual(['r1', 'r2']);
      expect(sessions).toEqual(['r2']);
    });

    it('FR1: off with the setting off', async () => {
      let on = true;
      const publisher = createPresencePublisher({ service: new PresenceService(), auth, optInGate: () => on, runEither: runEitherSync, ...timers() });
      publisher.tick(update('r1'));
      await flush();
      expect(publisher.status).toBe('live');
      on = false;
      publisher.tick(update('r1'));
      expect(publisher.status).toBe('off');
    });
  });
});

describe('reckonForward (law: a rowing boat only moves its own way, by speed x time)', () => {
  it('moves distance forward and routeM along dir by speed x time; a still boat stays put', async () => {
    const fc = (await import('fast-check')).default;
    const { reckonForward } = await import('../lib/adapters/presencePublisher');
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 10, noNaN: true }),
        fc.integer({ min: 0, max: 30_000 }),
        fc.constantFrom<1 | -1>(1, -1),
        fc.constantFrom(undefined, 'rowing' as const, 'paused' as const, 'waiting' as const, 'finished' as const),
        (speed, ahead, dir, state) => {
          const u: PresenceUpdate = { routeId: 'r', distanceM: 50, speedMps: speed, routeM: 1_000, dir, ...(state ? { state } : {}) };
          const r = reckonForward(u, ahead);
          const moved = state === undefined || state === 'rowing' ? (speed * ahead) / 1000 : 0;
          expect(r.distanceM).toBeCloseTo(50 + moved, 6);
          expect(r.routeM).toBeCloseTo(Math.max(0, 1_000 + dir * moved), 6);
        },
      ),
    );
  });
});
