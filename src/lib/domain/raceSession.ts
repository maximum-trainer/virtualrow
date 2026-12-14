// #1143 (RV-24) — the live race as a pure state machine, run by the
// RaceRoom Durable Object (FR5: the server is the authority). Server time
// stamps every reading; the client's own clock never decides a result.

import {
  ATTENTION_LEAD_MS,
  DNF_SILENCE_MS,
  DNS_AFTER_MS,
  FALSE_START_INITIAL,
  checkReading,
  drawLanes,
  failsSustained,
  SUSTAINED_WINDOW_S,
  headStartOffsetSeconds,
  interpolatedFinish,
  markCrossings,
  averageSpeed,
  observeStart,
  standings,
  startPhase,
  startVerdict,
  raceTimeLimitMs,
  type CrewOutcome,
  type FalseStartState,
  type RaceSample,
  type Standing,
  type StartPhase,
} from './race';
import { adjustedSeconds, isMastersCategory, isScullClass } from './mastersHandicap';

/** "Go" comes this long after the host presses Start: 2 s to settle, then the 3 s "Attention". */
export const START_LEAD_MS = ATTENTION_LEAD_MS + 2000;

export interface CrewEntry {
  readonly id: string;
  readonly name: string;
  readonly scullClass: string | null;
  readonly category: string | null;
  /**
   * #1407 (RR-10) FR2 — the rower's kit, hull and blades as they joined with
   * it (the presence wire shape, validated by the Worker); opaque here.
   */
  readonly appearance?: unknown;
}

/** #1407 FR1 — the stroke a crew last reported, at server time `atMs`. */
export interface CrewStroke {
  readonly spm: number;
  readonly strokePhase: number;
  readonly driveRatio: number;
  readonly atMs: number;
}

export interface CrewState extends CrewEntry {
  lane: number | null;
  startOrder: number | null;
  falseStart: FalseStartState;
  excluded: boolean;
  /** Monitor metres at this crew's "Go": race metres count from here. */
  baseline: number | null;
  /** The last accepted race-relative reading. */
  last: RaceSample | null;
  finishSeconds: number | null;
  adjustedSeconds: number | null;
  rejected: number;
  /** #1398 — server time of the last accepted reading after this crew's "Go". */
  lastAcceptedMs: number | null;
  /** #1398 — DNS or DNF, once judged. */
  outcome: CrewOutcome | null;
  /** #1401 (RR-04) FR2 — accepted samples of the last ~30 s, oldest first. */
  recent: RaceSample[];
  /** #1401 FR3 — faster than record pace + 5 % on average: result unverified. */
  underReview: boolean;
  /** #1405 (RR-08) FR1 — own-time seconds at each 250 m mark passed. */
  marks: number[];
  /** #1407 FR1 — the stroke of the last accepted reading. */
  stroke: CrewStroke | null;
  /** #1408 (RR-11) FR1 — average speed over the accepted samples, ~3 s. */
  speedMps: number;
  /** #1408 FR1 — server time of the last accepted sample. */
  sampleAtMs: number | null;
}

export interface RaceSession {
  readonly raceId: string;
  readonly kind: 'regatta' | 'head';
  readonly distanceM: number;
  readonly handicaps: boolean;
  readonly hostId: string;
  goAtMs: number | null;
  crews: CrewState[];
  finished: boolean;
  /** #1398 FR6 — the host called the race off. */
  abandoned: boolean;
  /** #1403 (RR-06) FR6 — the race "Row it again" created, announced here. */
  nextRaceId: string | null;
}

export type RaceEvent =
  | { kind: 'false-start'; crewId: string; count: number; excluded: boolean; goAtMs: number | null }
  | { kind: 'rejected'; crewId: string; reason: 'pace' | 'distance' | 'backwards' }
  | { kind: 'finish'; crewId: string; finishSeconds: number; adjustedSeconds: number | null }
  | { kind: 'race-finished' }
  | { kind: 'dns'; crewId: string }
  | { kind: 'dnf'; crewId: string }
  | { kind: 'race-abandoned' }
  | { kind: 'under-review'; crewId: string }
  /** #1403 FR6 — `by` created the next race with the same settings. */
  | { kind: 'next-race'; raceId: string; by: string };

