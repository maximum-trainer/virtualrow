/**
 * #1193 RV2-17. Read the rower's recent median 500 m pace from the local
 * session store, for route time estimates. Returns null when the user is
 * a guest or has no valid finished rows.
 */

import { loadSummaries } from '../adapters/localStorageWorkoutStore';
import { medianPaceFromSummaries } from '../domain/routeTimeEstimate';

export function personalPaceSecPer500(userId: string | null | undefined): number | null {
  if (!userId) return null;
  try {
    const paces = loadSummaries(userId)
      .filter((s) => !s.isActive)
      .map((s) => s.averagePace);
    return medianPaceFromSummaries(paces);
  } catch {
    return null;
  }
}
