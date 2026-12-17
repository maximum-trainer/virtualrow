/**
 * Decide which roster feeds `writeRemoteFleet` this frame.
 *
 * The row page always wires the real presence roster (`opts.remoteRowersSource`,
 * empty until a session opens). The test seam's canned roster
 * (`window.__TEST_REMOTE_ROWERS`, only read with test seams on) wins when a
 * spec has set one: since #1424 (RR-26) FR7 it serves the marketing shots
 * only, and the Debug panel's simulator sends bots through the real presence
 * path instead of seeding the engine.
 */

export type RosterFn<T> = () => readonly T[];

export function pickRemoteRowersSource<T>(
  optsSource: RosterFn<T> | undefined,
  testRosterSource: RosterFn<T> | undefined,
): RosterFn<T> | undefined {
  return testRosterSource ?? optsSource;
}