export const newSession = (
  race: { raceId: string; kind: 'regatta' | 'head'; distanceM: number; handicaps: boolean; hostId: string },
  entries: readonly CrewEntry[],
): RaceSession => ({
  ...race,
  goAtMs: null,
  finished: false,
  abandoned: false,
  nextRaceId: null,
  crews: entries.map((e) => ({
    ...e,
    lane: null,
    startOrder: null,
    falseStart: FALSE_START_INITIAL,
    excluded: false,
    baseline: null,
    last: null,
    finishSeconds: null,
    adjustedSeconds: null,
    rejected: 0,
    lastAcceptedMs: null,
    outcome: null,
    recent: [],
    underReview: false,
    marks: [],
    stroke: null,
    speedMps: 0,
    sampleAtMs: null,
  })),
});

/**
 * #1398 — a session stored before RR-01 lacks the DNS/DNF and abandon
 * fields; fill them so a race in flight at deploy carries on.
 */
export const upgradeSession = (s: RaceSession): RaceSession => ({
  ...s,
  abandoned: s.abandoned ?? false,
  nextRaceId: s.nextRaceId ?? null,
  crews: s.crews.map((c) => ({
    ...c,
    lastAcceptedMs: c.lastAcceptedMs ?? null,
    outcome: c.outcome ?? null,
    recent: c.recent ?? [],
    underReview: c.underReview ?? false,
    marks: c.marks ?? [],
    stroke: c.stroke ?? null,
    speedMps: c.speedMps ?? 0,
    sampleAtMs: c.sampleAtMs ?? null,
  })),
});

/** When this crew's own race clock starts (head races start 10 s apart). */
export const crewStartMs = (s: RaceSession, c: CrewState): number | null =>
  s.goAtMs === null ? null : s.goAtMs + (s.kind === 'head' ? headStartOffsetSeconds(c.startOrder ?? 0) * 1000 : 0);

/**
 * The host starts the race: lanes are drawn (regatta) or the start order set
 * by the draw (head), and "Go" is set START_LEAD_MS ahead on server time.
 */
export const startRace = (s: RaceSession, nowMs: number): RaceSession => {
  if (s.goAtMs !== null) return s;
  const draw = drawLanes(s.crews.map((c) => c.id), s.raceId);
  const crews = s.crews.map((c) => {
    const n = draw.get(c.id) ?? null;
    return s.kind === 'regatta' ? { ...c, lane: n } : { ...c, startOrder: n === null ? null : n - 1 };
  });
  return { ...s, crews, goAtMs: nowMs + START_LEAD_MS };
};

/** #1398 FR5 — done: finished, excluded, DNS or DNF. */
const crewDone = (c: CrewState): boolean => c.excluded || c.finishSeconds !== null || c.outcome !== null;

const finishedAll = (crews: readonly CrewState[]): boolean => crews.length > 0 && crews.every(crewDone);

/** The last crew's "Go" (head races start 10 s apart), or null before the start. */
const lastStartMs = (s: RaceSession): number | null => {
  let last: number | null = null;
  for (const c of s.crews) {
    const t = crewStartMs(s, c);
    if (t !== null && (last === null || t > last)) last = t;
  }
  return last;
};

/** #1398 FR3 — when the race closes, whoever is still out. */
export const raceClosesAtMs = (s: RaceSession): number | null => {
  const last = lastStartMs(s);
  return last === null ? null : last + raceTimeLimitMs(s.distanceM);
};

/**
 * #1398 FR1–FR3, FR5 — judge the clocks at server time `nowMs`: a crew with
 * no accepted reading 30 s after its own "Go" is DNS, a started crew silent
 * for 60 s is DNF, and at the time limit every crew still out is DNF. The
 * race is finished once every crew is done.
 */
export const checkDeadlines = (s: RaceSession, nowMs: number): { session: RaceSession; events: RaceEvent[] } => {
  if (s.goAtMs === null || s.finished || s.abandoned) return { session: s, events: [] };
  const closes = raceClosesAtMs(s);
  const events: RaceEvent[] = [];
  const crews = s.crews.map((c): CrewState => {
    if (crewDone(c)) return c;
    const start = crewStartMs(s, c);
    if (start === null) return c;
    if (c.lastAcceptedMs === null && nowMs >= start + DNS_AFTER_MS) {
      events.push({ kind: 'dns', crewId: c.id });
      return { ...c, outcome: 'dns' };
    }
    const silent = c.lastAcceptedMs !== null && nowMs >= c.lastAcceptedMs + DNF_SILENCE_MS;
    if (silent || (closes !== null && nowMs >= closes && nowMs >= start)) {
      events.push({ kind: c.lastAcceptedMs === null ? 'dns' : 'dnf', crewId: c.id });
      return { ...c, outcome: c.lastAcceptedMs === null ? 'dns' : 'dnf' };
    }
    return c;
  });
  if (events.length === 0) return { session: s, events };
  const finished = finishedAll(crews);
  if (finished) events.push({ kind: 'race-finished' });
  return { session: { ...s, crews, finished }, events };
};

