/**
 * #1517 (UX-09) FR1 — "▶ Start row" in the route setup dialog starts the row:
 * the Routes screen asks, and the Row screen takes the ask once as it opens
 * and presses its own Start (with its own gates: map data, machine). A plain
 * one-shot flag in memory, so a reload never starts a row by itself.
 */
let pending = false;

export function requestStartOnArrival(): void {
  pending = true;
}

/** True once after a request; clears it. */
export function takeStartOnArrival(): boolean {
  const was = pending;
  pending = false;
  return was;
}
