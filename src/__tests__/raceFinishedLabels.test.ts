import { describe, it, expect } from 'vitest';
import { planRemoteBoatFleet, remoteLabelAlpha } from '../lib/renderer/plan/remoteBoatFleet';
import type { RemoteRower } from '../lib/adapters/presenceService';

// #1513 UX-05 FR6 — a crew over the line loses its name chip; its boat stays.
const rower = (patch: Partial<RemoteRower> = {}): RemoteRower => ({
  playerId: 'a', displayName: 'Bot 3', routeId: 'route', distanceM: 150, speedMps: 4, tClient: 0, tReceived: 0, ...patch,
});

describe('finished race crews', () => {
  it('keep their boat but draw no label', () => {
    const [done, racing] = planRemoteBoatFleet([rower({ finished: true }), rower({ playerId: 'b', distanceM: 160 })], 150, 0).slots;
    expect(done!.finished).toBe(true);
    expect(done!.alpha).toBeGreaterThan(0);
    expect(remoteLabelAlpha(done!)).toBe(0);
    expect(racing!.finished).toBeUndefined();
    expect(remoteLabelAlpha(racing!)).toBe(racing!.alpha);
  });
});
