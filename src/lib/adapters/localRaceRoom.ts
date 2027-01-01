/**
 * #1414 (RR-17) — a race with no server: the races API and the race room
 * run in the browser on the real `raceSession` rules (`roomStep`), so the
 * race screens and the race rendering path can be played by a developer, a
 * reviewer or CI with no Worker, D1, Durable Object or sign-in (FR1).
 *
 * Bots enter with the host and send monitor readings at 1 Hz with jitter
 * through the same `applyReading` path a real crew's readings take (FR3),
 * following a pace, a rate, a variability and an optional script (false
 * start, stop at N m, disconnect for N s, sprint finish: FR2).
 *
 * Debug only: reached from the 🐛 panel behind `DEBUG_TOOLS` (FR4).
 */
import { Effect } from 'effect';
import { MAX_HEAD_ENTRIES, MAX_LANES, goIntervalMs } from '../domain/race';
import { awaitingOwnStart, newSession, roomStep, snapshot, crewStartMs, type CrewEntry, type RaceSession, type RoomInput } from '../domain/raceSession';
import { HANDICAP_TABLE_VERSION, isMastersCategory, isScullClass } from '../domain/mastersHandicap';
import { RaceRejected, type CreateRaceInput, type JoinRaceInput, type OpenRace, type Race, type RaceApiClient, type RaceEntry, type RaceState } from './raceApiClient';
import { READING_INTERVAL_MS, type RaceRoomConnection, type RaceRoomEvent, type RaceRoomState } from './raceRoomClient';

/** A scripted bot's misbehaviour (FR2). Metres are race metres. */
export interface BotScript {
  /** Move off between "Attention" and "Go". */
  readonly falseStart?: boolean;
  /** Stop rowing here and send no more metres. */
  readonly stopAtM?: number;
  /** Go silent here for `disconnectForS` seconds. */
  readonly disconnectAtM?: number;
  readonly disconnectForS?: number;
  /** Lift the pace by SPRINT_FACTOR from here to the line. */
  readonly sprintFromM?: number;
}

export interface BotConfig {
  readonly name: string;
  /** Average boat speed, m/s. */
  readonly paceMps: number;
  /** Stroke rate, strokes a minute. */
  readonly spm: number;
  /** Stroke-to-stroke speed spread, as a fraction of the pace (0 = metronome). */
  readonly variability: number;
  readonly script?: BotScript;
}

export interface LocalRaceOptions {
  readonly bots: readonly BotConfig[];
  /** The rower at the keyboard: host of every race made here. */
  readonly youId?: string;
  readonly youName?: string;
  /** Most a bot reading is held back on its way to the room, ms. */
  readonly jitterMs?: number;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (h: ReturnType<typeof setInterval>) => void;
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
}

export interface LocalRaceWorld {
  readonly api: RaceApiClient;
  readonly connect: (raceId: string) => RaceRoomConnection | null;
  /** The live session (tests and the contract check read it). */
  session(raceId: string): RaceSession | null;
  /** The room's inbox: one message from `userId`, as a bot's or a socket's would arrive. */
  deliver(raceId: string, userId: string, input: RoomInput): void;
  /** Stop every bot and drop every listener. */
  stop(): void;
}

export const LOCAL_YOU_ID = 'local:you';
export const BOT_INTERVAL_MS = 1000;
/** A sprint finish lifts the pace by this much. */
export const SPRINT_FACTOR = 1.12;
/** #1411 FR5 — a bot picks up speed at this rate off the start (a standing start allows 4 m/s²). */
const BOT_ACCEL = 2;
/** A false-starting bot moves off at this speed between "Attention" and "Go". */
const FALSE_START_SPEED_MPS = 2;

