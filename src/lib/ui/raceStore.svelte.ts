/**
 * #1143 (RV-24) — the race the rower is in: the lobby (create, join), the
 * live connection, the start on server time, and what the ride needs from
 * it (where to hold the boat, the opponents in their lanes, standings).
 *
 * The maintainer's decisions (12-12): any route the host picks, signed-in rowers only,
 * World Rowing masters category picked when joining.
 */
import { Effect, Either } from 'effect';
import { MAX_HEAD_ENTRIES, MAX_LANES, laneOffsets, startPhase, windDownMetres, type StartPhase } from '../domain/race';
import { hexToSrgb01, raceColour } from '../scene/raceColours';
import type { RideRaceCourse } from './rideCanvas';
import type { RaceSegment } from '../types';
import type { PresenceAppearance, RemoteRower } from '../adapters/presenceService';
import { asAppearance } from '../adapters/wsPresenceService';
import { cadenceForPace } from '../domain/concept2';
import {
  type CreateRaceInput,
  type JoinRaceInput,
  type OpenRace,
  type Race,
  type RaceApiClient,
  type RaceApiError,
  type RaceState,
} from '../adapters/raceApiClient';
import type { MastersCategory, ScullClass } from '../domain/mastersHandicap';

/** #1402 (RR-05) — a crew as the lobby lists it. */
export interface LobbyCrew {
  readonly id: string;
  readonly name: string;
  readonly scullClass: ScullClass | null;
  readonly category: MastersCategory | null;
  /** Null when the room has not said (no live connection). */
  readonly connected: boolean | null;
  readonly mine: boolean;
  /** #1411 (RR-14) FR1 — ready for the start; null when the room has not said. */
  readonly ready: boolean | null;
}
import type { RaceConnectionStatus, RaceRefusal, RaceRoomConnection, RaceRoomEvent, RaceRoomState, RaceStrokeInput } from '../adapters/raceRoomClient';

export type RaceNotice =
  | { readonly kind: 'false-start'; readonly mine: boolean; readonly name: string; readonly excluded: boolean }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'finished' }
  /** #1398 (RR-01) — my crew was judged DNS or DNF. */
  /** #1411 FR2 — `notReady`: left out at the start for not being ready. */
  | { readonly kind: 'out'; readonly outcome: 'dns' | 'dnf'; readonly notReady?: boolean }
  | { readonly kind: 'abandoned' }
  /** #1411 FR7 — the host called the crews back before "Go". */
  | { readonly kind: 'recalled' }
  /** #1411 FR8 — the host was away: `mine` when I host now. */
  | { readonly kind: 'host-changed'; readonly mine: boolean; readonly name: string }
  /** #1430 (RR-15a) FR2 — the scheduled start found too few crews ready; the host starts by hand. */
  | { readonly kind: 'schedule-missed'; readonly readyCrews: number };

export interface RaceStoreDeps {
  readonly api: RaceApiClient | null;
  readonly connect: ((raceId: string) => RaceRoomConnection | null) | null;
  readonly now?: () => number;
  /** #1414 — the race runs in this tab on the local simulator, no server or sign-in. */
  readonly simulated?: boolean;
}

interface CrewTrack {
  readonly metres: number;
  /** Local time the metres last changed. */
  readonly atMs: number;
  readonly speedMps: number;
}

/** #1400 (RR-03) FR2 — metres unchanged this long means the crew has stopped. */
export const STOPPED_AFTER_MS = 1500;
/** #1403 (RR-06) FR4 — how long the room stays open after the race finishes. */
export const RACE_LINGER_MS = 60_000;

/** #1400 FR3 — the most a race opponent is dead-reckoned past its last sample. */
export const RACE_MAX_EXTRAPOLATION_MS = 1500;

const wrap01 = (x: number): number => x - Math.floor(x);

export const raceErrorMessage = (e: RaceApiError): string => {
  switch (e._tag) {
    case 'RaceAuthRequired':
      return 'Sign in with intervals.icu to race.';
    case 'RaceUnreachable':
      return 'The race server could not be reached. Try again in a moment.';
    case 'RaceRejected':
      return (
        {
          'race-full': 'This race is full.',
          'race-closed': 'This race has already started.',
          'unknown-race': 'That race link is not valid.',
          'category-required': 'Pick your boat and masters category: this race has handicaps on.',
          'distance-exceeds-route': 'That race is longer than the route. Pick a shorter distance.',
        }[e.code] ?? 'The race server refused that.'
      );
  }
};

