import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  planBridgeRamps,
  rampGradientFor,
  resolveDeckHeights,
  rampFootprint,
  embankmentHedges,
  embankmentScrub,
  SCRUB_MODELS,
  SCRUB_GROW,
  SCRUB_SPACING_METRES,
  HEDGE_MODEL,
  HEDGE_TREE_MODELS,
  HEDGE_SPACING_METRES,
  RAMP_GRADIENT,
  type RampWorld,
  type RampSpan,
} from '../bridgeRamps';
import type { BridgeSpanProfile } from '../bridgeSpan';
import { regionalTreeIds } from '../treeClimate';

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

// `regional-hedgerows` — the hedgerow's and the scrub's trees are the region's, as the banks' are.
describe('regional-hedgerows: the embankment trees by climate', () => {
  const plans = planBridgeRamps([span({ carriage: 'road' })], river(), spans());
  const onWater = (x: number) => Math.abs(x) < 20;

  it('plants the same places and scrub, its trees swapped for the region\'s', () => {
    const plain = embankmentHedges(plans, onWater);
    const med = embankmentHedges(plans, onWater, 'mediterranean');
    expect(med.map((h) => h.position)).toEqual(plain.map((h) => h.position));
    const medIds = new Set(med.filter((h) => h.id !== HEDGE_MODEL).map((h) => h.id));
    expect([...medIds].some((id) => id === 'e29-olive' || id === 'e28-mediterranean-stone-pine')).toBe(true);
    expect(med.filter((h) => h.id === HEDGE_MODEL).length).toBe(plain.filter((h) => h.id === HEDGE_MODEL).length);
  });

  it('every tree it plants is one of the climate\'s swaps of a hedgerow tree', () => {
    for (const climate of ['boreal', 'mediterranean', 'australia', 'oceanic'] as const) {
      const allowed = new Set([HEDGE_MODEL, ...regionalTreeIds([...HEDGE_TREE_MODELS, ...SCRUB_MODELS], climate)]);
      for (const h of [...embankmentHedges(plans, onWater, climate), ...embankmentScrub(plans, onWater, climate)]) expect(allowed.has(h.id), h.id).toBe(true);
    }
  });
});