interface LocalRace {
  readonly id: string;
  readonly routeId: string;
  readonly routeName: string;
  session: RaceSession;
  readonly handicaps: boolean;
  /** #1404 FR4 — the lanes that fit the route, null for the format's limit. */
  readonly maxCrews: number | null;
  /** #1430 FR1 — listed in the open races. */
  readonly listed: boolean;
  /** Entries before the start, in join order. */
  entries: CrewEntry[];
  readonly bots: Map<string, BotState>;
  readonly states: Set<(s: RaceRoomState) => void>;
  readonly events: Set<(e: RaceRoomEvent) => void>;
  timer: ReturnType<typeof setInterval> | null;
  /** #1400 FR5 — the rower here has the room open. */
  youOpen: boolean;
}

interface BotState {
  readonly config: BotConfig;
  monitorMetres: number;
  /** #1407 (RR-10) FR1 — where the bot is in its stroke, [0, 1). */
  strokePhase: number;
  silentUntilMs: number;
  disconnected: boolean;
}

const raceIdFor = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

const raceState = (s: RaceSession): RaceState =>
  s.abandoned ? 'abandoned' : s.finished ? 'finished' : s.goAtMs !== null ? 'racing' : 'open';

const entryFor = (s: RaceSession, e: CrewEntry): RaceEntry => {
  const c = s.crews.find((x) => x.id === e.id);
  return {
    id: e.id,
    name: e.name,
    scullClass: isScullClass(e.scullClass) ? e.scullClass : null,
    category: isMastersCategory(e.category) ? e.category : null,
    lane: c?.lane ?? null,
    startOrder: c?.startOrder ?? null,
    falseStarts: c?.falseStart.falseStarts ?? 0,
    excluded: c?.excluded ?? false,
    finishSeconds: c?.finishSeconds ?? null,
    adjustedSeconds: c?.adjustedSeconds ?? null,
    status: !c ? null : c.excluded ? 'excluded' : c.finishSeconds !== null ? 'finished' : c.outcome,
  };
};

/** The most crews a race of this kind (and lane cap) takes. */
const crewCap = (kind: RaceSession['kind'], maxCrews: number | null): number =>
  Math.min(kind === 'regatta' ? MAX_LANES : MAX_HEAD_ENTRIES, maxCrews ?? Infinity);

const raceView = (r: LocalRace, youId: string): Race => ({
  id: r.id,
  kind: r.session.kind,
  routeId: r.routeId,
  routeName: r.routeName,
  distanceM: r.session.distanceM,
  hostId: r.session.hostId,
  handicaps: r.handicaps,
  handicapVersion: r.handicaps ? HANDICAP_TABLE_VERSION : null,
  pursuit: r.session.pursuit,
  state: raceState(r.session),
  goAtMs: r.session.goAtMs,
  entries: r.entries.map((e) => entryFor(r.session, e)),
  maxCrews: r.maxCrews,
  public: r.listed,
  scheduledAtMs: r.session.goAtMs === null ? r.session.scheduledAtMs : null,
  closesAtMs: r.session.closesAtMs ?? null,
  you: youId,
});

const openRaceView = (r: LocalRace): OpenRace => ({
  id: r.id,
  kind: r.session.kind,
  routeId: r.routeId,
  routeName: r.routeName,
  distanceM: r.session.distanceM,
  handicaps: r.handicaps,
  entries: r.entries.length,
  maxCrews: crewCap(r.session.kind, r.maxCrews),
  scheduledAtMs: r.session.scheduledAtMs,
});

/** A new race hosted by you, with the bots entered and, #1411 FR1, already in the room with the course "loaded". */
const newLocalRace = (id: string, input: CreateRaceInput, bots: readonly BotConfig[], youId: string): LocalRace => {
  const entries: CrewEntry[] = bots.map((b, i) => ({ id: `bot:${i + 1}`, name: b.name, scullClass: null, category: null }));
  return {
    id,
    routeId: input.routeId,
    routeName: input.routeName,
    handicaps: input.handicaps,
    maxCrews: input.maxCrews ?? null,
    session: readyAll(
      newSession(
        { raceId: id, kind: input.kind, distanceM: input.distanceM, handicaps: input.handicaps, hostId: youId, pursuit: input.pursuit === true, scheduledAtMs: input.scheduledAtMs ?? null, closesAtMs: input.closesAtMs ?? null },
        entries,
      ),
    ),
    listed: input.public === true,
    entries,
    bots: new Map(bots.map((b, i) => [`bot:${i + 1}`, { config: b, monitorMetres: 0, strokePhase: 0, silentUntilMs: 0, disconnected: false }])),
    states: new Set(),
    events: new Set(),
    timer: null,
    youOpen: false,
  };
};

