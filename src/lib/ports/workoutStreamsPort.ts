/**
 * Port for a row's stream records — samples, HR beats, splits (#1131 FR2).
 *
 * Streams are heavy (a 60-minute row is a few hundred kB) and read on demand:
 * when the summary screen opens, when a ghost is built from a past row, when
 * the athlete exports FIT. They live outside `localStorage` so a handful of
 * long rows don't exhaust the origin quota (AC1). The port carries the
 * contract; `indexedDbWorkoutStreamsStore` is the production adapter.
 *
 * Effect-based with tagged errors — the summary screen's banner (FR4) only
 * knows "the save failed", not whether IndexedDB was blocked by privacy
 * mode, transaction-aborted mid-write, or something else.
 */
import { Data, type Effect } from 'effect';
import type { WorkoutStreams } from '../types/index';

/** The IndexedDB handle is unreachable: privacy mode, open rejected, no engine. */
export class WorkoutStreamsUnavailable extends Data.TaggedError('WorkoutStreamsUnavailable')<{
  readonly message: string;
}> {}

/** A transaction failed or the browser rejected the write (quota, aborted). */
export class WorkoutStreamsWriteFailed extends Data.TaggedError('WorkoutStreamsWriteFailed')<{
  readonly message: string;
}> {}

/** A read returned something that is not a `WorkoutStreams` value. */
export class WorkoutStreamsMalformed extends Data.TaggedError('WorkoutStreamsMalformed')<{
  readonly message: string;
}> {}

export type WorkoutStreamsError =
  | WorkoutStreamsUnavailable
  | WorkoutStreamsWriteFailed
  | WorkoutStreamsMalformed;

/**
 * The method surface every adapter implements. `src/__tests__/contracts/
 * WorkoutStreamsPort.contract.ts` runs these semantics against each adapter
 * so the in-memory stub and the IndexedDB adapter can't drift apart.
 */
export interface WorkoutStreamsPort {
  put(streams: WorkoutStreams): Effect.Effect<void, WorkoutStreamsError>;
  get(id: string): Effect.Effect<WorkoutStreams | null, WorkoutStreamsError>;
  delete(id: string): Effect.Effect<void, WorkoutStreamsError>;
  deleteAll(): Effect.Effect<void, WorkoutStreamsError>;
}
