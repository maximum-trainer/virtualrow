// #1143 (RV-24) — the live race as a pure state machine, run by the
// RaceRoom Durable Object (FR5: the server is the authority). Server time
// stamps every reading; the client's own clock never decides a result.

import {
  ATTENTION_LEAD_MS,
  DNF_SILENCE_MS,
  DNS_AFTER_MS,
  FALSE_START_INITIAL,
  GO_TO_START_MS,
  checkReading,
  clampGoInterval,
  isFlyingStart,
  drawLanes,
  drawOrder,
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
  averageSplitSeconds,
  type CrewOutcome,
  type FalseStartState,
  type RaceSample,
  type Standing,
  type StartPhase,
} from './race';
import { crewAllowance, pursuitOffsetsSeconds } from './mastersHandicap';

/**
 * #1411 (RR-14) FR3 — "Go" comes this long after the host presses Start with
 * the default interval: 10 s "Go to the start", then "Attention", then "Go"
 * 2–4 s later (3 s by default).
 */
export const START_LEAD_MS = GO_TO_START_MS + ATTENTION_LEAD_MS;
/** A re-called start (false start): "Attention" again this long after the recall. */
export const RECALL_LEAD_MS = 2000;
/** #1411 FR8 — the host's socket closed this long before the start hands the race on. */
export const HOST_AWAY_MS = 30_000;
/** #1430 (RR-15a) FR2 — a scheduled race starts itself only with this many ready crews. */
export const MIN_SCHEDULED_CREWS = 2;

/** #1433 (RR-15d) — the formats: side by side, 10 s apart, or against the clock alone. */
export type SessionKind = 'regatta' | 'head' | 'trial';

/** #1433 FR3 — the fewest ready crews a start needs: one for a time trial. */
export const minStartCrews = (kind: SessionKind): number => (kind === 'trial' ? 1 : MIN_SCHEDULED_CREWS);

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
  /** #1431 (RR-15b) FR2 — a round of an event: the lane the previous round earned. */
  readonly presetLane?: number | null;
}

/** #1433 (RR-15d) FR2 — a time trial rowed one at a time: the trial closes at `closesAtMs`. */
export const isSoloTrial = (s: { readonly kind: SessionKind; readonly closesAtMs?: number | null }): boolean =>
  s.kind === 'trial' && typeof s.closesAtMs === 'number';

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
  /** #1411 FR1 — socket open, monitor connected and course loaded, as the crew reported. */
  ready: boolean;
  /** #1433 FR2 — a one-at-a-time trial: this crew's own "Go", null until it is ready. */
  ownGoAtMs?: number | null;
  /** #1525 (UX-17) FR1 — the stroke rates of the accepted readings after "Go", summed and counted. */
  rateSum: number;
  rateCount: number;
  /** #1525 FR1 — the mean of those rates at the finish (one decimal), null without one. */
  avgRate: number | null;
}

export interface RaceSession {
  readonly raceId: string;
  readonly kind: SessionKind;
  readonly distanceM: number;
  readonly handicaps: boolean;
  /** #1413 (RR-16) FR3 — a handicapped regatta started in pursuit: largest allowance first. */
  readonly pursuit: boolean;
  /** #1411 FR8 — changes hands when the host is away before the start. */
  hostId: string;
  /** Server time of "Go"; clients see it only once it has passed (#1411 FR3). */
  goAtMs: number | null;
  /** #1411 FR3 — server time "Attention" is called; null before the start. */
  attentionAtMs: number | null;
  /** #1411 FR3 — the interval from "Attention" to "Go" the room chose. */
  goIntervalMs: number;
  /** #1411 FR8 — since when the host has had no socket open, before the start. */
  hostAwaySinceMs: number | null;
  crews: CrewState[];
  finished: boolean;
  /** #1398 FR6 — the host called the race off. */
  abandoned: boolean;
  /** #1403 (RR-06) FR6 — the race "Row it again" created, announced here. */
  nextRaceId: string | null;
  /** #1430 (RR-15a) FR2 — server time the room starts the race itself; null for a host's start. */
  scheduledAtMs: number | null;
  /** #1433 FR2 — a one-at-a-time time trial takes no new start after this; null otherwise. */
  closesAtMs?: number | null;
}

