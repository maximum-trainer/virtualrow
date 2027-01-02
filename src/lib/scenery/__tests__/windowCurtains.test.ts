import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CLOTHS, CLOTH_REFLECT, DRESSING_SHARES, NET_COVER, WINDOW_CURTAINS_WGSL, clothOf, dressedReflect, dressingOf, windowDressing } from '../windowCurtains';

const unit = fc.double({ min: 0, max: 0.999999, noNaN: true });

describe('windowCurtains (window-curtains)', () => {
  it('dresses about a third of panes bare and the rest in cloth, every kind present', () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 1000; i += 1) {
      const d = dressingOf((i + 0.5) / 1000);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    expect(counts.get('bare')).toBe(Math.round(DRESSING_SHARES[0] * 1000));
    for (const d of ['sides', 'nets', 'blind', 'drawn']) expect(counts.get(d) ?? 0).toBeGreaterThan(50);
  });

  it('picks every cloth', () => {
    const seen = new Set<readonly number[]>();
    for (let i = 0; i < 600; i += 1) seen.add(clothOf(i / 600));
    expect(seen.size).toBe(CLOTHS.length);
  });

  it('covers within [0, 1] and leaves bare panes uncovered', () => {
    fc.assert(
      fc.property(unit, unit, unit, unit, fc.double({ min: 0.3, max: 4, noNaN: true }), fc.double({ min: 0.3, max: 4, noNaN: true }), (u, v, h, g, W, H) => {
        const [, , , cover] = windowDressing(u * W, v * H, W, H, h, g);
        expect(cover).toBeGreaterThanOrEqual(0);
        expect(cover).toBeLessThanOrEqual(1);
        if (dressingOf(h) === 'bare') expect(cover).toBe(0);
        if (dressingOf(h) === 'drawn') expect(cover).toBe(1);
        if (dressingOf(h) === 'nets') expect(cover).toBe(NET_COVER);
      }),
    );
  });

  it('hangs side curtains at the jambs and a blind from the head down', () => {
    const sides = 0.5;
    expect(dressingOf(sides)).toBe('sides');
    expect(windowDressing(0.01, 0.5, 1, 1.5, sides, 0.3)[3]).toBe(1);
    expect(windowDressing(0.5, 0.5, 1, 1.5, sides, 0.3)[3]).toBe(0);
    const blind = 0.85;
    expect(dressingOf(blind)).toBe('blind');
    expect(windowDressing(0.5, 1.49, 1, 1.5, blind, 0.3)[3]).toBe(1);
    expect(windowDressing(0.5, 0.01, 1, 1.5, blind, 0.3)[3]).toBe(0);
  });

  it('cuts the reflection in step with the cover', () => {
    expect(dressedReflect(0)).toBe(1);
    expect(dressedReflect(1)).toBeCloseTo(CLOTH_REFLECT, 12);
    fc.assert(fc.property(unit, unit, (a, b) => (a <= b ? dressedReflect(a) >= dressedReflect(b) : true)));
  });

  it('carries the same function into the shader', () => {
    expect(WINDOW_CURTAINS_WGSL).toContain('fn windowDressing(');
    expect(WINDOW_CURTAINS_WGSL).toContain(`if (h < ${DRESSING_SHARES[0]})`);
    expect(WINDOW_CURTAINS_WGSL).toContain('const CLOTH_REFLECT: f32 = 0.3;');
  });
});
