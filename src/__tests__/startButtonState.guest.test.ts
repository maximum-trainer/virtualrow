import { describe, expect, it } from 'vitest';
import { guestStartNote, startButtonState } from '../lib/ui/startButtonState';

describe('guest start (#1574)', () => {
  it('FR5: a guest is told the row is kept only by downloading the FIT file', () => {
    expect(guestStartNote(true)).toMatch(/won't be saved.*download the fit file/i);
    expect(guestStartNote(false)).toBeNull();
  });

  it('FR2: Start never asks for a login or a heart-rate strap', () => {
    expect(startButtonState().label).not.toMatch(/sign in|heart/i);
  });
});
