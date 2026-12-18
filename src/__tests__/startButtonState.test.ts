import { describe, it, expect } from 'vitest';
import { startButtonState, NO_HR_NOTE } from '../lib/ui/startButtonState';

// #1509 UX-01 — heart rate is optional to start a row (Dan's D1).
describe('startButtonState', () => {
  it('is enabled with only the rowing machine connected, and notes the missing strap', () => {
    const s = startButtonState({ rowerConnected: true, hrConnected: false, rowerLabel: 'PM5' });
    expect(s).toEqual({ label: '▶ Start Workout', disabled: false, hrNote: NO_HR_NOTE });
    expect(NO_HR_NOTE).toBe('No heart-rate monitor: this row is recorded without heart rate.');
  });

  it('carries no note when a monitor is connected', () => {
    const s = startButtonState({ rowerConnected: true, hrConnected: true, rowerLabel: 'PM5' });
    expect(s).toEqual({ label: '▶ Start Workout', disabled: false, hrNote: null });
  });

  it('asks for the machine first when nothing is connected', () => {
    const s = startButtonState({ rowerConnected: false, hrConnected: false, rowerLabel: 'PM5' });
    expect(s.label).toBe('⚠ Connect PM5 First');
    expect(s.disabled).toBe(true);
    expect(s.hrNote).toBe(NO_HR_NOTE);
  });

  it('never asks for a heart-rate monitor', () => {
    for (const rowerConnected of [true, false]) {
      for (const hrConnected of [true, false]) {
        const s = startButtonState({ rowerConnected, hrConnected, rowerLabel: 'FTMS' });
        expect(s.label).not.toMatch(/HR Monitor/);
        expect(s.disabled).toBe(!rowerConnected);
      }
    }
  });

  // #1510 UX-02 FR2 — entered in a race, the button takes the rower to the start.
  it('reads "Go to the start line" in a race once the machine is connected', () => {
    const s = startButtonState({ rowerConnected: true, hrConnected: true, rowerLabel: 'PM5', inRace: true });
    expect(s.label).toBe('▶ Go to the start line');
    expect(s.disabled).toBe(false);
    const off = startButtonState({ rowerConnected: false, hrConnected: true, rowerLabel: 'PM5', inRace: true });
    expect(off.label).toBe('⚠ Connect PM5 First');
    expect(off.disabled).toBe(true);
  });
});
