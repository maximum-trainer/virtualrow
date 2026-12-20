import { describe, expect, it } from 'vitest';
import { guestStartNote, startButtonState } from '../lib/ui/startButtonState';

describe('guest start (#1574)', () => {
  it('FR5: a guest is told the row is kept only by downloading the FIT file', () => {
    expect(guestStartNote(true)).toMatch(/won't be saved.*download the fit file/i);
    expect(guestStartNote(false)).toBeNull();
  });

  it('FR2: Start needs only the rowing machine, never a login or a heart-rate strap', () => {
    for (const rowerLabel of ['PM5', 'FTMS rower']) {
      const state = startButtonState({ rowerConnected: true, hrConnected: false, rowerLabel });
      expect(state.disabled).toBe(false);
      expect(state.label).not.toMatch(/sign in|heart/i);
    }
  });
});