/** #1399 (RR-02) FR2 — what to tell the rower when the room refuses the socket. */
export const raceRefusalMessage = (r: RaceRefusal): string =>
  ({
    unauthorized: 'Your sign-in has expired. Sign in again to race.',
    'not-entered': 'You are not entered in this race.',
    'unknown-race': 'That race no longer exists.',
    refused: 'The race server refused the connection.',
  })[r];

export class RaceStore {
  #deps = $state.raw<RaceStoreDeps>({ api: null, connect: null });
  #conn: RaceRoomConnection | null = null;
  #tracks = new Map<string, CrewTrack>();
  /** #1400 FR1 — local time of the last room state (every listed crew is fresh as of then). */
  #listedAtMs = 0;
  #unsubs: (() => void)[] = [];
  #linger: ReturnType<typeof setTimeout> | null = null;
  /** #1407 (RR-10) FR2 — each crew's kit, as the room last carried it. */
  #kits = new Map<string, PresenceAppearance>();
  /** #1407 FR1 — the stroke the engine last reported for my boat. */
  #stroke: RaceStrokeInput | undefined = undefined;
  /** Server time of the last room state (the stroke phases are carried to it). */
  #listedServerMs = 0;

  race = $state<Race | null>(null);
  live = $state<RaceRoomState | null>(null);
  error = $state<string | null>(null);
  busy = $state(false);
  notice = $state<RaceNotice | null>(null);
  /** #1399 FR4 — the live connection's state; the HUD shows "Reconnecting…" while it is not open. */
  connection = $state<RaceConnectionStatus | null>(null);
  /**
   * #1404 (RR-07) FR3 — the water width over the race course, in metres,
   * measured by the row page from the route's water edges (null: unknown).
   */
  waterWidthM = $state<number | null>(null);
  /** Server time, refreshed by `tick()` each frame. */
  serverNowMs = $state(0);
  /** The rower's monitor metres at their "Go": the boat counts from here. */
  #baseline: number | null = null;

  constructor(deps: RaceStoreDeps) {
    this.#deps = deps;
  }

  get available(): boolean {
    return this.#deps.api !== null;
  }

  /** #1414 (RR-17) — the race is played on the local simulator. */
  get simulated(): boolean {
    return this.#deps.simulated === true;
  }

  /**
   * #1414 — swap the server for another (the local race simulator, or back).
   * Leaves any race in hand first, so nothing is sent to the old room.
   */
  useDeps(deps: RaceStoreDeps): void {
    this.leave();
    this.race = null;
    this.error = null;
    this.busy = false;
    this.#deps = deps;
  }

  get isHost(): boolean {
    // #1411 FR8 — the room says who hosts now; the API's host until it has.
    return this.race !== null && (this.live?.hostId ?? this.race.hostId) === this.race.you;
  }

  /** #1411 FR3 — server time of "Attention", once the start is called. */
  get attentionAtMs(): number | null {
    return this.live?.attentionAtMs ?? null;
  }

  /** #1411 FR3 — the start is called ("Go to the start" or later), though "Go" may not be told yet. */
  get started(): boolean {
    return this.goAtMs !== null || this.attentionAtMs !== null;
  }

  /** #1411 FR1, FR2 — the crews ready for the start. */
  get readyCrews(): readonly LobbyCrew[] {
    return this.crews.filter((c) => c.ready === true);
  }

  /** #1411 FR2 — who is not ready yet (named to the host). */
  get notReadyCrews(): readonly LobbyCrew[] {
    return this.crews.filter((c) => c.ready !== true);
  }

  /** #1411 FR2 — two ready crews start a race (one, when only one is entered). */
  get canStart(): boolean {
    const entered = this.crews.length;
    // #1433 (RR-15d) FR3 — one ready crew starts a time trial.
    const needed = this.race?.kind === 'trial' ? 1 : Math.min(2, entered);
    return this.isHost && this.state === 'open' && entered > 0 && this.readyCrews.length >= needed;
  }

