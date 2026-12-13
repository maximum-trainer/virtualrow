import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  planBridgeRamps,
  rampGradientFor,
  resolveDeckHeights,
  rampFootprint,
  RAMP_GRADIENT,
  type RampWorld,
  type RampSpan,
} from '../bridgeRamps';
import type { BridgeSpanProfile } from '../bridgeSpan';

/** A straight river along world Z, racing line at x = 0, banks at ±halfWidth. */
const river = (halfWidth = 20, relief = 0, water?: (x: number, z: number) => boolean): RampWorld => ({
  nearest: () => ({ cx: 0, cz: 0, tx: 0, tz: -1, leftHalfWidth: halfWidth, rightHalfWidth: halfWidth, relief }),
  onWater: water ?? ((x) => Math.abs(x) < halfWidth),
});

/** A 60 m deck, long in X, deck 9 m up at both ends. */
const profile = (deck: readonly number[] | null = [9, 9]): BridgeSpanProfile => ({
  axis: 'x',
  start: -30,
  length: 60,
  openings: [{ centre: 0, width: 30, underside: 7 }],
  ...(deck ? { deck } : {}),
});

const span = (over: Partial<RampSpan> = {}): RampSpan => ({
  id: 'test-bridge',
  position: [0, 0, 0],
  rotationY: 0,
  scale: 1,
  ...over,
});

const spans = (deck: readonly number[] = [9, 9]) => ({ 'test-bridge': profile(deck) });

/** Height of a sheared deck piece's running surface at its two ends. */
const deckEnds = (p: { position: readonly number[]; scaleX: number; shear: number }) => {
  const half = (10 * p.scaleX) / 2;
  return [p.position[1]! - p.shear * half, p.position[1]! + p.shear * half] as const;
};

describe('#1323 resolveDeckHeights', () => {
  it('uses the measured heights when both are sensible', () => {
    expect(resolveDeckHeights(profile([9, 9]))).toEqual([9, 9]);
  });

  it('meets a movable or odd span at its lower sensible end', () => {
    expect(resolveDeckHeights(profile([7.3, -1.8]))).toEqual([7.3, 7.3]);
    expect(resolveDeckHeights(profile([7, 12]))).toEqual([7, 7]);
  });

  it('falls back to the lowest opening underside plus a deck when nothing was measured', () => {
    expect(resolveDeckHeights(profile(null))).toEqual([8, 8]);
    expect(resolveDeckHeights(profile([-0.8, -0.8]))).toEqual([8, 8]);
  });
});

describe('#1323 rampGradientFor', () => {
  it('holds road, rail and foot to their design gradients', () => {
    expect(rampGradientFor('road')).toBe(0.06);
    expect(rampGradientFor('rail')).toBe(0.025);
    expect(rampGradientFor('foot')).toBeCloseTo(1 / 12, 6);
    expect(RAMP_GRADIENT.road).toBe(0.06);
  });
});