export type RaceEvent =
  /** `goAtMs` is the internal "Go" for D1; the room broadcasts it as null (#1411 FR3). */
  | { kind: 'false-start'; crewId: string; count: number; excluded: boolean; goAtMs: number | null; attentionAtMs: number | null }
  | { kind: 'rejected'; crewId: string; reason: 'pace' | 'distance' | 'backwards' }
  | { kind: 'finish'; crewId: string; finishSeconds: number; adjustedSeconds: number | null }
  | { kind: 'race-finished' }
  | { kind: 'dns'; crewId: string }
  | { kind: 'dnf'; crewId: string }
  | { kind: 'race-abandoned' }
  | { kind: 'under-review'; crewId: string }
  /** #1403 FR6 — `by` created the next race with the same settings. */
  | { kind: 'next-race'; raceId: string; by: string }
  /** #1411 FR7 — the host called the crews back before "Go"; no penalty. */
  | { kind: 'recalled' }
  /** #1411 FR8 — the host was away 30 s before the start: `hostId` hosts now. */
  | { kind: 'host-changed'; hostId: string }
  /** #1430 FR2 — the scheduled time came with too few crews ready: the race stays open for the host. */
  | { kind: 'schedule-missed'; readyCrews: number };

export const newSession = (
  race: {
    raceId: string;
    kind: SessionKind;
    distanceM: number;
    handicaps: boolean;
    hostId: string;
    pursuit?: boolean;
    scheduledAtMs?: number | null;
    closesAtMs?: number | null;
  },
  entries: readonly CrewEntry[],
): RaceSession => ({
  ...race,
  pursuit: race.pursuit === true && race.handicaps && race.kind === 'regatta',
  scheduledAtMs: race.scheduledAtMs ?? null,
  closesAtMs: race.kind === 'trial' ? (race.closesAtMs ?? null) : null,
  goAtMs: null,
  attentionAtMs: null,
  goIntervalMs: ATTENTION_LEAD_MS,
  hostAwaySinceMs: null,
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
    ready: false,
    ownGoAtMs: null,
    rateSum: 0,
    rateCount: 0,
    avgRate: null,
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
  pursuit: s.pursuit ?? false,
  scheduledAtMs: s.scheduledAtMs ?? null,
  closesAtMs: s.closesAtMs ?? null,
  // #1411 — a race started before RR-14 had "Attention" 3 s before "Go".
  attentionAtMs: s.attentionAtMs ?? (s.goAtMs === null ? null : s.goAtMs - ATTENTION_LEAD_MS),
  goIntervalMs: s.goIntervalMs ?? ATTENTION_LEAD_MS,
  hostAwaySinceMs: s.hostAwaySinceMs ?? null,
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
    ready: c.ready ?? false,
    ownGoAtMs: c.ownGoAtMs ?? null,
    rateSum: c.rateSum ?? 0,
    rateCount: c.rateCount ?? 0,
    avgRate: c.avgRate ?? null,
  })),
});

/** #1413 — a crew's handicap allowance over this race (0 without handicaps or a category). */
export const crewAllowanceSeconds = (s: RaceSession, c: CrewEntry): number =>
  s.handicaps ? crewAllowance(c.scullClass, c.category, s.distanceM) : 0;

/**
 * How long after "Go" this crew's own race clock starts: head races 10 s
 * apart; #1413 FR3 — a pursuit regatta by allowance, the largest first.
 */
export const crewStartOffsetMs = (s: RaceSession, c: CrewState): number => {
  // #1433 FR2 — a one-at-a-time crew starts at its own "Go".
  if (isSoloTrial(s)) return s.goAtMs !== null && typeof c.ownGoAtMs === 'number' ? c.ownGoAtMs - s.goAtMs : 0;
  if (s.kind === 'head') return headStartOffsetSeconds(c.startOrder ?? 0) * 1000;
  if (!s.pursuit) return 0;
  const racing = s.crews.filter((x) => x.lane !== null);
  const offsets = pursuitOffsetsSeconds(racing.map((x) => crewAllowanceSeconds(s, x)));
  const i = racing.findIndex((x) => x.id === c.id);
  return i < 0 ? 0 : Math.round((offsets[i] ?? 0) * 1000);
};

