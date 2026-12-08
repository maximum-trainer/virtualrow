import { describe, expect, it } from 'vitest';

import {
  pickRemoteRowersSource,
  type RosterFn,
} from '../lib/renderer/engine/pickRemoteRowersSource';

interface Seed {
  readonly playerId: string;
}

const realEmpty: RosterFn<Seed> = () => [];
const realOne: RosterFn<Seed> = () => [{ playerId: 'real-peer' }];
const debugSeeds: RosterFn<Seed> = () => [
  { playerId: 'debug:1' },
  { playerId: 'debug:2' },
];

describe('pickRemoteRowersSource', () => {
  it('returns undefined when nothing is wired', () => {
    expect(pickRemoteRowersSource<Seed>(undefined, undefined, undefined)).toBeUndefined();
  });

  it('returns the real source when the debug flag is absent', () => {
    expect(pickRemoteRowersSource(realOne, undefined, debugSeeds)).toBe(realOne);
    expect(pickRemoteRowersSource(realOne, {}, debugSeeds)).toBe(realOne);
    expect(
      pickRemoteRowersSource(realOne, { __DEBUG_REMOTE_ROWERS_ENABLED: false }, debugSeeds),
    ).toBe(realOne);
  });

  it('prefers the debug roster when the debug flag is true, even if the real source is present', () => {
    // Regression guard: #1089 wired a real `remoteRowersSource` that returns
    // `[]` while the WS session is null. Before the fix the real source
    // shadowed the Debug simulator — flipping the flag did nothing.
    const picked = pickRemoteRowersSource(
      realEmpty,
      { __DEBUG_REMOTE_ROWERS_ENABLED: true },
      debugSeeds,
    );
    expect(picked).toBe(debugSeeds);
    expect(picked?.()).toHaveLength(2);
  });

  it('falls back to the debug/test seam when no real source is wired', () => {
    expect(pickRemoteRowersSource(undefined, undefined, debugSeeds)).toBe(debugSeeds);
  });

  it('ignores the debug flag when no debug/test source is wired', () => {
    // The flag is for the seeded roster; without one there is nothing to
    // prefer, so the real source still wins.
    expect(
      pickRemoteRowersSource(realOne, { __DEBUG_REMOTE_ROWERS_ENABLED: true }, undefined),
    ).toBe(realOne);
  });
});