/**
 * #1398 FR4 — the next moment a clock runs out, for the room's alarm, or
 * null when nothing is pending.
 */
export const nextDeadlineMs = (s: RaceSession): number | null => {
  if (s.goAtMs === null || s.finished || s.abandoned) return null;
  let next = raceClosesAtMs(s);
  for (const c of s.crews) {
    if (crewDone(c)) continue;
    const start = crewStartMs(s, c);
    if (start === null) continue;
    const t = c.lastAcceptedMs === null ? start + DNS_AFTER_MS : c.lastAcceptedMs + DNF_SILENCE_MS;
    if (next === null || t < next) next = t;
  }
  return next;
};

/** #1398 FR6 — the host calls an open or running race off. */
export const abandonRace = (s: RaceSession): RaceSession => (s.finished || s.abandoned ? s : { ...s, abandoned: true });

/** Fold one monitor reading into the race at server time `nowMs`. */
export const applyReading = (
  s: RaceSession,
  crewId: string,
  nowMs: number,
  monitorMetres: number,
  paceSPer500: number | null,
  /** #1407 FR1 — the stroke the reading reported, if any. */
  stroke?: Omit<CrewStroke, 'atMs'>,
): { session: RaceSession; events: RaceEvent[] } => {
  const idx = s.crews.findIndex((c) => c.id === crewId);
  const crew = s.crews[idx];
  if (!crew || crewDone(crew) || s.finished || s.abandoned || !Number.isFinite(monitorMetres)) {
    return { session: s, events: [] };
  }
  const start = crewStartMs(s, crew);
  const events: RaceEvent[] = [];
  const crews = [...s.crews];
  let goAtMs = s.goAtMs;

  // Before this crew's "Go": watch for a false start, keep the baseline current.
  if (start === null || nowMs < start) {
    let next: CrewState = { ...crew, baseline: monitorMetres };
    if (s.kind === 'regatta' && start !== null) {
      const phase: StartPhase = startPhase(start, nowMs);
      const fs = observeStart(crew.falseStart, phase, monitorMetres);
      if (fs.falseStarts > crew.falseStart.falseStarts) {
        const excluded = startVerdict(fs) === 'excluded';
        next = { ...next, falseStart: fs, excluded };
        // FR1 — the start is re-called for everyone; the offender carries a warning.
        goAtMs = nowMs + START_LEAD_MS;
        for (let i = 0; i < crews.length; i++) {
          const c = i === idx ? next : crews[i]!;
          crews[i] = { ...c, falseStart: observeStart(c.falseStart, 'waiting', monitorMetres, true) };
        }
        events.push({ kind: 'false-start', crewId, count: fs.falseStarts, excluded, goAtMs });
        return { session: { ...s, crews, goAtMs, finished: crews.every((c) => c.excluded) }, events };
      }
      next = { ...next, falseStart: fs };
    }
    crews[idx] = next;
    return { session: { ...s, crews }, events };
  }

  const baseline = crew.baseline ?? monitorMetres;
  const sample: RaceSample = { t: (nowMs - start) / 1000, metres: monitorMetres - baseline };
  const check = checkReading(crew.last, sample, paceSPer500);
  if (!check.ok) {
    crews[idx] = { ...crew, baseline, rejected: crew.rejected + 1 };
    return { session: { ...s, crews }, events: [{ kind: 'rejected', crewId, reason: check.reason }] };
  }
  // #1398 FR2 — only a reading that moves the boat resets the DNF clock, so a
  // crew that stops rowing with its monitor still talking is DNF too.
  const moved = crew.last === null || sample.metres > crew.last.metres;
  // #1401 FR2, FR3 — the sustained check flags the crew; the reading still counts.
  const recent = [...crew.recent.filter((r) => sample.t - r.t <= SUSTAINED_WINDOW_S + 1), sample];
  const flagged = !crew.underReview && failsSustained(recent, s.distanceM);
  if (flagged) events.push({ kind: 'under-review', crewId });
  let next: CrewState = {
    ...crew,
    baseline,
    last: sample,
    lastAcceptedMs: moved ? nowMs : crew.lastAcceptedMs,
    recent,
    underReview: crew.underReview || flagged,
    // #1405 FR1 — the time at every 250 m mark this reading carried the crew past.
    marks: [...crew.marks, ...markCrossings(crew.last, sample, s.distanceM, crew.marks.length)],
    stroke: stroke ? { ...stroke, atMs: nowMs } : crew.stroke,
    speedMps: averageSpeed(crew.speedMps, crew.last, sample),
    sampleAtMs: nowMs,
  };
  if (sample.metres >= s.distanceM) {
    const finish = interpolatedFinish(crew.last ? [crew.last, sample] : [sample], s.distanceM) ?? sample.t;
    const adjusted = s.handicaps && isScullClass(crew.scullClass) && isMastersCategory(crew.category)
      ? adjustedSeconds(finish, crew.scullClass, crew.category, s.distanceM)
      : null;
    next = { ...next, finishSeconds: finish, adjustedSeconds: adjusted };
    events.push({ kind: 'finish', crewId, finishSeconds: finish, adjustedSeconds: adjusted });
  }
  crews[idx] = next;
  const finished = finishedAll(crews);
  if (finished) events.push({ kind: 'race-finished' });
  return { session: { ...s, crews, finished }, events };
};

