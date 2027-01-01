import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { chaseBoatScreenBox } from '../boatScreenBox';
import { NO_INSETS } from '../../math/projectionWithInsets';

/**
 * #1751 AC3 — where the default (chase) camera puts the boat on the stage,
 * for the HUD to keep clear of. Same rig and projection as the ride scene,
 * with the boat at rest (no follow lag, no push zoom).
 */
describe('chaseBoatScreenBox (#1751 AC3)', () => {
  it('centres the boat across the stage and keeps it inside', () => {
    const box = chaseBoatScreenBox(1280, 800, NO_INSETS, false);
    expect((box.left + box.right) / 2).toBeCloseTo(640, 0);
    expect(box.left).toBeGreaterThan(0);
    expect(box.right).toBeLessThan(1280);
    expect(box.top).toBeGreaterThan(0);
    expect(box.bottom).toBeLessThan(800);
  });

  it('frames the boat at the clear rect centre without camera-framing (#937)', () => {
    const insets = { top: 100, right: 0, bottom: 200, left: 0 };
    const box = chaseBoatScreenBox(1920, 1080, insets, false);
    const clearMid = (100 + (1080 - 200)) / 2;
    expect(box.top).toBeLessThan(clearMid);
    expect(box.bottom).toBeGreaterThan(clearMid);
  });

  it('keeps the boat to about a fifth of the stage height on a landscape stage (#1186 FR3)', () => {
    const box = chaseBoatScreenBox(1920, 1080, NO_INSETS, false);
    const share = (box.bottom - box.top) / 1080;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.3);
  });

  it('puts the boat lower on the stage with camera-framing on (horizon aim)', () => {
    const plain = chaseBoatScreenBox(1920, 1080, NO_INSETS, false);
    const framed = chaseBoatScreenBox(1920, 1080, NO_INSETS, true);
    expect(framed.bottom).toBeGreaterThanOrEqual(plain.bottom);
  });

  it('moves the boat down as the top inset grows (law)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 320, max: 3840 }),
        fc.integer({ min: 320, max: 2160 }),
        fc.double({ min: 0, max: 0.3, noNaN: true }),
        fc.boolean(),
        (w, h, topShare, framing) => {
          const a = chaseBoatScreenBox(w, h, NO_INSETS, framing);
          const b = chaseBoatScreenBox(w, h, { top: topShare * h, right: 0, bottom: 0, left: 0 }, framing);
          return b.top + 1e-6 >= a.top && b.left < w / 2 && b.right > w / 2;
        },
      ),
    );
  });
});
