import { describe, it, expect } from 'vitest';
import { startButtonState, NO_HR_NOTE } from '../lib/ui/startButtonState';

// #1627 FR2 — Start is always pressable; a missing device opens the devices
// pop-up instead of greying the button out. Heart rate stays optional (#1509).
describe('startButtonState', () => {
  it('reads "Start Workout" and never asks for a device or a heart-rate monitor', () => {
    const s = startButtonState();
    expect(s).toEqual({ label: '▶ Start Workout' });
    expect(s.label).not.toMatch(/Connect|HR Monitor/);
    expect(NO_HR_NOTE).toBe('No heart-rate monitor: this row is recorded without heart rate.');
  });

  // #1510 UX-02 FR2 — entered in a race, the button takes the rower to the start.
  it('reads "Go to the start line" in a race', () => {
    expect(startButtonState({ inRace: true }).label).toBe('▶ Go to the start line');
    expect(startButtonState({ inRace: false }).label).toBe('▶ Start Workout');
  });
});
