// #1143 (RV-24) — the `RaceRoom` Durable Object: one per race. It runs the
// start sequence on server time, takes every crew's readings, judges false
// starts and finishes (raceSession.ts), fans out the live standings and
// writes the outcome to D1 (FR5: server authority).
//
// Hibernatable WebSockets like RouteRoom: the session lives in DO storage,
// so a cold wake carries on where it left off.

/// <reference types="@cloudflare/workers-types" />

import { formatOf, loadRace, recordCrew, recordGoAt, recordHost, recordScheduleMissed, recordStart, recordState } from './races';
import { averageSplitSeconds, goIntervalMs } from '../../../../src/lib/domain/race';
import { addLateCrews, isSoloTrial, newSession, nextDeadlineMs, upgradeSession, roomStep, snapshot, type CrewState, type RaceEvent, type RaceSession, type RoomInput } from './raceSession';
import { appearanceOf, type EntryStatus } from './races';

export interface RaceRoomEnv {
  DB?: D1Database;
}

interface Attachment {
  readonly userId: string;
  readonly raceId: string;
}

/** Client → room. */
export type RaceClientMessage =
  | { kind: 'ping'; sentMs: number }
  | { kind: 'start' }
  | { kind: 'ready' }
  | { kind: 'recall' }
  | { kind: 'abandon' }
  | { kind: 'announce'; raceId: string }
  | { kind: 'reading'; metres: number; paceSPer500: number | null; stroke?: { spm: number; strokePhase: number; driveRatio: number } };

export const parseClientMessage = (v: unknown): RaceClientMessage | null => {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  if (m['kind'] === 'ping' && typeof m['sentMs'] === 'number' && Number.isFinite(m['sentMs'])) return { kind: 'ping', sentMs: m['sentMs'] };
  // #1411 (RR-14) FR3 — a client never chooses the interval to "Go": any it sends is dropped.
  if (m['kind'] === 'start') return { kind: 'start' };
  if (m['kind'] === 'ready') return { kind: 'ready' };
  if (m['kind'] === 'recall') return { kind: 'recall' };
  if (m['kind'] === 'abandon') return { kind: 'abandon' };
  // #1403 FR6 — the room checks the id's shape (roomStep), not just its type.
  if (m['kind'] === 'announce' && typeof m['raceId'] === 'string') return { kind: 'announce', raceId: m['raceId'] };
  if (m['kind'] === 'reading' && typeof m['metres'] === 'number' && Number.isFinite(m['metres']) && m['metres'] >= 0) {
    const pace = m['paceSPer500'];
    const reading = { kind: 'reading' as const, metres: m['metres'], paceSPer500: typeof pace === 'number' && Number.isFinite(pace) ? pace : null };
    // #1407 (RR-10) FR1 — the stroke, when all three fields are sane; else the reading alone.
    const spm = m['spm'];
    const phase = m['strokePhase'];
    const drive = m['driveRatio'];
    const sane =
      typeof spm === 'number' && Number.isFinite(spm) && spm >= 0 && spm <= MAX_RELAYED_SPM &&
      typeof phase === 'number' && Number.isFinite(phase) && phase >= 0 && phase < 1 &&
      typeof drive === 'number' && Number.isFinite(drive) && drive > 0 && drive < 1;
    return sane ? { ...reading, stroke: { spm, strokePhase: phase, driveRatio: drive } } : reading;
  }
  return null;
};

const SESSION_KEY = 'session';

/** #1407 FR1 — no erg is rated faster than this. */
const MAX_RELAYED_SPM = 60;

const upgraded = (client: WebSocket, protocol: string | null): Response => {
  const headers = new Headers();
  if (protocol) headers.set('Sec-WebSocket-Protocol', protocol);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new Response(null, { status: 101, webSocket: client, headers } as any);
};

/**
 * #1399 (RR-02) FR2 — refuse a race socket with a close code in 4400–4499
 * (4401 unauthorized, 4403 not entered, 4404 unknown race), so the client
 * stops retrying and says why instead of reconnecting for ever.
 */
