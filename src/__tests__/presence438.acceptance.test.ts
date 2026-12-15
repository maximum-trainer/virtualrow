/**
 * #438 acceptance, client side, with the real publisher over the real socket
 * adapter (a fake WebSocket underneath):
 *  - AC1: one socket per session; publishes at ≤ 4 Hz while the tab draws
 *    frames (60 fps here) and ≤ 1 Hz while it is hidden (no frames: only the
 *    5 s keep-alive, #1417 FR7).
 *  - AC13: every frame the client sends carries no email, token, athlete id
 *    or coordinates.
 */
import { describe, it, expect } from 'vitest';
import { Effect, Either } from 'effect';
import { WsPresenceService, type WebSocketLike } from '../lib/adapters/wsPresenceService';
import { createPresencePublisher } from '../lib/adapters/presencePublisher';
import type { PresenceAuth, PresenceUpdate } from '../lib/adapters/presenceService';

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  readonly sent: string[] = [];
  readonly sentAt: number[] = [];
  readonly #open: Array<() => void> = [];
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
    this.sentAt.push(clock.t);
  }
  close(): void {
    this.readyState = 3;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addEventListener(type: any, listener: any): void {
    if (type === 'open') this.#open.push(listener as () => void);
  }
  open(): void {
    this.readyState = 1;
    for (const l of this.#open) l();
  }
}

const clock = { t: 0 };
const auth: PresenceAuth = { getAccessToken: () => 'tok-secret-123', getDisplayName: () => 'Ada' };
const runEither = <A, E>(effect: Effect.Effect<A, E>): Promise<Either.Either<A, E>> => Effect.runPromise(Effect.either(effect));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

/** Most publish frames sent in any 1 s window starting at a send. */
const peakPerSecond = (times: readonly number[]): number =>
  Math.max(0, ...times.map((t0) => times.filter((t) => t >= t0 && t < t0 + 1000).length));

describe('#438 AC1 / AC13 — publish rate and payload fields', () => {
  it('opens one socket, publishes ≤ 4 Hz focused and ≤ 1 Hz hidden, and never sends account or location fields', async () => {
    FakeSocket.instances = [];
    const svc = new WsPresenceService({
      baseUrl: 'https://api.test',
      WebSocketCtor: FakeSocket as unknown as new (u: string, p?: string | string[]) => WebSocketLike,
      now: () => clock.t,
    });
    const keepAlive: Array<() => void> = [];
    const publisher = createPresencePublisher({
      service: svc,
      auth,
      optInGate: () => true,
      now: () => clock.t,
      minIntervalMs: 500,
      runEither,
      setInterval: (fn) => (keepAlive.push(fn), setTimeout(() => undefined, 0)),
      clearInterval: () => undefined,
    });
    const update = (d: number): PresenceUpdate => ({ routeId: 'charles', distanceM: d, speedMps: 4, routeM: d, dir: 1 });

    publisher.tick(update(0));
    await flush();
    expect(FakeSocket.instances).toHaveLength(1);
    FakeSocket.instances[0]!.open();

    // Focused: a frame every ~16.7 ms for 10 s.
    for (let f = 1; f <= 600; f += 1) {
      clock.t = Math.round((f * 1000) / 60);
      publisher.tick(update(clock.t / 250));
      await flush();
    }
    const socket = FakeSocket.instances[0]!;
    const publishTimes = (from: number, to: number): number[] =>
      socket.sent.flatMap((s, i) => ((JSON.parse(s) as { kind: string }).kind === 'publish' && socket.sentAt[i]! >= from && socket.sentAt[i]! < to ? [socket.sentAt[i]!] : []));
    const focused = publishTimes(0, 10_001);
    expect(focused.length).toBeGreaterThanOrEqual(10);
    expect(peakPerSecond(focused)).toBeLessThanOrEqual(4);

    // Hidden: no frames for 20 s, the keep-alive timer fires every second.
    const hiddenFrom = clock.t + 1;
    for (let s = 1; s <= 20; s += 1) {
      clock.t += 1000;
      for (const fn of keepAlive) fn();
      await flush();
    }
    const hidden = publishTimes(hiddenFrom, clock.t + 1);
    expect(hidden.length).toBeGreaterThan(0);
    expect(peakPerSecond(hidden)).toBeLessThanOrEqual(1);

    // Still one socket for the whole session.
    expect(FakeSocket.instances).toHaveLength(1);

    // AC13: no frame carries account or location fields, nor the token.
    for (const frame of socket.sent) {
      const keys = Object.keys(JSON.parse(frame) as object);
      for (const banned of ['email', 'access_token', 'athleteId', 'lat', 'lng']) expect(keys, frame).not.toContain(banned);
      expect(frame).not.toContain('tok-secret-123');
    }
    publisher.close();
  });
});
