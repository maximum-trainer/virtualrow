import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { REVEAL, WINDOW_REVEALS_WGSL, revealBand } from '../windowReveals';

describe('window-reveals (revealBand)', () => {
  const W = 1.2;
  const H = 1.6;
  const fp = 0.005;
  it('paints a band round the pane and nothing inside it', () => {
    expect(revealBand(0.6, 0.8, W, H, fp, 0).k).toBe(0);
    expect(revealBand(0.02, 0.8, W, H, fp, 0).k).toBeCloseTo(1, 3);
  });

  it('lights the sill, shades the head', () => {
    expect(revealBand(0.6, 0.02, W, H, fp, 0).side).toBeCloseTo(REVEAL.sill, 5);
    expect(revealBand(0.6, H - 0.02, W, H, fp, 0).side).toBeCloseTo(REVEAL.head, 5);
  });

  it('lights the jamb the sun falls on and shades the other', () => {
    // Sun from +u: it lights the jamb facing +u, the one at x = 0.
    const left = revealBand(0.02, 0.8, W, H, fp, 0.8).side;
    const right = revealBand(W - 0.02, 0.8, W, H, fp, 0.8).side;
    expect(left).toBeGreaterThan(right);
    expect(revealBand(0.02, 0.8, W, H, fp, -0.8).side).toBeCloseTo(right, 5);
  });

  it('keeps a thin band on a small pane', () => {
    expect(revealBand(0.2, 0.25, 0.4, 0.5, fp, 0).k).toBe(0);
    expect(revealBand(0.2, 0.25, 0.4, 0.5, fp, 0).r).toBeCloseTo(REVEAL.share * 0.4, 6);
    expect(REVEAL.share * 0.4).toBeLessThan(REVEAL.depthM);
  });

  it('law: coverage in [0, 1], side factors within their bounds', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: 0.001, max: 1, noNaN: true }), (u, v, lat, px) => {
        const r = revealBand(u * W, v * H, W, H, px, lat);
        expect(r.k).toBeGreaterThanOrEqual(0);
        expect(r.k).toBeLessThanOrEqual(1);
        expect(r.side).toBeGreaterThanOrEqual(REVEAL.head - 1e-9);
        expect(r.side).toBeLessThanOrEqual(Math.max(REVEAL.sill, REVEAL.jambLit) + 1e-9);
      }),
    );
  });

  it('ships the same function to the shader', () => {
    expect(WINDOW_REVEALS_WGSL).toContain('fn revealBand(');
    expect(WINDOW_REVEALS_WGSL).toContain(`const REVEAL_PANE_SIDE: f32 = ${REVEAL.paneSide.toFixed(4)};`);
  });
});
