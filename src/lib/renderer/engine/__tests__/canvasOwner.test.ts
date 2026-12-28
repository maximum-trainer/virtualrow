import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { claimCanvas } from '../canvasOwner';

describe('canvasOwner (#1658)', () => {
  it('a claim owns its canvas until a later claim on the same canvas', () => {
    const canvas = {};
    const first = claimCanvas(canvas);
    expect(first.owns()).toBe(true);
    const second = claimCanvas(canvas);
    expect(first.owns()).toBe(false);
    expect(second.owns()).toBe(true);
  });

  it('claims on different canvases do not affect each other', () => {
    const a = claimCanvas({});
    const b = claimCanvas({});
    expect(a.owns()).toBe(true);
    expect(b.owns()).toBe(true);
  });

  it('releasing a superseded claim leaves the newer claim in place', () => {
    const canvas = {};
    const first = claimCanvas(canvas);
    const second = claimCanvas(canvas);
    first.release();
    expect(second.owns()).toBe(true);
    expect(first.owns()).toBe(false);
  });

  it('a released claim never owns again, and a released canvas can be claimed afresh', () => {
    const canvas = {};
    const first = claimCanvas(canvas);
    first.release();
    expect(first.owns()).toBe(false);
    expect(claimCanvas(canvas).owns()).toBe(true);
    expect(first.owns()).toBe(false);
  });

  it('law: after any sequence of claims and releases, at most one claim owns the canvas, and it is the newest one not released', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.constant<'claim'>('claim'), fc.nat(20)), { maxLength: 40 }), (ops) => {
        const canvas = {};
        const claims: { claim: ReturnType<typeof claimCanvas>; released: boolean }[] = [];
        for (const op of ops) {
          if (op === 'claim') claims.push({ claim: claimCanvas(canvas), released: false });
          else if (claims.length > 0) {
            const entry = claims[op % claims.length]!;
            entry.claim.release();
            entry.released = true;
          }
        }
        const owning = claims.filter((c) => c.claim.owns());
        expect(owning.length).toBeLessThanOrEqual(1);
        const newest = claims[claims.length - 1];
        // Only the newest claim can own; it does unless it was released.
        if (newest) expect(newest.claim.owns()).toBe(!newest.released);
      }),
    );
  });
});
