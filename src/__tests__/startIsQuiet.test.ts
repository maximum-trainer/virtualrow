import { describe, it, expect } from 'vitest';
import { startIsQuiet, CAPTION_QUIET_AFTER_GO_MS } from '../lib/domain/race';

// #1524 (UX-16) FR2 — no place caption during "Attention" and 10 s after "Go".
describe('startIsQuiet', () => {
  it('is quiet during Attention', () => expect(startIsQuiet('attention', 5_000, 3_000)).toBe(true));
  it('is quiet for the first 10 s after Go', () => {
    expect(startIsQuiet('go', 5_000, 5_000)).toBe(true);
    expect(startIsQuiet('go', 5_000, 5_000 + CAPTION_QUIET_AFTER_GO_MS - 1)).toBe(true);
  });
  it('speaks again from 10 s after Go', () => expect(startIsQuiet('go', 5_000, 5_000 + CAPTION_QUIET_AFTER_GO_MS)).toBe(false));
  it('is not quiet while waiting, or with no Go', () => {
    expect(startIsQuiet('waiting', 5_000, 1_000)).toBe(false);
    expect(startIsQuiet('go', null, 1_000)).toBe(false);
  });
});