/** The session rebuilt for a changed entry list; #1411 FR1 — a join keeps the others' ready marks. */
const rebuiltSession = (r: LocalRace): RaceSession => {
  const was = r.session;
  const fresh = newSession(
    { raceId: r.id, kind: was.kind, distanceM: was.distanceM, handicaps: r.handicaps, hostId: was.hostId, pursuit: was.pursuit, scheduledAtMs: was.scheduledAtMs, closesAtMs: was.closesAtMs ?? null },
    r.entries,
  );
  return { ...fresh, crews: fresh.crews.map((c) => ({ ...c, ready: was.crews.find((o) => o.id === c.id)?.ready ?? false })) };
};

/**
 * #1411 (RR-14) FR1 — on the bench you are ready from the moment your tab
 * is in the room, so the host can start from the lobby as before; the real
 * room hears "ready" only from the row screen (course loaded, monitor on).
 */
const withYouReady = (s: RaceSession, youId: string): RaceSession => {
  const me = s.crews.find((c) => c.id === youId);
  if (!me || me.ready || s.goAtMs !== null) return s;
  return { ...s, crews: s.crews.map((c) => (c.id === youId ? { ...c, ready: true } : c)) };
};

type Crew = RaceSession['crews'][number];

/** How far the bot has rowed since its start line. */
const botRaceMetres = (bot: BotState, crew: Crew): number => (crew.baseline === null ? 0 : bot.monitorMetres - crew.baseline);

/**
 * The bot's boat speed this tick: from a standing start (#1411 FR5) at its
 * pace, spread, sprint and stop; or creeping off before "Go" when scripted
 * to false-start.
 */
const botSpeed = (bot: BotState, start: number | null, raceMetres: number, t: number, random: () => number): number => {
  const script = bot.config.script ?? {};
  if (start !== null && t >= start) {
    const stopped = script.stopAtM !== undefined && raceMetres >= script.stopAtM;
    const spread = 1 + bot.config.variability * (random() * 2 - 1);
    const sprint = script.sprintFromM !== undefined && raceMetres >= script.sprintFromM ? SPRINT_FACTOR : 1;
    const pickUp = BOT_ACCEL * ((t - start) / 1000);
    return stopped ? 0 : Math.min(pickUp, Math.max(0, bot.config.paceMps * spread * sprint));
  }
  if (start !== null && script.falseStart && t >= start - 2000) return FALSE_START_SPEED_MPS;
  return 0;
};

/** One tick of the bot's monitor: metres, stroke phase, and a scripted disconnect. */
const advanceBot = (bot: BotState, speed: number, raceMetres: number, t: number): void => {
  const script = bot.config.script ?? {};
  bot.monitorMetres += speed * (BOT_INTERVAL_MS / 1000);
  if (speed > 0) bot.strokePhase = (bot.strokePhase + (bot.config.spm / 60) * (BOT_INTERVAL_MS / 1000)) % 1;
  if (script.disconnectAtM !== undefined && !bot.disconnected && raceMetres >= script.disconnectAtM) {
    bot.disconnected = true;
    bot.silentUntilMs = t + (script.disconnectForS ?? 10) * 1000;
  }
};

/** #1407 FR1 — the reading a bot sends: a rowing bot sends its stroke like a real crew's monitor. */
const botReading = (bot: BotState, speed: number): RoomInput => {
  const rowing = speed > 0;
  return {
    kind: 'reading',
    metres: bot.monitorMetres,
    paceSPer500: rowing ? 500 / speed : null,
    ...(rowing ? { stroke: { spm: bot.config.spm, strokePhase: bot.strokePhase, driveRatio: 0.4 } } : {}),
  };
};

