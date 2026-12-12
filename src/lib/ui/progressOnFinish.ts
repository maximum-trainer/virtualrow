// #1144 FR2 / FR6 — what a just-saved row did for the rower's progression:
// the PBs it set (for the PB toast) and the Thames stages it opened (for the
// unlock toast). A browser with no PB record yet is rebuilt from the rows
// saved before this one first, so the first row after #1144 does not claim a
// PB on every piece.

import type { WorkoutSession, WorkoutSummary } from '../types';
import { loadProgress, rebuildProgress, recordCompletedRow, type RowProgress } from '../adapters/progressStore';

export interface ProgressOnFinishDeps {
  readonly loadSummaries: (userId: string) => WorkoutSummary[];
  readonly loadSamples: (sessionId: string) => Promise<WorkoutSession['samples'] | null>;
}

export async function progressForFinishedRow(
  userId: string,
  session: Pick<WorkoutSession, 'id' | 'startTime' | 'samples' | 'distance'>,
  deps: ProgressOnFinishDeps,
): Promise<RowProgress> {
  const history = deps.loadSummaries(userId);
  if (!loadProgress(userId)) {
    await rebuildProgress(
      userId,
      history.filter((s) => s.id !== session.id),
      deps.loadSamples,
    );
  }
  return recordCompletedRow(userId, session, history);
}
