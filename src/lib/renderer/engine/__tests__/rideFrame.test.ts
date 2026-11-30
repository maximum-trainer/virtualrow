import { describe, it, expectTypeOf } from 'vitest';

import type { RideFrame } from '../rideFrame';
import type { GhostSource } from '../../../../components/rower3d/ghost';

describe('RideFrame (#970)', () => {
  it('carries optional extraGhosts for slots 1..N', () => {
    // Type-only check: `extraGhosts` is present, optional, and a readonly
    // array of `GhostSource`s — the shape the engine reads to place extra
    // scull boats alongside the slot-0 ghost (#970).
    expectTypeOf<RideFrame['extraGhosts']>().toEqualTypeOf<readonly GhostSource[] | undefined>();
  });
});
