/**
 * #1514 (UX-06) FR5 — the row screen asks "End your row?" before any link
 * takes the rower away from it mid-row, with Save and Discard. Pure.
 */
export const END_ROW_QUESTION = 'End your row?';

export const shouldAskBeforeLeavingRow = (input: {
  readonly sessionActive: boolean;
  readonly fromPath: string;
  /** The in-app target's path, or null when the page is closing. */
  readonly toPath: string | null;
  readonly base: string;
}): boolean => {
  if (!input.sessionActive || input.toPath === null) return false;
  const row = `${input.base}/row`;
  const onRow = (path: string): boolean => path === row || path === `${row}/`;
  return onRow(input.fromPath) && !onRow(input.toPath);
};