describe('embankment-hedges: a hedgerow along the foot of each embankment', () => {
  const plans = planBridgeRamps([span({ carriage: 'road' })], river(), spans());
  const onWater = (x: number) => Math.abs(x) < 20;
  const hedges = embankmentHedges(plans, onWater);
  const embankments = plans.flatMap((p) => p.pieces.filter((q) => q.role === 'embankment'));

  /** A plant's offset along and across an embankment, from its centre. */
  const local = (piece: (typeof embankments)[number], x: number, z: number) => {
    const ux = Math.cos(piece.rotationY);
    const uz = -Math.sin(piece.rotationY);
    const dx = x - piece.position[0];
    const dz = z - piece.position[2];
    return { along: dx * ux + dz * uz, across: -dx * uz + dz * ux };
  };

  it('plants both sides of every embankment, one shrub per spacing', () => {
    expect(embankments.length).toBe(2);
    for (const piece of embankments) {
      const length = 10 * piece.scaleX;
      const mine = hedges.filter((h) => Math.abs(local(piece, h.position[0], h.position[2]).along) <= length / 2 + 1e-6
        && Math.abs(local(piece, h.position[0], h.position[2]).across) < 30);
      const expected = 2 * Math.floor(length / HEDGE_SPACING_METRES);
      expect(mine.length).toBeGreaterThanOrEqual(expected * 0.8);
      expect(mine.length).toBeLessThanOrEqual(expected * 1.3 + 2);
      expect(mine.some((h) => local(piece, h.position[0], h.position[2]).across > 0)).toBe(true);
      expect(mine.some((h) => local(piece, h.position[0], h.position[2]).across < 0)).toBe(true);
    }
  });

  /** How far along the wedge, 0 at the bridge end (its top) to 1 at its foot (the ground). */
  const downRamp = (piece: (typeof embankments)[number], along: number) => along / (10 * piece.scaleX) + 0.5;
  /** The batter's toe at `along`: it closes in to the crest at the foot, where the wedge ends in a point. */
  const toeAt = (piece: (typeof embankments)[number], along: number) =>
    14 * piece.scaleZ - downRamp(piece, along) * 9 * piece.scaleZ;
  /**
   * The wedge's height at (`along`, `across`): each batter is one plane through the
   * crest at the bridge end, the toe at the bridge end and the foot (`c26` in
   * `scripts/scenery_kit/tier_c_ramps.py`), so the height falls along as well as across.
   */
  const slopeHeight = (piece: (typeof embankments)[number], along: number, across: number) => {
    const top = piece.position[1];
    const ground = top - 6 * piece.scaleY;
    const crest = 5 * piece.scaleZ;
    const toe = 14 * piece.scaleZ;
    const t = Math.min(1, Math.max(0, 1 - downRamp(piece, along) - (Math.abs(across) - crest) / (toe - crest)));
    return ground + t * (top - ground);
  };

  it('grows each shrub on the lower slope or just past the toe, at the slope\'s height there', () => {
    for (const h of hedges) {
      expect([HEDGE_MODEL, ...HEDGE_TREE_MODELS]).toContain(h.id);
      const piece = embankments.find((q) => Math.abs(local(q, h.position[0], h.position[2]).along) <= 5 * q.scaleX + 1e-6)!;
      const { along, across: signed } = local(piece, h.position[0], h.position[2]);
      const toe = toeAt(piece, along);
      const crest = 5 * piece.scaleZ;
      const across = Math.abs(signed);
      expect(across).toBeGreaterThanOrEqual(crest + (toe - crest) * 0.25 - 1e-6);
      expect(across).toBeLessThan(toe + 2);
      // On the slope, not hung above it: down the ramp the wedge is lower.
      expect(h.position[1]).toBeCloseTo(slopeHeight(piece, along, across), 6);
      // The oak's model is a quarter taller than the birch's, so its scale runs lower.
      expect(h.scale).toBeGreaterThan(0.35);
      expect(h.scale).toBeLessThan(1.2);
    }
  });

  it('climbs the slope where the foot is in the water, instead of leaving the bank side bare', () => {
    // The embankment's near side stands in the river: shrubs still grow on that side, up the slope.
    const piece = embankments[0]!;
    const nearSide = (x: number, z: number) => local(piece, x, z).across < -(14 * piece.scaleZ - 2);
    const wetFoot = (x: number, z: number) => onWater(x) || nearSide(x, z);
    const planted = embankmentHedges(plans, wetFoot).filter((h) => {
      const l = local(piece, h.position[0], h.position[2]);
      return Math.abs(l.along) <= 5 * piece.scaleX && l.across < 0;
    });
    expect(planted.length).toBeGreaterThan(5);
    for (const h of planted) expect(wetFoot(h.position[0], h.position[2])).toBe(false);
  });

  it('mixes its trees like a real hedgerow: field maple, oak and birch, not one species in a row', () => {
    expect(HEDGE_TREE_MODELS).toEqual(['e20-field-maple', 'e04-english-oak', 'e06-white-birch']);
    const species = new Set(hedges.filter((h) => HEDGE_TREE_MODELS.includes(h.id)).map((h) => h.id));
    expect(species.size).toBe(3);
  });

  it('grows in clumps with gaps, not an even row: some neighbours close, some slots empty', () => {
    const gaps: number[] = [];
    for (const piece of embankments) {
      for (const side of [-1, 1]) {
        const along = hedges
          .map((h) => local(piece, h.position[0], h.position[2]))
          .filter((l) => Math.abs(l.across) < 30 && Math.sign(l.across) === side && Math.abs(l.along) <= 5 * piece.scaleX + 1e-6)
          .map((l) => l.along)
          .sort((a, b) => a - b);
        for (let i = 1; i < along.length; i += 1) gaps.push(along[i]! - along[i - 1]!);
      }
    }
    expect(gaps.length).toBeGreaterThan(10);
    const close = gaps.filter((g) => g < 3).length / gaps.length;
    const wide = gaps.filter((g) => g > 1.6 * HEDGE_SPACING_METRES).length / gaps.length;
    expect(close).toBeGreaterThan(0.15);
    expect(wide).toBeGreaterThan(0.08);
  });

  it('stands a tree in the hedgerow now and then, so it reads past the scrub\'s draw distance', () => {
    const trees = hedges.filter((h) => HEDGE_TREE_MODELS.includes(h.id)).length;
    expect(trees / hedges.length).toBeGreaterThan(0.1);
    expect(trees / hedges.length).toBeLessThan(0.4);
  });

  it('keeps off the water and plants nothing for an abutment or a viaduct', () => {
    expect(hedges.every((h) => !onWater(h.position[0]))).toBe(true);
    const noEmbankment = plans.map((p) => ({ ...p, pieces: p.pieces.filter((q) => q.role !== 'embankment') }));
    expect(embankmentHedges(noEmbankment, onWater)).toEqual([]);
  });

  it('law: the same plans always give the same hedges', () => {
    fc.assert(
      fc.property(fc.double({ min: 3, max: 14, noNaN: true }), fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), (deck, rot) => {
        const p = planBridgeRamps([span({ carriage: 'road', rotationY: rot })], river(), spans([deck, deck]));
        expect(embankmentHedges(p, onWater)).toEqual(embankmentHedges(p, onWater));
      }),
      { numRuns: 30 },
    );
  });
});


