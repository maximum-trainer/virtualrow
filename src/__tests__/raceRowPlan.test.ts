import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { raceRowPlan, LEAVE_RACE_CONFIRM, type RaceRowInput } from '../lib/ui/raceRowPlan';

// #1513 UX-05 — what the row screen does while the rower is in a race.
const base: RaceRowInput = {
  linked: true,
  entered: true,
  myCrewDone: false,
  state: 'racing',
  phase: 'go',
  distanceM: 500,
  boatMetres: 40,
  myGoAtMs: 10_000,
  serverNowMs: 18_000,
};

describe('raceRowPlan', () => {
  it('owns the screen: workout bar and its cues off, To the line from the race, race time from Go', () => {
    expect(raceRowPlan(base)).toEqual({
      hideWorkout: true,
      hud: { toTheLineMetres: 460, raceElapsedMs: 8_000 },
      controlsLocked: true,
      endConfirm: LEAVE_RACE_CONFIRM,
    });
    expect(LEAVE_RACE_CONFIRM).toBe('Leave the race? You will be marked DNF.');
  });

  it('counts the whole distance and no time before Go', () => {
    const p = raceRowPlan({ ...base, phase: 'attention', boatMetres: 0, myGoAtMs: null });
    expect(p.hud).toEqual({ toTheLineMetres: 500, raceElapsedMs: null });
    expect(p.controlsLocked).toBe(true);
  });

  it('keeps Pause and Reset before Attention, but still asks before leaving', () => {
    const p = raceRowPlan({ ...base, state: 'open', phase: 'waiting', myGoAtMs: null, boatMetres: 0 });
    expect(p.controlsLocked).toBe(false);
    expect(p.endConfirm).toBe(LEAVE_RACE_CONFIRM);
    expect(p.hideWorkout).toBe(true);
  });

  it('hands the screen back once my crew is done (FR1, FR4)', () => {
    expect(raceRowPlan({ ...base, myCrewDone: true })).toEqual({ hideWorkout: false, hud: null, controlsLocked: false, endConfirm: null });
  });

  it.each([
    ['not linked', { linked: false }],
    ['not entered', { entered: false }],
    ['finished', { state: 'finished' as const }],
    ['abandoned', { state: 'abandoned' as const }],
  ])('does nothing when %s', (_l, over) => {
    expect(raceRowPlan({ ...base, ...over }).hud).toBeNull();
  });

  it('never counts below 0 or above the race distance', () => {
    fc.assert(
      fc.property(fc.double({ min: -100, max: 5000, noNaN: true }), (m) => {
        const left = raceRowPlan({ ...base, boatMetres: m }).hud!.toTheLineMetres;
        return left >= 0 && left <= base.distanceM;
      }),
    );
  });
});