export interface CrewSnapshot {
  id: string;
  name: string;
  lane: number | null;
  startOrder: number | null;
  metres: number;
  finishSeconds: number | null;
  adjustedSeconds: number | null;
  falseStarts: number;
  excluded: boolean;
  /** #1398 — DNS / DNF, or null. */
  outcome: CrewOutcome | null;
  /** #1400 (RR-03) FR5 — the crew has a socket open to the room. */
  connected: boolean;
  /** #1401 (RR-04) FR3 — result unverified: faster than record pace on average. */
  underReview: boolean;
  /** #1407 FR1 — the crew's last reported stroke, null before one. */
  stroke: CrewStroke | null;
  /** #1408 (RR-11) FR1 — average speed (~3 s), 0 once finished. */
  speedMps: number;
  /** #1408 FR1 — server time of the sample `metres` came from. */
  sampleAtMs: number | null;
  /** #1407 FR2 — the crew's kit; only on a snapshot that carries kits (a new socket, a new entry). */
  appearance?: unknown;
}

export interface RaceSnapshot {
  kind: 'state';
  serverMs: number;
  goAtMs: number | null;
  finished: boolean;
  /** #1398 FR6. */
  abandoned: boolean;
  /** #1403 FR6. */
  nextRaceId: string | null;
  crews: CrewSnapshot[];
  standings: Standing[];
}

/**
 * FR2 — the live picture for every client. With handicaps on, finished
 * crews are ordered by adjusted time (FR4).
 */
export const snapshot = (
  s: RaceSession,
  nowMs: number,
  connected?: ReadonlySet<string>,
  /** #1407 FR2 — carry each crew's kit (a new socket, a new entry). */
  options: { readonly appearance?: boolean } = {},
): RaceSnapshot => {
  const crews = s.crews.map((c): CrewSnapshot => ({
    id: c.id,
    name: c.name,
    lane: c.lane,
    startOrder: c.startOrder,
    metres: Math.max(0, c.last?.metres ?? 0),
    finishSeconds: c.finishSeconds,
    adjustedSeconds: c.adjustedSeconds,
    falseStarts: c.falseStart.falseStarts,
    excluded: c.excluded,
    outcome: c.outcome,
    connected: connected === undefined || connected.has(c.id),
    underReview: c.underReview,
    stroke: c.stroke,
    speedMps: c.finishSeconds !== null || c.outcome !== null ? 0 : c.speedMps,
    sampleAtMs: c.sampleAtMs,
    ...(options.appearance && c.appearance !== undefined && c.appearance !== null ? { appearance: c.appearance } : {}),
  }));
  const elapsed = s.goAtMs !== null && nowMs > s.goAtMs ? (nowMs - s.goAtMs) / 1000 : null;
  return {
    kind: 'state',
    serverMs: nowMs,
    goAtMs: s.goAtMs,
    finished: s.finished,
    abandoned: s.abandoned,
    nextRaceId: s.nextRaceId,
    crews,
    standings: standings(
      s.crews.map((c) => {
        const start = crewStartMs(s, c);
        return {
          id: c.id,
          metres: Math.max(0, c.last?.metres ?? 0),
          finishSeconds: s.handicaps && c.adjustedSeconds !== null ? c.adjustedSeconds : c.finishSeconds,
          excluded: c.excluded,
          outcome: c.outcome,
          marks: c.marks,
          elapsedSeconds: start !== null && nowMs > start ? (nowMs - start) / 1000 : null,
        };
      }),
      elapsed,
      { head: s.kind === 'head', distanceM: s.distanceM },
    ),
  };
};