describe('RAMP_TURF_GAIN (ramp-turf)', () => {
  it('turns the built embankment colour into the kit bank grass, in linear light', async () => {
    const { readFileSync } = await import('node:fs');
    const { RAMP_TURF_GAIN } = await import('../bridgeRamps');
    const glb = readFileSync('public/assets/scenery/tier-c/c26-ramp-embankment.glb');
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as {
      materials: { pbrMetallicRoughness: { baseColorFactor: number[] } }[];
    };
    const authored = json.materials[0]!.pbrMetallicRoughness.baseColorFactor;
    const lin = (c: number): number => ((c / 255 + 0.055) / 1.055) ** 2.4;
    const grass = [0x5e, 0x8a, 0x46].map(lin);
    for (let c = 0; c < 3; c += 1) expect(authored[c]! * RAMP_TURF_GAIN[c]!).toBeCloseTo(grass[c]!, 3);
  });
});

describe('regrassColours (ramp-turf)', () => {
  it('regrasses the algae-green turf and leaves any other material, such as a stone wing wall, as authored', async () => {
    const { regrassColours, RAMP_TURF_GAIN } = await import('../bridgeRamps');
    const lin = (c: number): number => ((c / 255 + 0.055) / 1.055) ** 2.4;
    const algae = [0x4a, 0x5e, 0x3e].map(lin);
    const stone = [0.3, 0.25, 0.2];
    const out = regrassColours(new Float32Array([...algae, 1, ...stone, 1]));
    for (let c = 0; c < 3; c += 1) expect(out[c]!).toBeCloseTo(algae[c]! * RAMP_TURF_GAIN[c]!, 6);
    expect([...out.slice(4, 8)].map((v) => +v.toFixed(6))).toEqual([...stone, 1].map((v) => +v.toFixed(6)));
    expect(out[3]).toBe(1);
  });
});

