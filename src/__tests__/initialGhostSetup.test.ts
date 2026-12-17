// #1517 (UX-09) FR3 — the ghost line-up the setup dialog opens with.
import { describe, expect, it } from 'vitest';
import { initialGhostSetup } from '../lib/ui/ghostSlotsStore';

describe('initialGhostSetup (#1517 UX-09 FR3)', () => {
  it('first visit, nothing carried over: ghosts off, "Row alone"', () => {
    expect(initialGhostSetup(null, false)).toEqual({ count: 0, choice: { kind: 'none' } });
    expect(initialGhostSetup([], false)).toEqual({ count: 0, choice: { kind: 'none' } });
  });

  it('a route with a best and nothing carried over races that best', () => {
    expect(initialGhostSetup(null, true)).toEqual({ count: 1, choice: { kind: 'best' } });
  });

  it('carries the last line-up over', () => {
    const pace = { kind: 'pace' as const, paceSPer500: 118 };
    expect(initialGhostSetup([pace, { kind: 'best' }], false)).toEqual({ count: 2, choice: pace });
    expect(initialGhostSetup([{ kind: 'best' }], true)).toEqual({ count: 1, choice: { kind: 'best' } });
  });

  it('never carries "race my best" to a route with no best', () => {
    expect(initialGhostSetup([{ kind: 'best' }, { kind: 'best' }], false)).toEqual({ count: 0, choice: { kind: 'none' } });
  });

  it('a carried "Row alone" stays off', () => {
    expect(initialGhostSetup([{ kind: 'none' }], true)).toEqual({ count: 1, choice: { kind: 'best' } });
    expect(initialGhostSetup([{ kind: 'none' }], false)).toEqual({ count: 0, choice: { kind: 'none' } });
  });
});