/** Adds a listener to this socket's set and the room's, and returns its removal. */
const subscribe = <L>(mine: Set<L>, room: Set<L>, listener: L): (() => void) => {
  mine.add(listener);
  room.add(listener);
  return () => {
    mine.delete(listener);
    room.delete(listener);
  };
};

export const createLocalRaceWorld = (options: LocalRaceOptions): LocalRaceWorld => {
  const youId = options.youId ?? LOCAL_YOU_ID;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const every = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stopEvery = options.clearInterval ?? ((h) => clearInterval(h));
  const later = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const jitterMs = Math.max(0, options.jitterMs ?? 150);
  const races = new Map<string, LocalRace>();
  let made = 0;

  const emit = (r: LocalRace, frames: readonly unknown[]): void => {
    for (const f of frames) {
      if (isSnapshot(f)) for (const l of [...r.states]) l(f);
      else if (isEvent(f)) for (const l of [...r.events]) l(f);
    }
  };

  /** #1400 FR5 — you while your socket is open, and every bot not scripted silent. */
  const connectedIn = (r: LocalRace): Set<string> => {
    const t = now();
    const ids = new Set<string>();
    if (r.youOpen) ids.add(youId);
    for (const [id, b] of r.bots) if (t >= b.silentUntilMs) ids.add(id);
    return ids;
  };

  const step = (r: LocalRace, userId: string, input: RoomInput): void => {
    const out = roomStep(r.session, userId, input, now(), connectedIn(r));
    if (out.session === r.session) return;
    r.session = out.session;
    // Events meant for the sender reach this tab only when the sender is the rower here.
    if (userId === youId) emit(r, out.toSender);
    emit(r, out.broadcast);
    if (out.started) startBots(r);
    if (r.session.finished || r.session.abandoned) stopBots(r);
  };

  /**
   * Before "Go", #1411 FR1 — a bot in the room is ready for the start (its
   * "course" is loaded). After it, #1433 (RR-15d) FR2 — a bot still to start
   * in a one-at-a-time trial asks for its own start.
   */
  const readyBots = (r: LocalRace, t: number): void => {
    const beforeGo = r.session.goAtMs === null;
    for (const [id, bot] of r.bots) {
      const crew = r.session.crews.find((c) => c.id === id);
      if (!crew || t < bot.silentUntilMs) continue;
      if (beforeGo && !crew.ready) step(r, id, { kind: 'ready' });
      else if (!beforeGo && awaitingOwnStart(r.session, crew)) step(r, id, { kind: 'ready', intervalMs: goIntervalMs(random()) });
    }
  };

  /** Each bot still racing rows a tick and, unless silent, sends its reading after a jitter. */
  const rowBots = (r: LocalRace, t: number): void => {
    for (const [id, bot] of r.bots) {
      const crew = r.session.crews.find((c) => c.id === id);
      if (!crew || crew.excluded || crew.finishSeconds !== null) continue;
      const raceMetres = botRaceMetres(bot, crew);
      const speed = botSpeed(bot, crewStartMs(r.session, crew), raceMetres, t, random);
      advanceBot(bot, speed, raceMetres, t);
      if (t < bot.silentUntilMs) continue;
      const reading = botReading(bot, speed);
      later(() => step(r, id, reading), random() * jitterMs);
    }
  };

  const botTick = (r: LocalRace): void => {
    // #1398 — the room's clocks (DNS, DNF, time limit), as the DO's alarm judges them.
    step(r, '', { kind: 'tick' });
    const t = now();
    readyBots(r, t);
    rowBots(r, t);
  };

  const startBots = (r: LocalRace): void => {
    if (r.timer !== null) return;
    r.timer = every(() => botTick(r), BOT_INTERVAL_MS);
  };
  const stopBots = (r: LocalRace): void => {
    if (r.timer === null) return;
    stopEvery(r.timer);
    r.timer = null;
  };

  const found = (raceId: string): Effect.Effect<LocalRace, RaceRejected> => {
    const r = races.get(raceId);
    return r ? Effect.succeed(r) : Effect.fail(new RaceRejected({ status: 404, code: 'unknown-race' }));
  };

  const create = (input: CreateRaceInput): LocalRace => {
    made += 1;
    const bots = options.bots.slice(0, Math.max(0, crewCap(input.kind, input.maxCrews ?? null) - 1));
    const r = newLocalRace(raceIdFor(made), input, bots, youId);
    races.set(r.id, r);
    // #1430 FR2 — the room's clock runs from now, so it can start the race itself.
    if (r.session.scheduledAtMs !== null) startBots(r);
    return r;
  };

  const join = (r: LocalRace, input: JoinRaceInput): Effect.Effect<Race, RaceRejected> => {
    if (r.session.goAtMs !== null) return Effect.fail(new RaceRejected({ status: 409, code: 'race-closed' }));
    const without = r.entries.filter((e) => e.id !== youId);
    if (without.length >= crewCap(r.session.kind, r.maxCrews)) return Effect.fail(new RaceRejected({ status: 409, code: 'race-full' }));
    r.entries = [...without, { id: youId, name: input.displayName ?? options.youName ?? 'You', scullClass: input.scullClass ?? null, category: input.category ?? null }];
    r.session = rebuiltSession(r);
    if (r.youOpen) r.session = withYouReady(r.session, youId);
    emit(r, [snapshot(r.session, now(), connectedIn(r))]);
    return Effect.succeed(raceView(r, youId));
  };

  const api: RaceApiClient = {
    create: (input) =>
      // #1410 (RR-13) FR1 — the same refusal as the Worker: no race past the route's end.
      input.routeLengthM !== undefined && input.distanceM > Math.floor(input.routeLengthM)
        ? Effect.fail(new RaceRejected({ status: 400, code: 'distance-exceeds-route' }))
        : Effect.sync(() => raceView(create(input), youId)),
    get: (raceId) => Effect.map(found(raceId), (r) => raceView(r, youId)),
    // #1430 FR1 — the open races this tab's host listed, as the Worker lists them.
    listOpen: () =>
      Effect.sync(() => [...races.values()].filter((r) => r.listed && raceState(r.session) === 'open').map(openRaceView)),
    join: (raceId, input) => Effect.flatMap(found(raceId), (r) => join(r, input)),
  };

  const connectTo = (r: LocalRace): RaceRoomConnection => {
    const mine = { states: new Set<(s: RaceRoomState) => void>(), events: new Set<(e: RaceRoomEvent) => void>() };
    let lastReadingAt = -Infinity;
    let open = true;
    r.youOpen = true;
    r.session = withYouReady(r.session, youId);
    // The room greets a new socket with a snapshot, as the Durable Object does.
    later(() => {
      if (open) for (const l of [...mine.states]) l(snapshot(r.session, now(), connectedIn(r)));
    }, 0);
    // Bots row from the moment anyone is in the room, so their baselines are set before "Go".
    if (r.session.goAtMs === null) startBots(r);
    /** A command from you, sent only while the socket is open. */
    const send = (input: () => RoomInput) => (): void => {
      if (open) step(r, youId, input());
    };
    return {
      onState: (listener) => subscribe(mine.states, r.states, listener),
      onEvent: (listener) => subscribe(mine.events, r.events, listener),
      serverNow: () => now(),
      clockErrorMs: () => 0,
      // A tab-local room never drops: open until closed.
      status: () => (open ? 'open' : 'closed'),
      onStatus: () => () => undefined,
      refusal: () => null,
      sendReading(metres, paceSPer500, stroke) {
        const t = now();
        if (!open || t - lastReadingAt < READING_INTERVAL_MS) return;
        lastReadingAt = t;
        step(r, youId, { kind: 'reading', metres, paceSPer500, ...(stroke ? { stroke } : {}) });
      },
      // #1411 FR3 — the room draws the interval to "Go", as the Durable Object does.
      start: send(() => ({ kind: 'start', intervalMs: goIntervalMs(random()) })),
      ready: send(() => ({ kind: 'ready', intervalMs: goIntervalMs(random()) })),
      recall: send(() => ({ kind: 'recall' })),
      abandon: send(() => ({ kind: 'abandon' })),
      announce: (raceId) => send(() => ({ kind: 'announce', raceId }))(),
      close() {
        open = false;
        r.youOpen = false;
        for (const l of mine.states) r.states.delete(l);
        for (const l of mine.events) r.events.delete(l);
        mine.states.clear();
        mine.events.clear();
      },
    };
  };

  return {
    api,
    connect: (raceId) => {
      const r = races.get(raceId);
      return r ? connectTo(r) : null;
    },
    session: (raceId) => races.get(raceId)?.session ?? null,
    deliver(raceId, userId, input) {
      const r = races.get(raceId);
      if (r) step(r, userId, input);
    },
    stop() {
      for (const r of races.values()) {
        stopBots(r);
        r.states.clear();
        r.events.clear();
      }
    },
  };
};