/** When this crew's own race clock starts. */
export const crewStartMs = (s: RaceSession, c: CrewState): number | null => {
  if (s.goAtMs === null) return null;
  if (isSoloTrial(s)) return typeof c.ownGoAtMs === 'number' ? c.ownGoAtMs : null;
  return s.goAtMs + crewStartOffsetMs(s, c);
};

/** #1433 FR2 — a one-at-a-time crew that has not had its own start yet. */
export const awaitingOwnStart = (s: RaceSession, c: CrewState): boolean =>
  isSoloTrial(s) && typeof c.ownGoAtMs !== 'number' && !c.excluded && c.finishSeconds === null && c.outcome === null;

/** #1411 FR1, FR2 — ready as reported, with a socket open (when the room knows). */
export const isReady = (c: CrewState, connected?: ReadonlySet<string>): boolean =>
  c.ready && (connected === undefined || connected.has(c.id));

/**
 * The host starts the race: lanes are drawn (regatta) or the start order set
 * by the draw (head), "Attention" is called GO_TO_START_MS ahead on server
 * time and "Go" `intervalMs` (2–4 s, chosen by the room) after it.
 *
 * #1411 FR2 — only ready crews take part: the rest are DNS and take no lane.
 * While no crew has reported ready (a client from before RR-14) every crew
 * races, as before.
 */
export const startRace = (
  s: RaceSession,
  nowMs: number,
  intervalMs: number = ATTENTION_LEAD_MS,
  connected?: ReadonlySet<string>,
): RaceSession => {
  if (s.goAtMs !== null) return s;
  const anyReady = s.crews.some((c) => isReady(c, connected));
  const racing = (c: CrewState): boolean => !anyReady || isReady(c, connected);
  const field = s.crews.filter(racing);
  const interval = clampGoInterval(intervalMs);
  const attentionAtMs = nowMs + GO_TO_START_MS;
  const goAtMs = attentionAtMs + interval;
  if (s.kind === 'trial') {
    // #1433 FR1 — no lanes, no order: every crew rows against the clock alone.
    // FR2 — one at a time: the ready crews go now, the rest when they are ready.
    const solo = isSoloTrial(s);
    const crews = s.crews.map((c): CrewState => {
      if (racing(c)) return { ...c, lane: null, startOrder: null, ...(solo ? { ownGoAtMs: goAtMs } : {}) };
      return solo ? { ...c, lane: null, startOrder: null } : { ...c, lane: null, startOrder: null, outcome: 'dns' };
    });
    return { ...s, crews, attentionAtMs, goAtMs, goIntervalMs: interval, hostAwaySinceMs: null };
  }
  // #1431 (RR-15b) FR2 — a round of an event comes with its lanes drawn by the previous round.
  const preset = s.kind === 'regatta' && field.length > 0 && field.every((c) => typeof c.presetLane === 'number');
  const draw = preset
    ? new Map(field.map((c) => [c.id, c.presetLane ?? 0]))
    : s.kind === 'regatta'
      ? drawLanes(field.map((c) => c.id), s.raceId)
      : drawOrder(field.map((c) => c.id), s.raceId);
  // #1431 FR3 — more crews than lanes is refused, never cut short.
  if (draw === null) return s;
  const crews = s.crews.map((c): CrewState => {
    if (!racing(c)) return { ...c, lane: null, startOrder: null, outcome: 'dns' };
    const n = draw.get(c.id) ?? null;
    return s.kind === 'regatta' ? { ...c, lane: n } : { ...c, startOrder: n === null ? null : n - 1 };
  });
  return { ...s, crews, attentionAtMs, goAtMs, goIntervalMs: interval, hostAwaySinceMs: null };
};

/**
 * #1433 FR2 — crews that entered a one-at-a-time trial after its start join
 * the session, waiting for their own start; the crews already in keep
 * everything the room knows about them.
 */
export const addLateCrews = (s: RaceSession, entries: readonly CrewEntry[]): RaceSession => {
  if (!isSoloTrial(s)) return s;
  const late = entries.filter((e) => !s.crews.some((c) => c.id === e.id));
  if (late.length === 0) return s;
  return { ...s, crews: [...s.crews, ...newSession(s, late).crews] };
};

/**
 * #1433 FR2 — a crew in a one-at-a-time trial reports ready after the host's
 * start: it gets its own "Go to the start", "Attention" and "Go", unless the
 * trial has closed.
 */
