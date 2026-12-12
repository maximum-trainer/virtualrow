import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { stageAspectFor, waterEdgesAtBoat } from '../camera';
import { vec3 } from '../../math/vec3';
import { NO_INSETS } from '../../math/projectionWithInsets';

describe('#1186 camera stage helpers (moved out of rideScene.ts)', () => {
  it('stageAspectFor is the canvas aspect with no insets', () => {
    expect(stageAspectFor(1212, 511, NO_INSETS)).toBeCloseTo(1212 / 511, 9);
  });

  it('stageAspectFor spans the clear rect left by the HUD', () => {
    expect(stageAspectFor(1200, 600, { top: 100, bottom: 100, left: 0, right: 0 })).toBeCloseTo(1200 / 400, 4);
  });

  it('stageAspectFor falls back to 1 for an empty canvas', () => {
    expect(stageAspectFor(0, 0, NO_INSETS)).toBe(1);
  });

  it('waterEdgesAtBoat keeps the total water width and shifts it by the boat offset', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 60, noNaN: true }),
        fc.double({ min: 1, max: 60, noNaN: true }),
        fc.double({ min: -10, max: 10, noNaN: true }),
        fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
        (left, right, offset, heading) => {
          const tangent = vec3(Math.sin(heading), 0, -Math.cos(heading));
          // Lateral axis used by the camera: (-tz, 0, tx).
          const centre = vec3(5, 0, 7);
          const boat = vec3(centre[0]! - tangent[2]! * offset, 0, centre[2]! + tangent[0]! * offset);
          const out = waterEdgesAtBoat({ left, right }, boat, centre, tangent, { left: 0, right: 0 });
          expect(out.left + out.right).toBeCloseTo(left + right, 4);
          expect(out.left).toBeCloseTo(left + offset, 4);
        },
      ),
    );
  });
});
