/**
 * #1761 — a finished row's VO2max for the summary: waits for the stored
 * profile, asks intervals.icu for the latest weight when signed in (D3), then
 * runs the pure estimate. Never rejects: no weight is just a missing input.
 */
import { Either } from 'effect';
import type { HeartRateProfile } from '../domain/heartRateZones';
import { rowVo2max, vo2maxInputs, type RowForVo2max, type RowVo2max } from '../domain/rowVo2max';
import { runEither } from '../entry/runEffect';
import { authService } from '../adapters/authService';
import { heartRateProfileStore } from '../adapters/heartRateProfileStore';
import { intervalsIcuWellnessService } from '../adapters/intervalsIcuWellnessService';
import type { ActivityUploadAuth } from '../adapters/intervalsIcuActivityService';

export interface Vo2maxLoaderDeps {
  readonly profile?: { get(): HeartRateProfile; whenLoaded?(): Promise<void> };
  /** intervals.icu's latest weight, or null (signed out, offline, none logged). */
  readonly latestWeight?: () => Promise<number | null>;
}

/** D3 — the weight intervals.icu holds, only for a signed-in rower. */
export const latestIntervalsWeight = (auth: ActivityUploadAuth = authService, nowMs = Date.now()): Promise<number | null> =>
  auth.getAccessToken() === null
    ? Promise.resolve(null)
    : runEither(intervalsIcuWellnessService.fetchLatestWeight(auth, nowMs)).then((r) => (Either.isRight(r) ? r.right : null));

export function loadRowVo2max(row: RowForVo2max, deps: Vo2maxLoaderDeps = {}): Promise<RowVo2max> {
  const profile = deps.profile ?? heartRateProfileStore;
  const latestWeight = deps.latestWeight ?? (() => latestIntervalsWeight());
  return (profile.whenLoaded?.() ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => latestWeight().catch(() => null))
    .then((weight) => rowVo2max(row, vo2maxInputs(profile.get(), weight)));
}