export const refuseSocket = (code: number, reason: string, protocol: string | null): Response => {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
  server.accept();
  server.close(code, reason);
  return upgraded(client, protocol);
};

/** #1411 FR8 — a uniform random number in [0, 1) from the platform's CSPRNG. */
const randomUnit = (): number => {
  const word = new Uint32Array(1);
  crypto.getRandomValues(word);
  return (word[0] ?? 0) / 2 ** 32;
};

/**
 * #1411 — before the start the entries are re-read from D1 on every message;
 * what only the room knows (ready marks, false starts counted before a recall,
 * the host-away clock) carries over for the crews still entered.
 */
export const keepRoomState = (stored: RaceSession, reloaded: RaceSession): RaceSession => ({
  ...reloaded,
  goIntervalMs: stored.goIntervalMs,
  hostAwaySinceMs: reloaded.hostId === stored.hostId ? stored.hostAwaySinceMs : null,
  crews: reloaded.crews.map((c) => {
    const was = stored.crews.find((o) => o.id === c.id);
    return was ? { ...c, ready: was.ready, falseStart: was.falseStart, excluded: was.excluded } : c;
  }),
});

/** #1398 FR5 — the status D1 keeps per entry. */
const entryStatus = (c: CrewState): EntryStatus | null =>
  c.excluded ? 'excluded' : c.finishSeconds !== null ? 'finished' : c.outcome;

export class RaceRoom {
  readonly #state: DurableObjectState;
  readonly #env: RaceRoomEnv;
  readonly #now: () => number;
  readonly #random: () => number;