export const startOwnTrial = (s: RaceSession, crewId: string, nowMs: number, intervalMs: number = ATTENTION_LEAD_MS): RaceSession => {
  if (!isSoloTrial(s) || s.goAtMs === null || s.finished || s.abandoned) return s;
  if (s.closesAtMs !== null && s.closesAtMs !== undefined && nowMs >= s.closesAtMs) return s;
  const idx = s.crews.findIndex((c) => c.id === crewId);
  const crew = s.crews[idx];
  if (!crew || !awaitingOwnStart(s, crew)) return s;
  const crews = [...s.crews];
  crews[idx] = { ...crew, ready: true, baseline: null, ownGoAtMs: nowMs + GO_TO_START_MS + clampGoInterval(intervalMs) };
  return { ...s, crews };
};

/**
 * #1411 FR7 — the host calls the crews back before "Go": the start is
 * cancelled without a penalty (a false start already counted stays), the
 * lanes and the not-ready DNS are undone, and the host may start again.
 */
export const recallStart = (s: RaceSession, nowMs: number): RaceSession => {
  if (s.goAtMs === null || nowMs >= s.goAtMs || s.finished || s.abandoned) return s;
  return {
    ...s,
    goAtMs: null,
    attentionAtMs: null,
    crews: s.crews.map((c) => ({
      ...c,
      lane: null,
      startOrder: null,
      outcome: null,
      baseline: null,
      falseStart: observeStart(c.falseStart, 'waiting', 0, true),
    })),
  };
};

/**
 * A re-called start after a false start: "Attention" again RECALL_LEAD_MS
 * from now and "Go" the room's interval after it. Every crew's race metres
 * start over from its next reading; the offender keeps its warning.
 */
