// #1517 (UX-09) — the setup choices in words: the dialog's closed "Scenery
// and sound" line (FR4) and the Row screen's one-line summary (FR2).
import { describe, expect, it } from 'vitest';
import { defaultRideLoop } from '../lib/ui/rideLoop';
import {
  ghostsPhrase,
  primaryActionLabel,
  routeSetupSummary,
  sceneryAndSoundLine,
  targetPhrase,
} from '../lib/ui/routeSetupSummary';

const scenery = { conditions: 'dusk', season: 'winter', water: 'flat', sound: false } as const;

describe('routeSetupSummary (#1517 UX-09)', () => {
  it('FR4: the closed scenery line names each choice', () => {
    expect(sceneryAndSoundLine(scenery)).toBe('Dusk, winter, flat water · Sound off');
    expect(sceneryAndSoundLine({ conditions: 'golden', season: 'summer', water: 'headwind-chop', sound: true, speedMode: 'on-water' })).toBe(
      'Golden hour, summer, headwind chop · On-water speed · Sound on',
    );
    expect(sceneryAndSoundLine({ ...scenery, speedMode: 'erg' })).toBe('Dusk, winter, flat water · Erg speed · Sound off');
  });

  it('FR2: the row target in words', () => {
    expect(targetPhrase(defaultRideLoop(), false)).toBe('To the finish');
    expect(targetPhrase({ enabled: true, target: { kind: 'free' } }, false)).toBe('Free row, looping');
    expect(targetPhrase({ enabled: true, target: { kind: 'distance', value: 5000 } }, false)).toBe('5,000 m, looping');
    expect(targetPhrase({ enabled: true, target: { kind: 'time', value: 1200 } }, false)).toBe('20 min, looping');
    expect(targetPhrase({ enabled: true, target: { kind: 'route' } }, false)).toBe('To the finish, looping');
    // A challenge row ignores the loop.
    expect(targetPhrase({ enabled: true, target: { kind: 'free' } }, true)).toBe('To the finish');
  });

  it('FR2: the ghosts in words', () => {
    expect(ghostsPhrase([])).toBe('No ghosts');
    expect(ghostsPhrase([{ kind: 'none' }])).toBe('No ghosts');
    expect(ghostsPhrase([{ kind: 'pace', paceSPer500: 120 }])).toBe('1 ghost: pace boat 2:00');
    expect(ghostsPhrase([{ kind: 'best' }, { kind: 'best' }])).toBe('2 ghosts: your best');
  });

  it('FR2: one line, in the order the dialog asks', () => {
    expect(
      routeSetupSummary({
        direction: 'forward',
        loop: { enabled: true, target: { kind: 'free' } },
        loopLocked: false,
        ghosts: [{ kind: 'pace', paceSPer500: 120 }],
        ...scenery,
      }),
    ).toBe('Forward · Free row, looping · 1 ghost: pace boat 2:00 · Dusk, winter, flat water · Sound off');
    expect(routeSetupSummary({ direction: 'reverse', loop: defaultRideLoop(), loopLocked: false, ghosts: [], ...scenery })).toMatch(/^Reverse · To the finish · No ghosts · /);
  });

  it('FR1: the primary button says what it does', () => {
    expect(primaryActionLabel({ machineConnected: false, alongside: null })).toBe('Use this route');
    expect(primaryActionLabel({ machineConnected: true, alongside: null })).toBe('▶ Start row');
    expect(primaryActionLabel({ machineConnected: true, alongside: 'Sam' })).toBe('▶ Start alongside Sam');
    expect(primaryActionLabel({ machineConnected: false, alongside: 'Sam' })).toBe('Use this route alongside Sam');
  });
});