  /** #1433 FR2 — my crew is in a one-at-a-time trial and has not had its own start yet. */
  get awaitingMyStart(): boolean {
    const you = this.race?.you;
    return this.live?.crews.find((c) => c.id === you)?.awaitingStart === true;
  }

  /** #1433 FR2 — a one-at-a-time trial's closing time, from the room, else the API. */
  get closesAtMs(): number | null {
    return this.live?.closesAtMs ?? this.race?.closesAtMs ?? null;
  }

  get entered(): boolean {
    const you = this.race?.you;
    if (!you) return false;
    return (this.race?.entries.some((e) => e.id === you) ?? false) || (this.live?.crews.some((c) => c.id === you) ?? false);
  }

  get goAtMs(): number | null {
    // #1411 FR3 — the live room withholds "Go" until it is set: never fall back to the API's.
    const live = this.live;
    return live ? live.goAtMs : (this.race?.goAtMs ?? null);
  }

  /** My own start (head races start 10 s apart; #1413 a pursuit by allowance). */
  get myGoAtMs(): number | null {
    const go = this.goAtMs;
    if (go === null || !this.race || this.awaitingMyStart) return null;
    const me = this.live?.crews.find((c) => c.id === this.race?.you);
    return go + this.#startOffsetMs(me ?? null);
  }

