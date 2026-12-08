/**
 * Decide which roster feeds `writeRemoteFleet` this frame.
 *
 * Regression background: #1089 wired the real presence snapshot through
 * `opts.remoteRowersSource`, and `row/+page.svelte` always passes a callable
 * that returns `[]` while the WS session is null. Before the fix the engine
 * did `opts.remoteRowersSource ?? testRosterSource`, so the always-present
 * callable shadowed the Debug-panel seam even when Dan had just flipped
 * `__DEBUG_REMOTE_ROWERS_ENABLED`.
 *
 * The rule is: when the Debug panel explicitly asks for a seeded roster
 * (`__DEBUG_REMOTE_ROWERS_ENABLED === true`), that roster wins over the real
 * one — Dan wants to see the fake rowers he just seeded. Otherwise fall back
 * to the real source, then to the Playwright test seam.
 */

export type RosterFn<T> = () => readonly T[];

export interface DebugRosterFlags {
  readonly __DEBUG_REMOTE_ROWERS_ENABLED?: boolean;
}

export function pickRemoteRowersSource<T>(
  optsSource: RosterFn<T> | undefined,
  debugFlags: DebugRosterFlags | undefined,
  testRosterSource: RosterFn<T> | undefined,
): RosterFn<T> | undefined {
  if (debugFlags?.__DEBUG_REMOTE_ROWERS_ENABLED === true && testRosterSource) {
    return testRosterSource;
  }
  return optsSource ?? testRosterSource;
}
