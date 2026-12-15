import { describe, expect, it } from 'vitest';

import { pickRemoteRowersSource, type RosterFn } from '../lib/renderer/engine/pickRemoteRowersSource';

interface Seed {
  readonly playerId: string;
}

const realEmpty: RosterFn<Seed> = () => [];
const realOne: RosterFn<Seed> = () => [{ playerId: 'real-peer' }];
const shotSeeds: RosterFn<Seed> = () => [{ playerId: 'shot:1' }, { playerId: 'shot:2' }];

describe('pickRemoteRowersSource', () => {
  it('returns undefined when nothing is wired', () => {
    expect(pickRemoteRowersSource<Seed>(undefined, undefined)).toBeUndefined();
  });

  it('returns the real source when no canned roster is set', () => {
    expect(pickRemoteRowersSource(realOne, undefined)).toBe(realOne);
  });

  it('a canned (marketing-shot) roster wins over the always-wired real source', () => {
    // The row page passes a real source that is empty until a session opens;
    // it must not shadow a roster a spec has set.
    const picked = pickRemoteRowersSource(realEmpty, shotSeeds);
    expect(picked).toBe(shotSeeds);
    expect(picked?.()).toHaveLength(2);
  });

  it('#1424 FR7: there is no Debug-panel flag on the engine seam any more', () => {
    expect(pickRemoteRowersSource.length).toBe(2);
  });
});
