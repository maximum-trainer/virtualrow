import { describe, expect, it } from 'vitest';
import { placeSpan, type BridgeSpanProfile } from '../lib/scenery/bridgeSpan';
import { drawnWaterAt, landSpan, spanDeckEnds, spanLanded, type PlacedSpan } from '../lib/scenery/spanLanding';

// A plain 80 m deck with one wide opening, like the road bridge kit model.
const SPANS: Record<string, BridgeSpanProfile> = {
  deck: { axis: 'x', start: -40, length: 80, openings: [{ centre: 0, width: 37, underside: 8.5 }] },
  'r-real-bridge': { axis: 'x', start: -40, length: 80, openings: [{ centre: 0, width: 37, underside: 8.5 }] },
};

// A straight course north (−z) along x = 0, 1 km long, sampled every 10 m.
const northward: [number, number, number][] = Array.from({ length: 101 }, (_, i) => [0, 0, -i * 10]);
const everywhere = (half: number) => () => ({ left: half, right: half });

const placed = (halfWidth: number): PlacedSpan => {
  const span = placeSpan({ id: 'deck', centre: [0, -500], tangent: [0, -1], leftHalfWidth: halfWidth, rightHalfWidth: halfWidth, spans: SPANS });
  if (!span) throw new Error('no fit');
  return span;
};

describe('drawnWaterAt', () => {
  it('is water inside each side\'s edge and land past it', () => {
    const wet = drawnWaterAt(northward, (p) => ({ left: 10, right: p < 0.5 ? 10 : 30 }));
    expect(wet(-9, -200)).toBe(true);
    expect(wet(-11, -200)).toBe(false);
    expect(wet(11, -200)).toBe(false);
    expect(wet(25, -800)).toBe(true);
    expect(wet(31, -800)).toBe(false);
  });

  it('counts the water of every leg, not only the nearest', () => {
    // Out north along x = 0, back south along x = 40, 10 m of water each side.
    const outAndBack: [number, number, number][] = [
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [0, 0, -i * 100]),
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [40, 0, -1000 + i * 100]),
    ];
    const wet = drawnWaterAt(outAndBack, everywhere(10));
    expect(wet(20, -500)).toBe(false);
    expect(wet(35, -500)).toBe(true);
  });
});

describe('landSpan — every bridge has land at both ends', () => {
  it('keeps a span whose ends are already on land', () => {
    const span = placed(10);
    expect(landSpan({ span, centre: [0, -500], tangent: [0, -1], wet: drawnWaterAt(northward, everywhere(10)), spans: SPANS })).toBe(span);
  });

  it('fits a span again when the drawn water reaches past a deck end', () => {
    // Fitted to a 10 m half-width, but the scene draws 45 m on the right.
    const wet = drawnWaterAt(northward, () => ({ left: 10, right: 45 }));
    const landed = landSpan({ span: placed(10), centre: [0, -500], tangent: [0, -1], wet, spans: SPANS });
    expect(landed).not.toBeNull();
    const ends = spanDeckEnds(landed!, SPANS)!;
    for (const [x, z] of ends) expect(wet(x, z)).toBe(false);
  });

  it('looks past another leg\'s water for land', () => {
    // Out north along x = 0 with 10 m of water west and 45 m east; back south
    // along x = −50 with 10 m each side, so its water runs from −60 to −40.
    const outAndBack: [number, number, number][] = [
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [0, 0, -i * 100]),
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [-50, 0, -1000 + i * 100]),
    ];
    const wet = drawnWaterAt(outAndBack, (p) => (p < 0.5 ? { left: 10, right: 45 } : { left: 10, right: 10 }));
    // Sized for the 45 m east bank, the deck's west end lands at −47 m, in
    // the return leg's water: it has to reach past −60 m.
    const landed = landSpan({ span: placed(10), centre: [0, -500], tangent: [0, -1], wet, spans: SPANS });
    expect(landed).not.toBeNull();
    const ends = spanDeckEnds(landed!, SPANS)!;
    for (const [x, z] of ends) expect(wet(x, z)).toBe(false);
    expect(Math.min(...ends.map(([x]) => x))).toBeLessThan(-60);
  });

  it('leaves out a span that no model can carry to land', () => {
    const wet = drawnWaterAt(northward, everywhere(150));
    expect(landSpan({ span: placed(10), centre: [0, -500], tangent: [0, -1], wet, spans: SPANS })).toBeNull();
  });

  it('keeps a curated (tier-r) span it cannot land rather than lose the real bridge', () => {
    const wet = drawnWaterAt(northward, everywhere(150));
    const span = { ...placed(10), id: 'r-real-bridge' };
    expect(landSpan({ span, centre: [0, -500], tangent: [0, -1], wet, spans: SPANS })).toBe(span);
  });

  it('wants room for a ramp past each deck end, not only a dry end', () => {
    // 5 m of land past the 45 m east bank, then another leg's water from 50 m out.
    const outAndBack: [number, number, number][] = [
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [0, 0, -i * 100]),
      ...Array.from({ length: 11 }, (_, i): [number, number, number] => [60, 0, -1000 + i * 100]),
    ];
    const wet = drawnWaterAt(outAndBack, (p) => (p < 0.5 ? { left: 10, right: 45 } : { left: 10, right: 10 }));
    const landed = landSpan({ span: placed(10), centre: [0, -500], tangent: [0, -1], wet, spans: SPANS });
    expect(landed).not.toBeNull();
    expect(spanLanded(landed!, wet, SPANS)).toBe(true);
    // Its east end clears the other leg's water, past 70 m out.
    expect(Math.max(...spanDeckEnds(landed!, SPANS)!.map(([x]) => x))).toBeGreaterThan(70);
  });
});