const recalled = (s: RaceSession, crews: readonly CrewState[], nowMs: number): RaceSession => {
  const attentionAtMs = nowMs + RECALL_LEAD_MS;
  return {
    ...s,
    attentionAtMs,
    goAtMs: attentionAtMs + s.goIntervalMs,
    crews: crews.map((c) => ({
      ...c,
      falseStart: observeStart(c.falseStart, 'waiting', 0, true),
      baseline: null,
      last: null,
      lastAcceptedMs: null,
      recent: [],
      marks: [],
      speedMps: 0,
      sampleAtMs: null,
    })),
    finished: crews.every((c) => c.excluded),
  };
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
  const limit = last === null ? null : last + raceTimeLimitMs(s.distanceM);
  // #1433 FR2 — a one-at-a-time trial runs at least until the host's closing time.
  if (isSoloTrial(s) && s.goAtMs !== null && typeof s.closesAtMs === 'number') return Math.max(s.closesAtMs, limit ?? 0);
  return limit;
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
    // #1433 FR2 — a one-at-a-time crew that never started by the closing time is DNS.
    if (start === null && awaitingOwnStart(s, c) && typeof s.closesAtMs === 'number' && nowMs >= s.closesAtMs) {
      events.push({ kind: 'dns', crewId: c.id });
      return { ...c, outcome: 'dns' };
    }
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
export const nextDeadlineMs = (s: RaceSession, nowMs?: number): number | null => {
  if (s.finished || s.abandoned) return null;
  // #1411 FR8 — before the start, the host hand-over; #1430 FR2 — and a scheduled start.
  if (s.goAtMs === null) {
    const due = [s.hostAwaySinceMs === null ? null : s.hostAwaySinceMs + HOST_AWAY_MS, s.scheduledAtMs].filter((t): t is number => t !== null);
    return due.length === 0 ? null : Math.min(...due);
  }
  let next = raceClosesAtMs(s);
  // #1433 FR2 — the closing time judges the crews that never started.
  if (typeof s.closesAtMs === 'number' && s.crews.some((c) => awaitingOwnStart(s, c)) && (next === null || s.closesAtMs < next)) next = s.closesAtMs;
  // #1411 FR3 — wake for "Attention" and "Go", so every client hears "Go" as it is set.
  for (const t of [s.attentionAtMs, s.goAtMs, ...s.crews.map((c) => c.ownGoAtMs ?? null)]) {
    if (t !== null && nowMs !== undefined && t > nowMs && (next === null || t < next)) next = t;
  }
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

/** A false start by `crewId` (already counted in `crews`): the start is re-called for everyone. */
const falseStart = (
  s: RaceSession,
  crews: readonly CrewState[],
  crewId: string,
  count: number,
  nowMs: number,
  monitorMetres: number,
): { session: RaceSession; events: RaceEvent[] } => {
  const session = recalled(s, crews, nowMs);
  // The offender's monitor now is where its next start counts from.
  session.crews = session.crews.map((c) => (c.id === crewId ? { ...c, baseline: monitorMetres } : c));
  const offender = session.crews.find((c) => c.id === crewId);
  return {
    session,
    events: [{ kind: 'false-start', crewId, count, excluded: offender?.excluded ?? false, goAtMs: session.goAtMs, attentionAtMs: session.attentionAtMs }],
  };
};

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

  // Before this crew's "Go": watch for a false start, keep the baseline current.
  if (start === null || nowMs < start) {
    let next: CrewState = { ...crew, baseline: monitorMetres };
    if (s.kind === 'regatta' && start !== null) {
      const phase: StartPhase = startPhase(start, nowMs, start === s.goAtMs ? s.attentionAtMs : null);
      const fs = observeStart(crew.falseStart, phase, monitorMetres);
      if (fs.falseStarts > crew.falseStart.falseStarts) {
        // FR1 — the start is re-called for everyone; the offender carries a warning.
        crews[idx] = { ...next, falseStart: fs, excluded: startVerdict(fs) === 'excluded' };
        return falseStart(s, crews, crewId, fs.falseStarts, nowMs, monitorMetres);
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
  // #1411 FR5 — the first good reading after "Go" must not show more than a
  // standing start allows: a crew that went between two readings is caught.
  // (A reading no boat could row is rejected above, not called a false start.)
  if (s.kind === 'regatta' && crew.last === null && crew.baseline !== null && isFlyingStart(sample.t, sample.metres)) {
    const fs: FalseStartState = { ...crew.falseStart, falseStarts: crew.falseStart.falseStarts + 1, flagged: true };
    crews[idx] = { ...crew, falseStart: fs, excluded: startVerdict(fs) === 'excluded' };
    return falseStart(s, crews, crewId, fs.falseStarts, nowMs, monitorMetres);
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
    // #1525 (UX-17) FR1 — the rate each accepted reading reported.
    rateSum: crew.rateSum + (stroke && stroke.spm > 0 ? stroke.spm : 0),
    rateCount: crew.rateCount + (stroke && stroke.spm > 0 ? 1 : 0),
  };
  if (sample.metres >= s.distanceM) {
    const finish = interpolatedFinish(crew.last ? [crew.last, sample] : [sample], s.distanceM) ?? sample.t;
    // #1413 — with handicaps on every crew gets an adjusted time (off scratch
    // without a category), so the order never mixes adjusted and raw times.
    const adjusted = s.handicaps ? finish - crewAllowanceSeconds(s, crew) : null;
    const avgRate = next.rateCount > 0 ? Math.round((next.rateSum / next.rateCount) * 10) / 10 : null;
    next = { ...next, finishSeconds: finish, adjustedSeconds: adjusted, avgRate };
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
  /** #1411 FR1 — ready for the start (and connected). */
  ready: boolean;
  /** #1413 FR3 — this crew's own start after "Go" (head order, pursuit allowance), ms. */
  startOffsetMs: number;
  /** #1413 FR6 — the crew's handicap allowance over the race, seconds (0 without handicaps). */
  allowanceSeconds: number;
  /** #1433 FR2 — a one-at-a-time crew still to start: it starts when it reports ready. */
  awaitingStart: boolean;
  /** #1525 (UX-17) FR1 — at the finish: seconds per 500 m, and the mean stroke rate. */
  avgSplitSeconds: number | null;
  avgRate: number | null;
}

export interface RaceSnapshot {
  kind: 'state';
  serverMs: number;
  /** #1411 FR3 — "Go", only once it is set (null until then, also while "Attention" is up). */
  goAtMs: number | null;
  /** #1411 FR3 — "Attention", known from the start: "Go to the start" runs until then. */
  attentionAtMs: number | null;
  /** #1411 FR8 — who hosts now. */
  hostId: string;
  finished: boolean;
  /** #1398 FR6. */
  abandoned: boolean;
  /** #1403 FR6. */
  nextRaceId: string | null;
  /** #1430 FR2 — when the room starts the race itself, null for a host's start. */
  scheduledAtMs: number | null;
  /** #1433 FR2 — a one-at-a-time trial's closing time, null otherwise. */
  closesAtMs: number | null;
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
    ready: isReady(c, connected),
    startOffsetMs: crewStartOffsetMs(s, c),
    allowanceSeconds: crewAllowanceSeconds(s, c),
    awaitingStart: awaitingOwnStart(s, c),
    avgSplitSeconds: averageSplitSeconds(c.finishSeconds, s.distanceM),
    avgRate: c.finishSeconds !== null ? c.avgRate : null,
    ...(options.appearance && c.appearance !== undefined && c.appearance !== null ? { appearance: c.appearance } : {}),
  }));
  const elapsed = s.goAtMs !== null && nowMs > s.goAtMs ? (nowMs - s.goAtMs) / 1000 : null;
  return {
    kind: 'state',
    serverMs: nowMs,
    goAtMs: s.goAtMs !== null && nowMs >= s.goAtMs ? s.goAtMs : null,
    attentionAtMs: s.attentionAtMs,
    hostId: s.hostId,
    finished: s.finished,
    abandoned: s.abandoned,
    nextRaceId: s.nextRaceId,
    scheduledAtMs: s.goAtMs === null ? s.scheduledAtMs : null,
    closesAtMs: isSoloTrial(s) ? (s.closesAtMs ?? null) : null,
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
          creditSeconds: crewAllowanceSeconds(s, c),
        };
      }),
      elapsed,
      // #1413 FR2 — a pursuit start already gives the allowance on the water.
      { head: s.kind !== 'regatta', distanceM: s.distanceM, handicapped: s.handicaps && !s.pursuit },
    ),
  };
};