describe('embankment-scrub: scrub over the tall upper slope by the bridge', () => {
  const plans = planBridgeRamps([span({ carriage: 'road' })], river(), spans());
  const onWater = (x: number) => Math.abs(x) < 20;
  const scrub = embankmentScrub(plans, onWater);
  const embankments = plans.flatMap((p) => p.pieces.filter((q) => q.role === 'embankment'));
  const local = (piece: (typeof embankments)[number], x: number, z: number) => {
    const ux = Math.cos(piece.rotationY);
    const uz = -Math.sin(piece.rotationY);
    const dx = x - piece.position[0];
    const dz = z - piece.position[2];
    return { along: dx * ux + dz * uz, across: -dx * uz + dz * ux };
  };
  const pieceOf = (x: number, z: number) => embankments.find((q) => Math.abs(local(q, x, z).along) <= 5 * q.scaleX + 1e-6)!;
  const downRamp = (piece: (typeof embankments)[number], along: number) => along / (10 * piece.scaleX) + 0.5;
  const slopeHeight = (piece: (typeof embankments)[number], along: number, across: number) => {
    const top = piece.position[1];
    const ground = top - 6 * piece.scaleY;
    const crest = 5 * piece.scaleZ;
    const toe = 14 * piece.scaleZ - downRamp(piece, along) * 9 * piece.scaleZ;
    const t = Math.min(1, Math.max(0, 1 - downRamp(piece, along) - (Math.abs(across) - crest) / (14 * piece.scaleZ - crest)));
    void toe;
    return ground + t * (top - ground);
  };

  it('plants two rows on both sides of the half of each wedge by the bridge, about one plant a spacing', () => {
    for (const piece of embankments) {
      const mine = scrub.filter((h) => pieceOf(h.position[0], h.position[2]) === piece);
      const expected = 2 * 2 * Math.floor((10 * piece.scaleX) / 2 / SCRUB_SPACING_METRES);
      expect(mine.length).toBeGreaterThanOrEqual(expected * 0.6);
      expect(mine.length).toBeLessThanOrEqual(expected * 1.4 + 2);
      expect(mine.some((h) => local(piece, h.position[0], h.position[2]).across > 0)).toBe(true);
      expect(mine.some((h) => local(piece, h.position[0], h.position[2]).across < 0)).toBe(true);
    }
  });

  it('grows on the mid and upper slope, between the crest and the hedgerow\'s toe row, where the wedge is tall, at the slope\'s height', () => {
    expect(scrub.length).toBeGreaterThan(0);
    for (const h of scrub) {
      expect(SCRUB_MODELS).toContain(h.id);
      const piece = pieceOf(h.position[0], h.position[2]);
      const { along, across: signed } = local(piece, h.position[0], h.position[2]);
      const down = downRamp(piece, along);
      expect(down).toBeLessThanOrEqual(0.5 + 1e-6);
      const crest = 5 * piece.scaleZ;
      const toe = 14 * piece.scaleZ - down * 9 * piece.scaleZ;
      const across = Math.abs(signed);
      // Off the road on the crest, and up off the toe, where the hedgerow grows.
      expect(across).toBeGreaterThan(crest + 0.5 - 1e-6);
      expect(across).toBeLessThanOrEqual(crest + (toe - crest) * 0.7 + 1e-6);
      expect(h.position[1]).toBeCloseTo(slopeHeight(piece, along, across), 6);
      expect(h.scale).toBeGreaterThan(0.35 * SCRUB_GROW);
      expect(h.scale).toBeLessThan(1.45 * SCRUB_GROW);
    }
  });

  it('is mostly scrub, with a birch now and then', () => {
    const trees = scrub.filter((h) => h.id !== HEDGE_MODEL).length / scrub.length;
    expect(trees).toBeGreaterThan(0);
    expect(trees).toBeLessThan(0.3);
  });

  it('keeps off the water, plants nothing without an embankment, and is the same every time', () => {
    expect(scrub.every((h) => !onWater(h.position[0]))).toBe(true);
    const noEmbankment = plans.map((p) => ({ ...p, pieces: p.pieces.filter((q) => q.role !== 'embankment') }));
    expect(embankmentScrub(noEmbankment, onWater)).toEqual([]);
    fc.assert(
      fc.property(fc.double({ min: 3, max: 14, noNaN: true }), fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), (deck, rot) => {
        const p = planBridgeRamps([span({ carriage: 'road', rotationY: rot })], river(), spans([deck, deck]));
        expect(embankmentScrub(p, onWater)).toEqual(embankmentScrub(p, onWater));
      }),
      { numRuns: 20 },
    );
  });
});