// ---------------------------------------------------------------- the room

/** A race id as the API mints them (a UUID): nothing else is announced. */
export const RACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A race-room message that changes the race (clock probes are answered apart). */
export type RoomInput =
  | { readonly kind: 'start' }
  /** #1398 FR4 — the room's alarm: judge the clocks only. */
  | { readonly kind: 'tick' }
  /** #1398 FR6 — the host calls the race off. */
  | { readonly kind: 'abandon' }
  /** #1403 FR6 — a crew or the host created the next race. */
  | { readonly kind: 'announce'; readonly raceId: string }
  | {
      readonly kind: 'reading';
      readonly metres: number;
      readonly paceSPer500: number | null;
      /** #1407 FR1 — the stroke on the monitor at this reading. */
      readonly stroke?: Omit<CrewStroke, 'atMs'>;
    };

/** What the room does with one message: the new session and what it sends. */
export interface RoomStep {
  readonly session: RaceSession;
  readonly events: readonly RaceEvent[];
  /** The host's start was accepted (the room records lanes and "Go"). */
  readonly started: boolean;
  /** Frames for the sender only. */
  readonly toSender: readonly RaceEvent[];
  /** Frames for every socket in the room, in order. */
  readonly broadcast: readonly (RaceEvent | RaceSnapshot)[];
}

const UNCHANGED = (s: RaceSession): RoomStep => ({ session: s, events: [], started: false, toSender: [], broadcast: [] });

/**
 * #1414 (RR-17) FR1 — the room's rules for one message from `userId` at
 * server time `nowMs`, shared by the RaceRoom Durable Object and the
 * browser's local race simulator so both judge a race the same way. Only
 * the host may start; a rejected reading is told to its sender alone; every
 * change is followed by a fresh snapshot for everyone.
 */
export const roomStep = (
  s0: RaceSession,
  userId: string,
  input: RoomInput,
  nowMs: number,
  /** #1400 FR5 — the crews with a socket open, for the snapshot. */
  connected?: ReadonlySet<string>,
): RoomStep => {
  // #1398 — every message (and the alarm) first judges the clocks.
  const judged = checkDeadlines(s0, nowMs);
  const s = judged.session;
  const pending: RaceEvent[] = [...judged.events];
  const result = (session: RaceSession, events: readonly RaceEvent[], started = false, toSender: readonly RaceEvent[] = []): RoomStep => {
    if (session === s0) return UNCHANGED(s0);
    const all = [...pending, ...events];
    return {
      session,
      events: all,
      started,
      toSender,
      broadcast: [...all.filter((e) => e.kind !== 'rejected'), snapshot(session, nowMs, connected)],
    };
  };
  if (input.kind === 'tick') return result(s, []);
  if (input.kind === 'abandon') {
    if (userId !== s.hostId) return result(s, []);
    const off = abandonRace(s);
    return off === s ? result(s, []) : result(off, [{ kind: 'race-abandoned' }]);
  }
  if (input.kind === 'announce') {
    const member = userId === s.hostId || s.crews.some((c) => c.id === userId);
    const over = s.finished || s.abandoned;
    if (!member || !over || !RACE_ID.test(input.raceId) || input.raceId === s.raceId) return result(s, []);
    return result({ ...s, nextRaceId: input.raceId }, [{ kind: 'next-race', raceId: input.raceId, by: userId }]);
  }
  if (input.kind === 'start') {
    if (userId !== s.hostId || s.goAtMs !== null || s.crews.length === 0 || s.abandoned) return result(s, []);
    return result(startRace(s, nowMs), [], true);
  }
  const { session, events } = applyReading(s, userId, nowMs, input.metres, input.paceSPer500, input.stroke);
  return result(session, events.filter((e) => e.kind !== 'rejected'), false, events.filter((e) => e.kind === 'rejected'));
};