  /** #1413 FR3 — a crew's own start after "Go": the room's figure, else the head-race order. */
  #startOffsetMs(c: { readonly startOrder: number | null; readonly startOffsetMs?: number } | null): number {
    if (c?.startOffsetMs !== undefined) return c.startOffsetMs;
    return this.race?.kind === 'head' ? (c?.startOrder ?? 0) * 10_000 : 0;
  }

  get phase(): StartPhase {
    const go = this.myGoAtMs;
    // A head crew after the first has its "Attention" 3 s before its own start.
    // #1433 FR2 — a trial crew on its own start likewise.
    if (go !== null) return startPhase(go, this.serverNowMs, this.race?.kind === 'head' || go !== this.goAtMs ? null : this.attentionAtMs);
    if (this.awaitingMyStart) return 'waiting';
    // #1411 FR3 — "Go" is not told until it is set: "Attention" holds till then.
    const attention = this.attentionAtMs;
    return attention !== null && this.serverNowMs >= attention ? 'attention' : 'waiting';
  }

  /**
   * Seconds to the next call I can know: "Attention" during "Go to the start"
   * (#1411 FR3), or my own "Go" when it is told (a head crew after the first).
   */
  get countdownSeconds(): number | null {
    const now = this.serverNowMs;
    const go = this.myGoAtMs;
    if (go !== null) return now >= go || this.phase === 'attention' ? null : Math.ceil((go - now) / 1000);
    if (this.awaitingMyStart) return null;
    const attention = this.attentionAtMs;
    if (attention === null || now >= attention) return null;
    return Math.ceil((attention - now) / 1000);
  }

  /**
   * #1402 (RR-05) FR4 — the race's state from the live room when connected
   * (so it moves on at the start, the finish and an abandon), else from the API.
   */
  get state(): RaceState | null {
    const live = this.live;
    if (live) return live.abandoned ? 'abandoned' : live.finished ? 'finished' : live.goAtMs !== null || (live.attentionAtMs ?? null) !== null ? 'racing' : 'open';
    const race = this.race;
    // #1403 — "Go" is set: the race is on even before the API's state says so.
    return race ? (race.state === 'open' && race.goAtMs !== null ? 'racing' : race.state) : null;
  }

  /**
   * #1402 FR2, FR3 — who is in the race: the live room's crews when present
   * (it re-reads entries on every join), else the API's entries.
   */
  get crews(): readonly LobbyCrew[] {
    const race = this.race;
    if (!race) return [];
    const byId = new Map(race.entries.map((e) => [e.id, e]));
    const live = this.live;
    if (live) {
      return live.crews.map((c) => {
        const e = byId.get(c.id);
        return {
          id: c.id,
          name: c.name,
          scullClass: e?.scullClass ?? null,
          category: e?.category ?? null,
          connected: c.connected ?? null,
          mine: c.id === race.you,
          ready: c.ready ?? null,
        };
      });
    }
    return race.entries.map((e) => ({ id: e.id, name: e.name, scullClass: e.scullClass, category: e.category, connected: null, mine: e.id === race.you, ready: null }));
  }

  /** #1402 FR5 — how many crews the race takes. */
  get capacity(): number {
    const format = this.race?.kind === 'head' ? MAX_HEAD_ENTRIES : MAX_LANES;
    // #1404 (RR-07) FR4 — a narrow river takes fewer lanes.
    return Math.min(format, this.race?.maxCrews ?? format);
  }

  get mine() {
    return this.live?.crews.find((c) => c.id === this.race?.you) ?? null;
  }

  /** #1403 (RR-06) FR1 — my crew has finished, been excluded or been judged DNS / DNF. */
  get myCrewDone(): boolean {
    const me = this.mine;
    if (me) return me.finishSeconds !== null || me.excluded || (me.outcome ?? null) !== null;
    // Not connected yet: the API's entry says.
    const entry = this.race?.entries.find((e) => e.id === this.race?.you);
    return entry !== undefined && (entry.finishSeconds !== null || entry.excluded || (entry.status ?? null) !== null);
  }

  /**
   * #1403 FR1, FR4 — I am on the water in this race: the start is called,
   * I am entered and my crew is not done. The row page sends readings, holds
   * the boat for the start and skips the solo 3-2-1 only while this holds.
   */
  get inRace(): boolean {
    const live = this.live;
    return live !== null && this.started && !live.abandoned && !live.finished && this.entered && !this.myCrewDone;
  }

  /** #1403 FR6 — the race "Row it again" created, as announced in this room. */
  get nextRaceId(): string | null {
    return this.live?.nextRaceId ?? null;
  }

  /** #1430 FR2 — when the room starts the race itself: the room's word first, then the API's. */
  get scheduledAtMs(): number | null {
    if (this.started) return null;
    const live = this.live?.scheduledAtMs;
    return live !== undefined ? live : this.race?.scheduledAtMs ?? null;
  }

  /** #1430 FR2 — whole seconds until the scheduled start on server time (`tick()`), null without one. */
  get scheduledInSeconds(): number | null {
    const at = this.scheduledAtMs;
    const now = this.serverNowMs > 0 ? this.serverNowMs : this.#now();
    return at === null ? null : Math.max(0, Math.ceil((at - now) / 1000));
  }

  /** #1430 FR1, FR3 — the open public races, for the Race screen. */
  openRaces: OpenRace[] = $state([]);

  async loadOpenRaces(): Promise<void> {
    if (!this.#deps.api) return;
    const list = await this.#run(this.#deps.api.listOpen());
    if (list) this.openRaces = list;
  }

  async #run<A>(effect: Effect.Effect<A, RaceApiError>): Promise<A | null> {
    this.busy = true;
    this.error = null;
    const out = await Effect.runPromise(Effect.either(effect));
    this.busy = false;
    if (Either.isLeft(out)) {
      this.error = raceErrorMessage(out.left);
      return null;
    }
    return out.right;
  }

  async create(input: CreateRaceInput): Promise<Race | null> {
    if (!this.#deps.api) return null;
    const race = await this.#run(this.#deps.api.create(input));
    if (race) this.race = race;
    return race;
  }

  async load(raceId: string): Promise<Race | null> {
    if (!this.#deps.api) return null;
    // #1403 FR4 — opening another race leaves the one in hand.
    if (this.race && this.race.id !== raceId) this.leave();
    const race = await this.#run(this.#deps.api.get(raceId));
    if (race) this.race = race;
    return race;
  }

  async join(input: JoinRaceInput): Promise<Race | null> {
    if (!this.#deps.api || !this.race) return null;
    const race = await this.#run(this.#deps.api.join(this.race.id, input));
    if (race) this.race = race;
    return race;
  }

  /**
   * #1403 FR6 — "Row it again": a new race with this one's settings, its id
   * announced in this room so the other crews can follow, then this room is left.
   */
  again(): Promise<Race | null> {
    const api = this.#deps.api;
    const old = this.race;
    if (!api || !old) return Promise.resolve(null);
    const input: CreateRaceInput = {
      kind: old.kind,
      routeId: old.routeId,
      routeName: old.routeName,
      distanceM: old.distanceM,
      handicaps: old.handicaps,
      ...(old.maxCrews ? { maxCrews: old.maxCrews } : {}),
      ...(old.routeLengthM ? { routeLengthM: old.routeLengthM } : {}),
    };
    // A crew that rowed the old race is entered in the new one as it was.
    const me = old.entries.find((e) => e.id === old.you);
    const join: JoinRaceInput | null = me
      ? {
          displayName: me.name,
          ...(me.scullClass ? { scullClass: me.scullClass } : {}),
          ...(me.category ? { category: me.category } : {}),
          ...(me.appearance ? { appearance: me.appearance } : {}),
        }
      : null;
    const made = Effect.flatMap(api.create(input), (next) => (join ? api.join(next.id, join) : Effect.succeed(next)));
    const announced = Effect.tap(made, (next) => Effect.sync(() => this.#conn?.announce(next.id)));
    return this.#run(announced).then((next) => {
      if (next) {
        this.leave();
        this.race = next;
      }
      return next;
    });
  }

  /** Open the live race (host and entrants). Idempotent. */
  connect(): void {
    if (this.#conn || !this.race || !this.#deps.connect) return;
    const conn = this.#deps.connect(this.race.id);
    if (!conn) return;
    this.#conn = conn;
    this.connection = conn.status();
    this.#unsubs.push(
      conn.onState((s) => this.#onState(s)),
      conn.onEvent((e) => this.#onEvent(e)),
      conn.onStatus((s) => this.#onStatus(s)),
    );
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  /**
   * Keep each crew's speed from successive states, so the engine can glide
   * between them. #1400 FR2 — a crew whose metres have not changed for
   * STOPPED_AFTER_MS has stopped: its speed decays to 0.
   */
  #onState(s: RaceRoomState): void {
    const at = this.#now();
    this.#listedAtMs = at;
    // #1408 (RR-11) FR4 — server times onto this clock, with the offset the connection measured.
    const offset = this.#conn ? this.#conn.serverNow() - at : 0;
    for (const c of s.crews) {
      const prev = this.#tracks.get(c.id);
      if (typeof c.sampleAtMs === 'number' && typeof c.speedMps === 'number') {
        // #1408 FR1 — the room's own speed and sample time.
        if (!prev || prev.metres !== c.metres || prev.speedMps !== c.speedMps) {
          this.#tracks.set(c.id, { metres: c.metres, atMs: c.sampleAtMs - offset, speedMps: Math.max(0, c.speedMps) });
        }
      } else if (!prev || prev.metres !== c.metres) {
        const dt = prev ? (at - prev.atMs) / 1000 : 0;
        const speed = prev && dt > 0.2 ? Math.max(0, (c.metres - prev.metres) / dt) : (prev?.speedMps ?? 0);
        this.#tracks.set(c.id, { metres: c.metres, atMs: at, speedMps: c.finishSeconds !== null ? 0 : speed });
      } else if (prev.speedMps !== 0 && at - prev.atMs >= STOPPED_AFTER_MS) {
        this.#tracks.set(c.id, { ...prev, speedMps: 0 });
      }
    }
    for (const c of s.crews) {
      const kit = c.appearance === undefined ? null : asAppearance(c.appearance);
      if (kit) this.#kits.set(c.id, kit);
    }
    this.#listedServerMs = s.serverMs;
    this.live = s;
  }

  #onStatus(s: RaceConnectionStatus): void {
    this.connection = s;
    const refused = this.#conn?.refusal() ?? null;
    if (s === 'closed' && refused) {
      // FR2 — the room refused us: say why, and let a later connect() try afresh.
      this.error = raceRefusalMessage(refused);
      for (const u of this.#unsubs) u();
      this.#unsubs = [];
      this.#conn = null;
    }
  }

  /** #1399 FR4 — the server cannot hear this rower right now. */
  get reconnecting(): boolean {
    return this.#conn !== null && (this.connection === 'reconnecting' || this.connection === 'connecting');
  }

  #onEvent(e: RaceRoomEvent): void {
    if (e.kind === 'false-start') {
      const mine = e.crewId === this.race?.you;
      const name = this.live?.crews.find((c) => c.id === e.crewId)?.name ?? 'A crew';
      this.notice = { kind: 'false-start', mine, name, excluded: e.excluded };
      // The baseline stays: readings before the re-called "Go" move it on,
      // so a late event never throws the boat back to the start.
    } else if (e.kind === 'rejected') {
      this.notice = { kind: 'rejected' };
    } else if (e.kind === 'race-finished') {
      this.notice = { kind: 'finished' };
      // FR4 — stop listening a minute after the finish.
      if (this.#linger !== null) clearTimeout(this.#linger);
      this.#linger = setTimeout(() => this.leave(), RACE_LINGER_MS);
    } else if ((e.kind === 'dns' || e.kind === 'dnf') && e.crewId === this.race?.you) {
      // #1411 FR2 — a DNS before "Go" can only be the start leaving me out.
      const notReady = e.kind === 'dns' && this.goAtMs === null;
      this.notice = notReady ? { kind: 'out', outcome: 'dns', notReady } : { kind: 'out', outcome: e.kind };
    } else if (e.kind === 'race-abandoned') {
      this.notice = { kind: 'abandoned' };
    } else if (e.kind === 'recalled') {
      this.notice = { kind: 'recalled' };
    } else if (e.kind === 'host-changed') {
      const mine = e.hostId === this.race?.you;
      this.notice = { kind: 'host-changed', mine, name: this.live?.crews.find((c) => c.id === e.hostId)?.name ?? 'Another crew' };
    } else if (e.kind === 'schedule-missed') {
      this.notice = { kind: 'schedule-missed', readyCrews: e.readyCrews };
    }
  }

  start(): void {
    if (this.isHost) this.#conn?.start();
  }

  /**
   * #1411 FR1 — tell the room my crew is ready: the row page calls this once
   * the socket is open, the monitor connected and the start area loaded.
   * Sent while the room has not marked me ready; nothing once the start is called.
   */
  ready(): void {
    // #1433 FR2 — in a one-at-a-time trial "ready" after the start asks for my own start.
    if (!this.entered || (this.started && !this.awaitingMyStart) || this.connection !== 'open' || (this.mine?.ready === true && !this.awaitingMyStart)) return;
    this.#conn?.ready();
  }

  /** #1411 FR7 — the host calls the crews back before "Go". */
  recall(): void {
    if (this.isHost && this.started && this.goAtMs === null) this.#conn?.recall();
  }

  /** #1398 FR6 — the host calls an open or running race off. */
  abandon(): void {
    if (this.isHost) this.#conn?.abandon();
  }

  /** Call each frame: refreshes server time. */
  tick(): void {
    if (this.#conn) this.serverNowMs = this.#conn.serverNow();
  }

  /**
   * Feed a monitor reading: sent to the server (which judges it), and the
   * local baseline is held at the last reading before my "Go".
   */
  reading(monitorMetres: number, paceSPer500: number | null): void {
    if (!this.#conn) return;
    this.tick();
    const go = this.myGoAtMs;
    if (go === null || this.serverNowMs < go) this.#baseline = monitorMetres;
    else if (this.#baseline === null) this.#baseline = monitorMetres;
    this.#conn.sendReading(monitorMetres, paceSPer500, this.#stroke);
  }

  /**
   * #1407 FR1 — the engine's per-frame stroke for my boat (rate, phase and
   * drive ratio), sent with the next reading so the other crews see it.
   */
  noteStroke(update: { readonly strokeRate?: number; readonly strokePhase?: number; readonly driveRatio?: number }): void {
    const { strokeRate, strokePhase, driveRatio } = update;
    this.#stroke =
      strokeRate !== undefined && strokePhase !== undefined && driveRatio !== undefined
        ? { spm: strokeRate, strokePhase, driveRatio }
        : undefined;
  }

  /** The boat's metres along the course: held at the start until "Go". */
  boatMetres(monitorMetres: number): number {
    const go = this.myGoAtMs;
    if (go === null || this.serverNowMs < go || this.#baseline === null) return 0;
    const raw = Math.max(0, monitorMetres - this.#baseline);
    // #1410 (RR-13) FR4 — over the line the boat eases to a stop 50 m on.
    return this.race ? windDownMetres(raw, this.race.distanceM) : raw;
  }

  /**
   * #1404 FR1 — where my boat rows: my drawn lane's offset from the course
   * line (regatta), 0 for a head race or before lanes are drawn.
   */
  get laneOffsetM(): number {
    const live = this.live;
    const race = this.race;
    if (!live || !race || race.kind !== 'regatta') return 0;
    const lane = this.mine?.lane ?? null;
    if (lane === null) return 0;
    return laneOffsets(Math.max(1, live.crews.length), this.waterWidthM)[lane - 1] ?? 0;
  }

  /**
   * #1409 (RR-12) — a crew's race colour (`#RRGGBB`): by lane in a regatta, by
   * start order in a head race; null before the draw.
   */
  /**
   * #1413 (RR-16) FR6 — a crew's handicap allowance over the race in seconds,
   * as the room computes it; null without handicaps, before the room has said,
   * or when it is 0 (scratch).
   */
  allowanceOf(crewId: string): number | null {
    if (!this.race?.handicaps) return null;
    const a = this.live?.crews.find((c) => c.id === crewId)?.allowanceSeconds;
    return a !== undefined && a > 0 ? a : null;
  }

  /** #1413 FR2 — the live order is on adjusted time (handicaps on, not a pursuit start). */
  get adjustedOrder(): boolean {
    return this.race?.handicaps === true && this.race.pursuit !== true;
  }

  colourOf(crewId: string): string | null {
    const race = this.race;
    if (!race) return null;
    const live = this.live?.crews.find((c) => c.id === crewId);
    const entry = race.entries.find((e) => e.id === crewId);
    const lane = live?.lane ?? entry?.lane ?? null;
    const startOrder = live?.startOrder ?? entry?.startOrder ?? null;
    return raceColour(race.kind, { lane, startOrder });
  }

  /** #1409 FR5 — my own boat's race colour, while I am linked to the race. */
  get myColour(): string | null {
    const race = this.race;
    return race && this.live && this.entered ? this.colourOf(race.you) : null;
  }

  /**
   * #1410 (RR-13) FR2, FR3, FR6 — the course the engine marks while I race:
   * the race distance, and in a regatta each lane's centre on this water.
   */
  get course(): RideRaceCourse | null {
    const live = this.live;
    const race = this.race;
    if (!live || !race || !this.entered) return null;
    return race.kind === 'regatta'
      ? { distanceM: race.distanceM, kind: 'regatta', laneCentresM: laneOffsets(Math.max(1, live.crews.length), this.waterWidthM) }
      : { distanceM: race.distanceM, kind: 'head' };
  }

  /**
   * #1410 FR4 — my result, once the room has timed me over the line: place
   * (null while it is not yet known), crews in the race, time and gap.
   */
  get myResult(): { place: number | null; of: number; finishSeconds: number; gapSeconds: number | null } | null {
    const live = this.live;
    const me = this.mine;
    if (!live || !me || me.finishSeconds === null) return null;
    const standing = live.standings.find((s) => s.id === me.id);
    return {
      place: standing?.position ?? null,
      of: live.crews.length,
      finishSeconds: me.finishSeconds,
      gapSeconds: standing?.gapSeconds ?? null,
    };
  }

  #segment: RaceSegment | null = null;

  /**
   * #1410 (RR-13) FR5 — once I am timed over the line, the race inside my row:
   * its start and finish on the row's clock (`sessionSeconds` is the row's
   * elapsed time now) and monitor metres, and the row's new name. Worked out
   * once and kept.
   */
  raceSegment(sessionSeconds: number): RaceSegment | null {
    if (this.#segment) return this.#segment;
    const result = this.myResult;
    const race = this.race;
    const go = this.myGoAtMs;
    if (!result || !race || go === null || this.#baseline === null) return null;
    const serverNow = Math.max(this.serverNowMs, this.#conn?.serverNow() ?? 0);
    const startSeconds = Math.max(0, sessionSeconds - Math.max(0, serverNow - go) / 1000);
    const place = result.place !== null ? `, ${result.place} of ${result.of}` : '';
    this.#segment = {
      title: `Race: ${race.routeName} ${race.distanceM.toLocaleString('en-GB')} m${place}`,
      startSeconds,
      startDistance: this.#baseline,
      endSeconds: startSeconds + result.finishSeconds,
      endDistance: this.#baseline + race.distanceM,
    };
    return this.#segment;
  }

  get holdBoat(): boolean {
    const go = this.myGoAtMs;
    return go === null || this.serverNowMs < go || this.mine?.excluded === true || (this.mine?.outcome ?? null) !== null;
  }

  /**
   * The other crews as remote rowers for the engine, each in its drawn lane
   * relative to mine. `waterWidthM` squeezes the lanes onto a narrow river.
   */
  opponents(waterWidthM: number | null = this.waterWidthM): RemoteRower[] {
    const live = this.live;
    const race = this.race;
    // #1433 FR1 — a time trial draws no other boat on anyone's water.
    if (!live || !race || race.kind === 'trial') return [];
    // #1404 FR2 — each lane at its own offset from the course line, the same on every client.
    const lanes = race.kind === 'regatta' ? laneOffsets(Math.max(1, live.crews.length), waterWidthM) : [];
    const go = this.goAtMs;
    const serverNow = Math.max(this.serverNowMs, this.#conn?.serverNow() ?? 0);
    return live.crews
      .filter((c) => c.id !== race.you && !c.excluded && (c.outcome ?? null) === null)
      .map((c, i): RemoteRower => {
        const track = this.#tracks.get(c.id);
        // #1400 FR4 — a crew held at the start sits on the line, still.
        const crewGo = go === null ? null : go + this.#startOffsetMs(c);
        const held = crewGo === null || serverNow < crewGo;
        const speedMps = held ? 0 : (track?.speedMps ?? 0);
        const colour = this.colourOf(c.id);
        // #1409 FR3 — their own blades stay; the hull is the race colour, so the key holds.
        const ownKit = this.#kits.get(c.id);
        const kit = ownKit?.boat && colour ? { ...ownKit, boat: { ...ownKit.boat, hull: hexToSrgb01(colour) } } : ownKit;
        // #1407 FR1, FR4 — the crew's own rate and phase (carried to the listing),
        // else the rate its speed implies.
        const stroke = c.stroke ?? null;
        const strokeFields = stroke
          ? {
              strokeRate: stroke.spm,
              strokePhase: wrap01(stroke.strokePhase + (stroke.spm / 60) * Math.max(0, this.#listedServerMs - stroke.atMs) / 1000),
              driveRatio: stroke.driveRatio,
            }
          : speedMps > 0
            ? { strokeRate: cadenceForPace(500 / speedMps) }
            : {};
        return {
          playerId: c.id,
          displayName: c.name,
          routeId: race.routeId,
          distanceM: held ? 0 : Math.min(race.distanceM, track?.metres ?? c.metres),
          speedMps,
          ...strokeFields,
          ...(kit ? { appearance: kit } : {}),
          // #1407 FR6 (FR5: every boat keeps its rower, #1421).
          ...(colour ? { raceColour: colour } : {}),
          ...(c.finishSeconds !== null ? { finished: true } : {}),
          laneOffsetM: race.kind === 'regatta' && c.lane ? (lanes[c.lane - 1] ?? 0) : (i % 2 === 0 ? 1 : -1) * 4,
          tClient: track?.atMs ?? this.#now(),
          tReceived: track?.atMs ?? this.#now(),
          // #1400 FR1, FR3, FR5.
          tListed: this.#listedAtMs,
          maxExtrapolationMs: RACE_MAX_EXTRAPOLATION_MS,
          ...(c.connected === false ? { disconnected: true } : {}),
        };
      });
  }

  leave(): void {
    if (this.#linger !== null) clearTimeout(this.#linger);
    this.#linger = null;
    for (const u of this.#unsubs) u();
    this.#unsubs = [];
    this.#conn?.close();
    this.#conn = null;
    this.#baseline = null;
    this.#tracks.clear();
    this.#kits.clear();
    this.#stroke = undefined;
    this.#segment = null;
    this.live = null;
    this.notice = null;
    this.connection = null;
  }
}