describe('#1323 planBridgeRamps — a road bridge has ramps on both banks', () => {
  const plans = planBridgeRamps([span({ carriage: 'road' })], river(), spans());

  it('plans one ramp per bank', () => {
    expect(plans.map((p) => p.side).sort()).toEqual(['left', 'right']);
  });

  it('meets the deck with no gap and comes down to the ground', () => {
    for (const plan of plans) {
      const slope = plan.pieces.find((p) => p.role === 'deck-slope')!;
      const [top, foot] = deckEnds(slope);
      expect(Math.abs(top - 9)).toBeLessThan(0.05);
      expect(Math.abs(foot - plan.footHeight)).toBeLessThan(0.05);
      expect(Math.abs(plan.footHeight - 0)).toBeLessThan(0.1);
    }
  });

  it('runs at the 6% road gradient: a 9 m deck needs 150 m', () => {
    for (const plan of plans) {
      expect(plan.gradient).toBeCloseTo(0.06, 3);
      expect(plan.length).toBeGreaterThanOrEqual(149);
      expect(plan.length).toBeLessThanOrEqual(151);
      expect(plan.steepened).toBe(false);
    }
  });

  it('runs away from the water, outward along the deck', () => {
    const right = plans.find((p) => p.side === 'right')!;
    const left = plans.find((p) => p.side === 'left')!;
    // Heading -Z, right is +X.
    expect(right.footprint.cx).toBeGreaterThan(30);
    expect(left.footprint.cx).toBeLessThan(-30);
  });

  it('builds an abutment, a deck over it, the slope, an embankment and a flat run on', () => {
    for (const plan of plans) {
      const roles = plan.pieces.map((p) => p.role).sort();
      expect(roles).toEqual(['abutment', 'deck-flat', 'deck-run-on', 'deck-slope', 'embankment']);
      for (const piece of plan.pieces) {
        if (piece.role.startsWith('deck')) expect(piece.id).toBe('c20-ramp-road');
      }
    }
  });

  it('stands the embankment and abutment on the ground, never below it', () => {
    for (const plan of plans) {
      for (const piece of plan.pieces.filter((p) => p.role === 'embankment' || p.role === 'abutment')) {
        const bottom = piece.position[1] - 6 * piece.scaleY;
        expect(bottom).toBeGreaterThanOrEqual(-0.01);
        expect(bottom).toBeLessThan(0.1);
      }
    }
  });
});

describe('#1323 planBridgeRamps — real-world data', () => {
  it('follows the mapped approach bearing', () => {
    const [plan] = planBridgeRamps(
      [span({ approaches: [{ side: 'right', kind: 'embankment', turnDegrees: 30, lengthMetres: 400 }] })],
      river(),
      spans(),
    ).filter((p) => p.side === 'right');
    // Turned 30° toward the route's forward direction (-Z).
    const angle = Math.atan2(-plan!.footprint.uz, plan!.footprint.ux);
    expect((angle * 180) / Math.PI).toBeCloseTo(30, 0);
  });

  it('caps the turn so a ramp never doubles back along the bank', () => {
    const [plan] = planBridgeRamps(
      [span({ approaches: [{ side: 'right', kind: 'embankment', turnDegrees: 80, lengthMetres: 400 }] })],
      river(),
      spans(),
    ).filter((p) => p.side === 'right');
    expect(Math.abs(plan!.turnDegrees)).toBeLessThanOrEqual(35);
  });

  it('steepens and flags a ramp whose mapped approach is too short', () => {
    const [plan] = planBridgeRamps(
      [span({ approaches: [{ side: 'right', kind: 'embankment', turnDegrees: 0, lengthMetres: 60 }] })],
      river(),
      spans(),
    ).filter((p) => p.side === 'right');
    expect(plan!.length).toBeLessThanOrEqual(60);
    expect(plan!.gradient).toBeGreaterThan(0.06);
    expect(plan!.steepened).toBe(true);
    expect(Math.abs(plan!.footHeight)).toBeLessThan(0.1);
  });

  it('lays a footbridge approach as steps when OSM maps steps', () => {
    const [plan] = planBridgeRamps(
      [span({ carriage: 'foot', approaches: [{ side: 'left', kind: 'steps', turnDegrees: 0, lengthMetres: 20 }] })],
      river(),
      spans([6, 6]),
    ).filter((p) => p.side === 'left');
    expect(plan!.kind).toBe('steps');
    const steps = plan!.pieces.find((p) => p.role === 'steps')!;
    expect(steps.id).toBe('c23-ramp-steps');
    // A 6 m rise at the authored 1:2 pitch.
    expect(steps.scaleY).toBeCloseTo(1, 2);
    expect(steps.position[1] - 6 * steps.scaleY).toBeCloseTo(0, 1);
  });

  it('carries an elevated approach on piers instead of earth', () => {
    const [plan] = planBridgeRamps(
      [span({ approaches: [{ side: 'left', kind: 'viaduct', turnDegrees: 0, lengthMetres: 400 }] })],
      river(),
      spans(),
    ).filter((p) => p.side === 'left');
    expect(plan!.kind).toBe('viaduct');
    expect(plan!.pieces.some((p) => p.role === 'embankment')).toBe(false);
    expect(plan!.pieces.filter((p) => p.role === 'pier').length).toBeGreaterThan(3);
  });

  it('uses the rail piece and gradient for a railway', () => {
    const [plan] = planBridgeRamps([span({ carriage: 'rail' })], river(), spans([4, 4]));
    expect(plan!.carriage).toBe('rail');
    expect(plan!.gradient).toBeCloseTo(0.025, 3);
    expect(plan!.pieces.find((p) => p.role === 'deck-slope')!.id).toBe('c21-ramp-rail');
  });

  it('reads the carriage from the model when the crossing gave none', () => {
    const plans = planBridgeRamps(
      [span({ id: 'c04-bridge-rail-girder' })],
      river(),
      { 'c04-bridge-rail-girder': profile([6, 6]) },
    );
    expect(plans[0]!.carriage).toBe('rail');
    const foot = planBridgeRamps(
      [span({ id: 'c06-bridge-foot-suspension' })],
      river(),
      { 'c06-bridge-foot-suspension': profile([6, 6]) },
    );
    expect(foot[0]!.carriage).toBe('foot');
  });

  it('places only an abutment when the deck is at bank height', () => {
    const plans = planBridgeRamps([span()], river(20, 8), spans([8.1, 8.1]));
    for (const plan of plans) {
      expect(plan.kind).toBe('abutment-only');
      expect(plan.pieces.some((p) => p.role === 'deck-slope')).toBe(false);
    }
  });

  it('comes down onto a raised bank inside the strip', () => {
    // 1.5 m above a 6 m bank: 25 m of ramp, its foot well inside the 60 m strip.
    const plans = planBridgeRamps([span()], river(20, 6), spans([7.5, 7.5]));
    for (const plan of plans) {
      expect(plan.footHeight).toBeCloseTo(6, 0);
      expect(plan.length).toBeLessThan(60);
    }
  });

  it('stops short of other water and steepens to fit', () => {
    // Another channel 80 m out on the right bank.
    const water = (x: number) => Math.abs(x) < 20 || (x > 100 && x < 140);
    const [plan] = planBridgeRamps([span()], river(20, 0, water), spans()).filter((p) => p.side === 'right');
    expect(plan!.footprint.cx + plan!.footprint.halfLength * Math.abs(plan!.footprint.ux)).toBeLessThan(101);
    expect(plan!.steepened).toBe(true);
  });

  it('skips a span with no profile', () => {
    expect(planBridgeRamps([span({ id: 'unknown' })], river(), spans())).toEqual([]);
  });
});