// ---------------------------------------------------------------- the room

/** #1411 FR3 — a broadcast false start never tells "Go" ahead of time. */
const hideGo = (e: RaceEvent): RaceEvent => (e.kind === 'false-start' ? { ...e, goAtMs: null } : e);

/**
 * #1411 FR8 — before the start, a host with no socket open for HOST_AWAY_MS
 * hands the race to the earliest entrant who is connected. Only the room
 * knows who is connected; without that set nothing changes.
 */
export const handOver = (
  s: RaceSession,
  nowMs: number,
  connected?: ReadonlySet<string>,
): { session: RaceSession; events: RaceEvent[] } => {
  if (connected === undefined || s.goAtMs !== null || s.finished || s.abandoned) {
    return { session: s.hostAwaySinceMs === null || connected === undefined ? s : { ...s, hostAwaySinceMs: null }, events: [] };
  }
  if (connected.has(s.hostId)) return { session: s.hostAwaySinceMs === null ? s : { ...s, hostAwaySinceMs: null }, events: [] };
  if (s.hostAwaySinceMs === null) return { session: { ...s, hostAwaySinceMs: nowMs }, events: [] };
  if (nowMs < s.hostAwaySinceMs + HOST_AWAY_MS) return { session: s, events: [] };
  const heir = s.crews.find((c) => c.id !== s.hostId && connected.has(c.id));
  if (!heir) return { session: s, events: [] };
  return { session: { ...s, hostId: heir.id, hostAwaySinceMs: null }, events: [{ kind: 'host-changed', hostId: heir.id }] };
};

/** A race id as the API mints them (a UUID): nothing else is announced. */
export const RACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A race-room message that changes the race (clock probes are answered apart). */
export type RoomInput =
  /** #1411 FR3 — the room (never the client) chooses the "Attention" to "Go" interval. */
  | { readonly kind: 'start'; readonly intervalMs?: number }
  /** #1411 FR1 — the crew's socket, monitor and course are ready (#1433: the room's interval for its own start). */
  | { readonly kind: 'ready'; readonly intervalMs?: number }
  /** #1411 FR7 — the host calls the crews back before "Go". */
  | { readonly kind: 'recall' }
  /** #1398 FR4 — the room's alarm: judge the clocks (#1430: and a scheduled start, with the room's interval). */
  | { readonly kind: 'tick'; readonly intervalMs?: number }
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

