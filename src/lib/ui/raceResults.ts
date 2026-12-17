/**
 * #1403 (RR-06) FR2 — the results table: place, name, lane or start order,
 * class and category, raw and adjusted time, gap to the winner and status,
 * from the race's entries (D1) and, when connected, the live room. Pure.
 */
import type { Race, RaceEntry } from '../adapters/raceApiClient';
import type { RaceCrewSnapshot, RaceRoomState } from '../adapters/raceRoomClient';
import { crewAllowance } from '../domain/mastersHandicap';
import { averageSplitSeconds } from '../domain/race';

export type ResultStatus = 'finished' | 'racing' | 'dnf' | 'dns' | 'excluded';

export interface ResultRow {
  readonly id: string;
  readonly place: number | null;
  readonly name: string;
  readonly mine: boolean;
  /** Regatta lane, or head-race start position (1-based). */
  readonly lane: number | null;
  readonly startPosition: number | null;
  readonly boat: string | null;
  readonly rawSeconds: number | null;
  readonly adjustedSeconds: number | null;
  /** #1413 (RR-16) FR6 — the crew's allowance over the race, seconds; null without handicaps. */
  readonly allowanceSeconds: number | null;
  /** Seconds behind the winner on the time the race is decided on. */
  readonly gapSeconds: number | null;
  /** Metres rowed (for crews still out). */
  readonly metres: number;
  readonly status: ResultStatus;
  readonly unverified: boolean;
  /** #1525 (UX-17) FR2 — seconds per 500 m over the race, and the mean stroke rate; null before a finish. */
  readonly avgSplitSeconds: number | null;
  readonly avgRate: number | null;
}

const STATUS_ORDER: Record<ResultStatus, number> = { finished: 0, racing: 1, dnf: 2, dns: 3, excluded: 4 };

const statusOf = (e: RaceEntry | undefined, c: RaceCrewSnapshot | undefined): ResultStatus => {
  if (c?.excluded || e?.excluded) return 'excluded';
  if ((c?.finishSeconds ?? e?.finishSeconds ?? null) !== null) return 'finished';
  const out = c?.outcome ?? (e?.status === 'dns' || e?.status === 'dnf' ? e.status : null);
  return out ?? 'racing';
};

/** The rows in result order; `live` refines the API's entries when connected. */
export const raceResultRows = (race: Race, live: RaceRoomState | null): ResultRow[] => {
  const entries = new Map(race.entries.map((e) => [e.id, e]));
  const crews = new Map((live?.crews ?? []).map((c) => [c.id, c]));
  const ids = [...new Set([...race.entries.map((e) => e.id), ...crews.keys()])];
  const rows = ids.map((id) => {
    const e = entries.get(id);
    const c = crews.get(id);
    const raw = c?.finishSeconds ?? e?.finishSeconds ?? null;
    const adjusted = c?.adjustedSeconds ?? e?.adjustedSeconds ?? null;
    const startOrder = c?.startOrder ?? e?.startOrder ?? null;
    return {
      id,
      name: c?.name ?? e?.name ?? id,
      mine: id === race.you,
      lane: race.kind === 'regatta' ? (c?.lane ?? e?.lane ?? null) : null,
      startPosition: race.kind === 'head' && startOrder !== null ? startOrder + 1 : null,
      boat: e?.scullClass ? `${e.scullClass}${e.category ? ` ${e.category}` : ''}` : null,
      rawSeconds: raw,
      adjustedSeconds: adjusted,
      allowanceSeconds: race.handicaps ? (c?.allowanceSeconds ?? crewAllowance(e?.scullClass, e?.category, race.distanceM)) : null,
      metres: raw !== null ? race.distanceM : (c?.metres ?? 0),
      status: statusOf(e, c),
      unverified: (c?.underReview ?? e?.underReview ?? false) === true,
      avgSplitSeconds: averageSplitSeconds(raw, race.distanceM),
      avgRate: raw !== null ? (c?.avgRate ?? e?.avgRate ?? null) : null,
    };
  });
  const decided = (r: (typeof rows)[number]): number | null => (race.handicaps && r.adjustedSeconds !== null ? r.adjustedSeconds : r.rawSeconds);
  rows.sort((a, b) => {
    const s = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (s !== 0) return s;
    if (a.status === 'finished') return (decided(a) ?? 0) - (decided(b) ?? 0);
    if (a.status === 'racing') return b.metres - a.metres;
    return a.name.localeCompare(b.name);
  });
  const winner = rows[0] && rows[0].status === 'finished' ? decided(rows[0]) : null;
  let place = 0;
  return rows.map((r): ResultRow => {
    const placed = r.status === 'finished' || r.status === 'racing';
    if (placed) place += 1;
    const t = decided(r);
    return {
      ...r,
      place: placed ? place : null,
      gapSeconds: r.status === 'finished' && winner !== null && t !== null ? t - winner : null,
    };
  });
};
