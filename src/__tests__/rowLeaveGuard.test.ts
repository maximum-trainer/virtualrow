/**
 * #1514 (UX-06) FR5 — leaving the row screen by any link while a row is
 * active asks "End your row?" first.
 */
import { describe, expect, it } from 'vitest';
import { END_ROW_QUESTION, shouldAskBeforeLeavingRow } from '../lib/ui/rowLeaveGuard';

describe('shouldAskBeforeLeavingRow (#1514 UX-06 FR5)', () => {
  const active = { sessionActive: true, fromPath: '/virtualrow/row', base: '/virtualrow' };

  it('asks when a link leaves /row while a row is active', () => {
    expect(shouldAskBeforeLeavingRow({ ...active, toPath: '/virtualrow/race' })).toBe(true);
    expect(shouldAskBeforeLeavingRow({ ...active, toPath: '/virtualrow/' })).toBe(true);
    expect(shouldAskBeforeLeavingRow({ ...active, toPath: '/virtualrow/profile' })).toBe(true);
  });

  it('does not ask with no row going, or when staying on /row', () => {
    expect(shouldAskBeforeLeavingRow({ ...active, sessionActive: false, toPath: '/virtualrow/' })).toBe(false);
    expect(shouldAskBeforeLeavingRow({ ...active, toPath: '/virtualrow/row' })).toBe(false);
  });

  it('does not ask when the page itself is closing (no in-app target)', () => {
    expect(shouldAskBeforeLeavingRow({ ...active, toPath: null })).toBe(false);
  });

  it('asks the question End Workout answers', () => {
    expect(END_ROW_QUESTION).toBe('End your row?');
  });
});