const readyAll = (s: RaceSession): RaceSession => ({ ...s, crews: s.crews.map((c) => ({ ...c, ready: true })) });

const isSnapshot = (f: unknown): f is RaceRoomState =>
  typeof f === 'object' && f !== null && 'kind' in f && f.kind === 'state';

const isEvent = (f: unknown): f is RaceRoomEvent =>
  typeof f === 'object' && f !== null && 'kind' in f && (f.kind === 'false-start' || f.kind === 'rejected' || f.kind === 'finish' || f.kind === 'race-finished' || f.kind === 'recalled' || f.kind === 'host-changed');

/** #1414 FR2 — what the 🐛 panel's "Simulate a race" asks for. */
export interface SimulatedRaceSettings {
  readonly kind: 'regatta' | 'head';
  readonly distanceM: number;
  /** Crews including you, 1 to 20 (a regatta takes six). */
  readonly crews: number;
  readonly paceMps: number;
  readonly spm: number;
  readonly variability: number;
  /** Bot 1 moves off before "Go". */
  readonly falseStart: boolean;
  /** Bot 2 stops at this many metres. */
  readonly stopAtM: number | null;
  /** Bot 3 goes silent for this long a third of the way down the course. */
  readonly disconnectForS: number | null;
  /** Every bot lifts the pace over the last 250 m (the last quarter of a short race). */
  readonly sprintFinish: boolean;
}