  constructor(state: DurableObjectState, env: RaceRoomEnv, now: () => number = () => Date.now(), random: () => number = randomUnit) {
    this.#state = state;
    this.#env = env;
    this.#now = now;
    this.#random = random;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // #1402 (RR-05) FR1 — a join: re-read the entries and show everyone.
    if (url.pathname === '/entries' && request.method === 'POST') {
      const raceId = url.searchParams.get('raceId');
      if (!raceId) return new Response('Bad Request', { status: 400 });
      await this.entriesChanged(raceId);
      return new Response(null, { status: 204 });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const userId = url.searchParams.get('userId');
    const raceId = url.searchParams.get('raceId');
    if (!userId || !raceId) return new Response('Bad Request', { status: 400 });
    const client = await this.handleUpgrade(userId, raceId);
    const protocol = request.headers.get('Sec-WebSocket-Protocol');
    // #1399 (RR-02) FR2 — a browser sees an HTTP refusal only as close 1006,
    // which it would retry; accept and close with a code it can act on.
    if (client === 'unknown') return refuseSocket(4404, 'unknown-race', protocol);
    if (client === 'not-entered') return refuseSocket(4403, 'not-entered', protocol);
    return upgraded(client, protocol);
  }

  /** #1402 FR1 — the entries changed in D1: reload them (before the start) and broadcast. */
  async entriesChanged(raceId: string): Promise<void> {
    const session = await this.#loadSession(raceId);
    if (!session) return;
    // #1430 FR2 — a race made with a schedule is armed here, before anyone connects.
    await this.#arm(session, this.#now());
    // #1407 FR2 — a new entry brings a kit: this snapshot carries every crew's.
    this.#broadcast(snapshot(session, this.#now(), this.#connected(), { appearance: true }));
  }

  /** Test seam: accept a crew (or the host) into the room. */
  async handleUpgrade(userId: string, raceId: string): Promise<WebSocket | 'unknown' | 'not-entered'> {
    const session = await this.#loadSession(raceId);
    if (!session) return 'unknown';
    if (session.hostId !== userId && !session.crews.some((c) => c.id === userId)) return 'not-entered';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.serializeAttachment({ userId, raceId } satisfies Attachment);
    this.#state.acceptWebSocket(server, [userId]);
    await this.#arm(session, this.#now());
    // #1400 (RR-03) FR5 — everyone hears who is connected; #1407 FR2 — and the
    // new socket hears every crew's kit (once per connection).
    this.#broadcast(snapshot(session, this.#now(), this.#connected(), { appearance: true }));
    return client;
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    if (typeof msg !== 'string') {
      ws.close(1003, 'binary-unsupported');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(msg);
    } catch {
      ws.close(1007, 'invalid-json');
      return;
    }
    const message = parseClientMessage(parsed);
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!message || !att) {
      ws.close(1008, 'invalid-message');
      return;
    }
    const now = this.#now();
    // FR1 — the clock probe the client uses to line its "Go" up with server time.
    if (message.kind === 'ping') {
      this.#send(ws, { kind: 'pong', sentMs: message.sentMs, serverMs: now });
      return;
    }
    const session = await this.#loadSession(att.raceId);
    if (!session) return;
    // #1411 FR3 — the room draws the "Attention" to "Go" interval, 2–4 s.
    // #1433 (RR-15d) FR2 — and for a trial crew's own start, which "ready" asks for after the start.
    const input: RoomInput =
      message.kind === 'start' || message.kind === 'ready' ? { kind: message.kind, intervalMs: goIntervalMs(this.#random()) } : message;
    await this.#apply(session, att.userId, input, now, ws);
  }

  /**
   * #1398 FR4 — the Durable Object alarm: judge DNS / DNF / the time limit
   * with no socket open, write the result, and set the next alarm.
   */
  async alarm(): Promise<void> {
    const stored = await this.#state.storage.get<RaceSession>(SESSION_KEY);
    if (!stored) return;
    // #1430 FR2 — before the start, re-read the entries (a scheduled start draws them all).
    const session = stored.goAtMs === null ? await this.#loadSession(stored.raceId) : upgradeSession(stored);
    if (!session) return;
    // #1411 FR3 — the room draws the "Attention" to "Go" interval for a start it calls itself.
    await this.#apply(session, '', { kind: 'tick', intervalMs: goIntervalMs(this.#random()) }, this.#now(), null);
  }

  /** Run one message through the room's rules; false when nothing changed. */
  async #apply(
    session: RaceSession,
    userId: string,
    message: RoomInput,
    now: number,
    ws: WebSocket | null,
    connected: ReadonlySet<string> = this.#connected(),
  ): Promise<boolean> {
    const step = roomStep(session, userId, message, now, connected);
    if (step.session === session) {
      await this.#arm(session, now);
      return false;
    }
    const next = step.session;
    await this.#save(next);
    if (step.started && this.#env.DB && next.goAtMs !== null) {
      await recordStart(
        this.#env.DB,
        next.raceId,
        next.goAtMs,
        next.crews.map((c) => ({ userId: c.id, lane: c.lane, startOrder: c.startOrder })),
      );
    }
    await this.#persist(next, step.events);
    await this.#arm(next, now);
    if (ws) for (const e of step.toSender) this.#send(ws, e);
    for (const m of step.broadcast) this.#broadcast(m);
    return true;
  }

  /** #1398 FR4 — keep one alarm set for the race's next deadline (#1411: and "Attention", "Go", the host hand-over). */
  async #arm(session: RaceSession, now: number): Promise<void> {
    const at = nextDeadlineMs(session, now);
    if (at === null) await this.#state.storage.deleteAlarm();
    else await this.#state.storage.setAlarm(at);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    // #1400 FR5 — the others see this crew drop to half alpha.
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att) return;
    const session = await this.#loadSession(att.raceId);
    if (!session) return;
    // #1411 FR8 — a host leaving before the start sets the hand-over clock.
    const changed = await this.#apply(session, '', { kind: 'tick' }, this.#now(), null, this.#connected(ws));
    if (!changed) this.#broadcast(snapshot(session, this.#now(), this.#connected(ws)), ws);
  }

  /** #1400 FR5 — the users with a socket open, leaving out one that is closing. */
  #connected(closing?: WebSocket): Set<string> {
    const ids = new Set<string>();
    for (const ws of this.#state.getWebSockets()) {
      if (ws === closing) continue;
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att) ids.add(att.userId);
    }
    return ids;
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
  }

  async #loadSession(raceId: string): Promise<RaceSession | null> {
    const raw = await this.#state.storage.get<RaceSession>(SESSION_KEY);
    const stored = raw ? upgradeSession(raw) : undefined;
    // Before the start, re-read the entries so late joiners are in the draw;
    // #1433 FR2 — a one-at-a-time trial takes new crews until it closes.
    if (stored && stored.goAtMs !== null && !(isSoloTrial(stored) && this.#env.DB)) return stored;
    if (!this.#env.DB) return stored ?? null;
    const loaded = await loadRace(this.#env.DB, raceId);
    if (!loaded) return null;
    const entries = loaded.entries.map((e) => ({
      id: e.user_id,
      name: e.display_name,
      scullClass: e.scull_class,
      category: e.category,
      appearance: appearanceOf(e),
      // #1431 (RR-15b) FR2 — a round of an event rows in the lanes the previous round earned.
      ...(loaded.race.event_id ? { presetLane: e.lane } : {}),
    }));
    if (stored && stored.goAtMs !== null) {
      const grown = addLateCrews(stored, entries);
      if (grown !== stored) await this.#save(grown);
      return grown;
    }
    const fresh = newSession(
      {
        raceId,
        kind: formatOf(loaded.race),
        closesAtMs: loaded.race.closes_at_ms ?? null,
        distanceM: loaded.race.distance_m,
        handicaps: loaded.race.handicaps === 1,
        hostId: loaded.race.host_user_id,
        pursuit: loaded.race.pursuit === 1,
        scheduledAtMs: loaded.race.state === 'open' ? loaded.race.scheduled_at_ms ?? null : null,
      },
      entries,
    );
    // #1398 FR6 — an open race the host called off stays off.
    const reloaded = loaded.race.state === 'abandoned' ? { ...fresh, abandoned: true } : fresh;
    const session = stored ? keepRoomState(stored, reloaded) : reloaded;
    await this.#save(session);
    return session;
  }

  async #save(session: RaceSession): Promise<void> {
    await this.#state.storage.put(SESSION_KEY, session);
  }

  async #persist(session: RaceSession, events: readonly RaceEvent[]): Promise<void> {
    const db = this.#env.DB;
    if (!db) return;
    for (const e of events) {
      if (e.kind === 'rejected' || e.kind === 'next-race') continue;
      if (e.kind === 'schedule-missed') {
        await recordScheduleMissed(db, session.raceId);
        continue;
      }
      if (e.kind === 'host-changed') {
        await recordHost(db, session.raceId, e.hostId);
        continue;
      }
      // #1411 FR7 — called back before "Go": open again, no "Go".
      if (e.kind === 'recalled') {
        await recordState(db, session.raceId, 'open');
        await recordGoAt(db, session.raceId, null);
        continue;
      }
      if (e.kind === 'race-finished') {
        await recordState(db, session.raceId, 'finished');
        continue;
      }
      if (e.kind === 'race-abandoned') {
        await recordState(db, session.raceId, 'abandoned');
        continue;
      }
      if (e.kind === 'false-start') await recordGoAt(db, session.raceId, e.goAtMs);
      const crew = session.crews.find((c) => c.id === e.crewId);
      if (!crew) continue;
      await recordCrew(db, session.raceId, crew.id, {
        falseStarts: crew.falseStart.falseStarts,
        excluded: crew.excluded,
        finishSeconds: crew.finishSeconds,
        adjustedSeconds: crew.adjustedSeconds,
        status: entryStatus(crew),
        underReview: crew.underReview,
        avgSplitSeconds: averageSplitSeconds(crew.finishSeconds, session.distanceM),
        avgRate: crew.avgRate,
      });
    }
  }

  #broadcast(msg: unknown, except?: WebSocket): void {
    for (const ws of this.#state.getWebSockets()) if (ws !== except) this.#send(ws, msg);
  }

  #send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket is closing; webSocketClose cleans up.
    }
  }
}
