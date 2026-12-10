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

  it('carries optional PM5 stroke timings for the drive/recovery warp (#1128)', () => {
    // Type-only: `driveTimeSeconds` and `strokeRecoveryTimeSeconds` are
    // present, optional, and `number | undefined`. The engine reads them to
    // compute the frame's driveFraction and warp the stroke phase so the
    // drive is short and the recovery long.
    expectTypeOf<RideFrame['driveTimeSeconds']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<RideFrame['strokeRecoveryTimeSeconds']>().toEqualTypeOf<number | undefined>();
  });
});
