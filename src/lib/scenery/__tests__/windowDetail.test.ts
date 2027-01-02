import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WINDOW, WINDOW_DETAIL_WGSL, roomHit, windowBarCount, windowFrame, windowStyleOf } from '../windowDetail';

// `window-detail`: the kit's windows were flat blue-grey rectangles, no
// frame, no glazing bars, nothing behind the glass. The shader now draws
// those from where in the pane a fragment is (`markWindowPanes`): a frame
// and bars in a style picked per building, and the room behind the pane by
// a ray into a box (interior mapping), so a facade has depth and variety
// without a single extra triangle.
describe('windowFrame', () => {
  const W = 1.2;
  const H = 1.6;

  it('covers the pane edge and leaves the middle of a plain pane clear', () => {
    expect(windowFrame(0.01, H / 2, W, H, 0.005, 0)).toBeCloseTo(1, 5);
    expect(windowFrame(W / 2, H - 0.01, W, H, 0.005, 0)).toBeCloseTo(1, 5);
    expect(windowFrame(W / 2, H / 2, W, H, 0.005, 0)).toBe(0);
  });

  it('draws a centre mullion in a casement (style 1) but not in a plain pane', () => {
    expect(windowFrame(W / 2, H / 3, W, H, 0.005, 1)).toBeCloseTo(1, 5);
    expect(windowFrame(W / 2, H / 3, W, H, 0.005, 0)).toBe(0);
  });

  // `sash-rails` — a plain window on an old wall is a one-over-one sash.
  it('gives a plain pane a sash\'s meeting rail at half height with `sash-rails`, not a wide one', () => {
    expect(windowFrame(W / 2, H / 2, W, H, 0.005, 0, W, H, true)).toBeCloseTo(1, 5);
    expect(windowFrame(W / 2, H * 0.3, W, H, 0.005, 0, W, H, true)).toBe(0);
    expect(windowFrame(W / 2, H / 2, W, H, 0.005, 0, W, H, false)).toBe(0);
    expect(windowFrame(0.7, H / 2, 3, H, 0.005, 0, 3, H, true)).toBe(0);
    // A low pane (under 0.9 m) stays one sheet.
    expect(windowFrame(W / 2, 0.35, W, 0.7, 0.005, 0, W, 0.7, true)).toBe(0);
  });

  it('draws a transom high in the pane (style 2)', () => {
    expect(windowFrame(W / 4, H * WINDOW.transomAt, W, H, 0.005, 2)).toBeCloseTo(1, 5);
    expect(windowFrame(W / 4, H * 0.4, W, H, 0.005, 2)).toBe(0);
  });

  it('splits a sash window into small panes (style 3)', () => {
    const [cols, rows] = windowBarCount(W, H, 3);
    expect(cols).toBeGreaterThanOrEqual(2);
    expect(rows).toBeGreaterThanOrEqual(2);
    expect(windowFrame(W / cols, H / 3 + 0.07, W, H, 0.003, 3)).toBeCloseTo(1, 5);
  });

  it('splits a long ribbon window by mullions whatever the style', () => {
    const [cols] = windowBarCount(8, 1.4, 0);
    expect(cols).toBeGreaterThanOrEqual(4);
    expect(windowFrame(8 / cols, 0.7, 8, 1.4, 0.005, 0)).toBeCloseTo(1, 5);
  });

  // Far away a bar is far below a pixel: it must fade to its share of the
  // pane, not flicker between bar and glass.
  it('tends to the bars\' average coverage once a pixel spans a whole bar pitch', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.05, max: W - 0.05, noNaN: true }), fc.double({ min: 0.05, max: H - 0.05, noNaN: true }), fc.integer({ min: 0, max: 3 }), (x, y, style) => {
        const far = windowFrame(x, y, W, H, 2.0, style);
        const far2 = windowFrame(W - x, H - y, W, H, 2.0, style);
        return far >= 0 && far <= 1 && Math.abs(far - far2) < 1e-6;
      }),
    );
  });

  it('stays in [0, 1]', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0.2, max: 20, noNaN: true }),
        fc.double({ min: 0.2, max: 5, noNaN: true }),
        fc.double({ min: 0.0005, max: 5, noNaN: true }),
        fc.integer({ min: 0, max: 3 }),
        (u, v, w, h, fp, style) => {
          const m = windowFrame(u * w, v * h, w, h, fp, style);
          return m >= 0 && m <= 1;
        },
      ),
    );
  });
});

describe('windowStyleOf', () => {
  it('spreads buildings over every style', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 400; i += 1) seen.add(windowStyleOf(-1 + i / 200));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe('roomHit', () => {
  const W = 1.2;
  const H = 1.5;

  it('sees the back wall looking straight in', () => {
    const hit = roomHit(W / 2, H / 2, [0, 0, 1], W, H, 4);
    expect(hit.face).toBe('back');
    expect(hit.z).toBeCloseTo(4, 5);
  });

  it('sees the floor looking down into the room, the ceiling looking up', () => {
    expect(roomHit(W / 2, 0.1, [0, -0.8, 0.6], W, H, 4).face).toBe('floor');
    expect(roomHit(W / 2, H - 0.1, [0, 0.8, 0.6], W, H, 4).face).toBe('ceiling');
  });

  it('sees a side wall looking in at a slant', () => {
    expect(roomHit(W - 0.1, H / 2, [0.9, 0, 0.3], W, H, 4).face).toBe('side');
  });

  it('always lands inside the room, on its boundary', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: 0.05, max: 1, noNaN: true }),
        (u, v, dx, dy, dz) => {
          const len = Math.hypot(dx, dy, dz);
          const hit = roomHit(u * W, v * H, [dx / len, dy / len, dz / len], W, H, 4);
          const eps = 1e-4;
          return (
            hit.z >= -eps &&
            hit.z <= 4 + eps &&
            hit.x >= -WINDOW.roomMarginM - eps &&
            hit.x <= W + WINDOW.roomMarginM + eps &&
            hit.y >= -WINDOW.sillM - eps &&
            hit.y <= H + WINDOW.headM + eps
          );
        },
      ),
    );
  });
});

describe('WINDOW_DETAIL_WGSL', () => {
  it('defines the functions the scenery shader calls', () => {
    expect(WINDOW_DETAIL_WGSL).toContain('fn windowFrame(');
    expect(WINDOW_DETAIL_WGSL).toContain('fn windowStyleOf(');
    expect(WINDOW_DETAIL_WGSL).toContain('fn windowRoom(');
  });
});