/** #1411 FR2 — the crews a start left out for not being ready are DNS. */
const newlyDns = (before: RaceSession, after: RaceSession): RaceEvent[] =>
  after.crews
    .filter((c, i) => c.outcome === 'dns' && before.crews[i]?.outcome !== 'dns')
    .map((c): RaceEvent => ({ kind: 'dns', crewId: c.id }));

/**
 * #1430 (RR-15a) FR2 — at its scheduled time the room starts the race for the
 * crews that are ready (RR-14 rules: the rest are DNS). With fewer than
 * MIN_SCHEDULED_CREWS ready the race stays open and the schedule is dropped,
 * so the host can start it by hand. Only the room knows who is connected;
 * without that set nothing happens.
 */
export const scheduledStart = (
  s: RaceSession,
  nowMs: number,
  intervalMs: number | undefined,
  connected?: ReadonlySet<string>,
): { session: RaceSession; events: RaceEvent[]; started: boolean } => {
  const due = s.scheduledAtMs !== null && nowMs >= s.scheduledAtMs && s.goAtMs === null && !s.finished && !s.abandoned;
  if (!due || connected === undefined) return { session: s, events: [], started: false };
  const readyCrews = s.crews.filter((c) => isReady(c, connected)).length;
  if (readyCrews < minStartCrews(s.kind)) {
    return { session: { ...s, scheduledAtMs: null }, events: [{ kind: 'schedule-missed', readyCrews }], started: false };
  }
  const drawn = startRace(s, nowMs, intervalMs, connected);
  if (drawn === s) return { session: { ...s, scheduledAtMs: null }, events: [{ kind: 'schedule-missed', readyCrews }], started: false };
  const started = { ...drawn, scheduledAtMs: null };
  return { session: started, events: newlyDns(s, started), started: true };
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
  // #1411 FR8 — and who hosts, before the start.
  const handed = handOver(judged.session, nowMs, connected);
  // #1430 FR2 — and a scheduled start that is due.
  const scheduled = scheduledStart(handed.session, nowMs, input.kind === 'tick' ? input.intervalMs : undefined, connected);
  const s = scheduled.session;
  const pending: RaceEvent[] = [...judged.events, ...handed.events, ...scheduled.events];
  const result = (session: RaceSession, events: readonly RaceEvent[], started = false, toSender: readonly RaceEvent[] = []): RoomStep => {
    if (session === s0) return UNCHANGED(s0);
    const all = [...pending, ...events];
    return {
      session,
      events: all,
      started: started || scheduled.started,
      toSender,
      broadcast: [...all.filter((e) => e.kind !== 'rejected').map(hideGo), snapshot(session, nowMs, connected)],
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
  if (input.kind === 'ready') {
    // #1433 FR2 — after a one-at-a-time trial's start, ready means "start me now".
    if (s.goAtMs !== null) {
      const own = startOwnTrial(s, userId, nowMs, input.intervalMs);
      return result(own, []);
    }
    const idx = s.crews.findIndex((c) => c.id === userId);
    const crew = s.crews[idx];
    if (!crew || crew.ready || s.finished || s.abandoned) return result(s, []);
    const crews = [...s.crews];
    crews[idx] = { ...crew, ready: true };
    return result({ ...s, crews }, []);
  }
  if (input.kind === 'recall') {
    if (userId !== s.hostId) return result(s, []);
    const back = recallStart(s, nowMs);
    return back === s ? result(s, []) : result(back, [{ kind: 'recalled' }]);
  }
  if (input.kind === 'start') {
    if (userId !== s.hostId || s.goAtMs !== null || s.crews.length === 0 || s.abandoned) return result(s, []);
    const drawn = startRace(s, nowMs, input.intervalMs, connected);
    // #1431 FR3 — a field the lanes cannot take is not started.
    if (drawn === s) return result(s, []);
    const started = { ...drawn, scheduledAtMs: null };
    return result(started, newlyDns(s, started), true);
  }
  const { session, events } = applyReading(s, userId, nowMs, input.metres, input.paceSPer500, input.stroke);
  return result(session, events.filter((e) => e.kind !== 'rejected'), false, events.filter((e) => e.kind === 'rejected'));
};
