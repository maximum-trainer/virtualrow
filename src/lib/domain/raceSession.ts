// #1143 (RV-24) — the live race as a pure state machine, run by the
// RaceRoom Durable Object (FR5: the server is the authority). Server time
// stamps every reading; the client's own clock never decides a result.

import {
  ATTENTION_LEAD_MS,
  FALSE_START_INITIAL,
  checkReading,
  drawLanes,
  headStartOffsetSeconds,
  interpolatedFinish,
  observeStart,
  standings,
  startPhase,
  startVerdict,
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
}

export type RaceEvent =
  | { kind: 'false-start'; crewId: string; count: number; excluded: boolean; goAtMs: number | null }
  | { kind: 'rejected'; crewId: string; reason: 'pace' | 'distance' | 'backwards' }
  | { kind: 'finish'; crewId: string; finishSeconds: number; adjustedSeconds: number | null }
  | { kind: 'race-finished' };

export const newSession = (
  race: { raceId: string; kind: 'regatta' | 'head'; distanceM: number; handicaps: boolean; hostId: string },
  entries: readonly CrewEntry[],
): RaceSession => ({
  ...race,
  goAtMs: null,
  finished: false,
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

const finishedAll = (crews: readonly CrewState[]): boolean =>
  crews.length > 0 && crews.every((c) => c.excluded || c.finishSeconds !== null);

/** Fold one monitor reading into the race at server time `nowMs`. */
export const applyReading = (
  s: RaceSession,
  crewId: string,
  nowMs: number,
  monitorMetres: number,
  paceSPer500: number | null,
): { session: RaceSession; events: RaceEvent[] } => {
  const idx = s.crews.findIndex((c) => c.id === crewId);
  const crew = s.crews[idx];
  if (!crew || crew.excluded || crew.finishSeconds !== null || s.finished || !Number.isFinite(monitorMetres)) {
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
  let next: CrewState = { ...crew, baseline, last: sample };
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
}

export interface RaceSnapshot {
  kind: 'state';
  serverMs: number;
  goAtMs: number | null;
  finished: boolean;
  crews: CrewSnapshot[];
  standings: Standing[];
}

/**
 * FR2 — the live picture for every client. With handicaps on, finished
 * crews are ordered by adjusted time (FR4).
 */
export const snapshot = (s: RaceSession, nowMs: number): RaceSnapshot => {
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
  }));
  const elapsed = s.goAtMs !== null && nowMs > s.goAtMs ? (nowMs - s.goAtMs) / 1000 : null;
  return {
    kind: 'state',
    serverMs: nowMs,
    goAtMs: s.goAtMs,
    finished: s.finished,
    crews,
    standings: standings(
      crews.map((c) => ({
        id: c.id,
        metres: Math.min(c.metres, s.distanceM),
        finishSeconds: s.handicaps && c.adjustedSeconds !== null ? c.adjustedSeconds : c.finishSeconds,
        excluded: c.excluded,
      })),
      elapsed,
    ),
  };
};

// ---------------------------------------------------------------- the room

/** A race-room message that changes the race (clock probes are answered apart). */
export type RoomInput =
  | { readonly kind: 'start' }
  | { readonly kind: 'reading'; readonly metres: number; readonly paceSPer500: number | null };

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
export const roomStep = (s: RaceSession, userId: string, input: RoomInput, nowMs: number): RoomStep => {
  if (input.kind === 'start') {
    if (userId !== s.hostId || s.goAtMs !== null || s.crews.length === 0) return UNCHANGED(s);
    const started = startRace(s, nowMs);
    return { session: started, events: [], started: true, toSender: [], broadcast: [snapshot(started, nowMs)] };
  }
  const { session, events } = applyReading(s, userId, nowMs, input.metres, input.paceSPer500);
  if (session === s) return UNCHANGED(s);
  return {
    session,
    events,
    started: false,
    toSender: events.filter((e) => e.kind === 'rejected'),
    broadcast: [...events.filter((e) => e.kind !== 'rejected'), snapshot(session, nowMs)],
  };
};