export const SIMULATED_CREWS_MAX = 20;

/**
 * #1414 FR2 — the bots for a simulated race: one fewer than the crews (you
 * are the last), paces spread 3 % apart around the chosen pace so the field
 * strings out, and each scripted event given to its own bot.
 */
export const simulatedBots = (s: SimulatedRaceSettings): BotConfig[] => {
  const cap = s.kind === 'regatta' ? MAX_LANES : SIMULATED_CREWS_MAX;
  const n = Math.max(0, Math.min(cap, Math.floor(s.crews)) - 1);
  const sprintFromM = s.sprintFinish ? Math.max(0, s.distanceM - Math.min(250, s.distanceM / 4)) : undefined;
  return Array.from({ length: n }, (_, i): BotConfig => {
    const paceMps = Math.max(0.5, s.paceMps * (1 + 0.03 * (i - (n - 1) / 2)));
    const script: BotScript = {
      ...(s.falseStart && i === 0 ? { falseStart: true } : {}),
      ...(s.stopAtM !== null && i === 1 ? { stopAtM: s.stopAtM } : {}),
      ...(s.disconnectForS !== null && i === 2 ? { disconnectAtM: s.distanceM / 3, disconnectForS: s.disconnectForS } : {}),
      ...(sprintFromM !== undefined ? { sprintFromM } : {}),
    };
    return { name: `Bot ${i + 1}`, paceMps, spm: s.spm, variability: Math.max(0, Math.min(0.5, s.variability)), script };
  });
};
