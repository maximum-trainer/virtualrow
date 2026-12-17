/**
 * #1514 (UX-06) — a race row's result, kept with the finished row so the
 * session summary can open with it (FR3) and the results table can lead back
 * to it (FR4). Pure.
 */
import { formatRaceTime, ordinal, toTenths } from '../domain/race';
import { raceKindLabel, type RaceKind } from '../adapters/raceApiClient';

export interface RaceRowRecord {
  readonly raceId: string;
  readonly kind: RaceKind;
  readonly distanceM: number;
  /** Null while the room has not placed me. */
  readonly place: number | null;
  readonly of: number;
  readonly finishSeconds: number;
  readonly gapSeconds: number | null;
}

export interface RaceSummaryLines {
  readonly format: string;
  readonly distance: string;
  readonly place: string | null;
  readonly time: string;
  /** "+4.2 s" behind the winner, "Won" for the winner, null when unknown. */
  readonly gap: string | null;
}

/** The record for the row that just raced, or null before I have a result. */
export const raceRowRecord = (
  race: { readonly id: string; readonly kind: RaceKind; readonly distanceM: number } | null,
  result: { readonly place: number | null; readonly of: number; readonly finishSeconds: number; readonly gapSeconds: number | null } | null,
): RaceRowRecord | null =>
  race && result
    ? {
        raceId: race.id,
        kind: race.kind,
        distanceM: race.distanceM,
        place: result.place,
        of: result.of,
        finishSeconds: result.finishSeconds,
        gapSeconds: result.gapSeconds,
      }
    : null;

const gapLine = (r: RaceRowRecord): string | null => {
  if (r.place === 1) return 'Won';
  if (r.gapSeconds === null || r.gapSeconds <= 0) return null;
  return `+${toTenths(r.gapSeconds).toFixed(1)} s`;
};

export const raceSummaryLines = (r: RaceRowRecord): RaceSummaryLines => ({
  format: raceKindLabel(r.kind),
  distance: `${r.distanceM.toLocaleString('en-GB')} m`,
  place: r.place !== null ? `${ordinal(r.place)} of ${r.of}` : null,
  time: formatRaceTime(r.finishSeconds),
  gap: gapLine(r),
});