describe('#1323 rampFootprint', () => {
  it('contains the ramp and not the river', () => {
    const plans = planBridgeRamps([span()], river(), spans());
    const keepOut = rampFootprint(plans);
    expect(keepOut.contains(80, 0)).toBe(true);
    expect(keepOut.contains(-80, 0)).toBe(true);
    expect(keepOut.contains(0, 0)).toBe(false);
    expect(keepOut.contains(80, 60)).toBe(false);
  });
});

describe('#1323 property: every ramp is continuous with its deck and descends monotonically', () => {
  it('holds for any deck height, scale and road kind', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1.5, max: 14, noNaN: true }),
        fc.double({ min: 0.75, max: 1.6, noNaN: true }),
        fc.constantFrom('road' as const, 'rail' as const, 'foot' as const),
        (deck, scale, carriage) => {
          const plans = planBridgeRamps([span({ scale, carriage })], river(25), spans([deck, deck]));
          for (const plan of plans) {
            const slope = plan.pieces.find((p) => p.role === 'deck-slope');
            if (!slope) continue;
            const [top, foot] = deckEnds(slope);
            if (Math.abs(top - deck * scale) > 0.05) return false;
            if (!(foot <= top)) return false;
            if (plan.gradient <= 0) return false;
          }
          return true;
        },
      ),
      { numRuns: 60 },
    );
  });
});
