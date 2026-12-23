// #1184 FR3 — the waterline margin: reeds on ≥40 % of the open bank,
// leaning trees 20–60 m apart in wooded runs, nothing on a walled bank.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { SceneryProfile } from '../../adapters/routeEnrichmentService';
import {
  LEAN_RADIANS,
  LEAN_SPACING_METRES,
  MARGIN_RUN_METRES,
  MIN_REED_SHARE,
  REED_CLUMP_ID,
  REED_MARGIN_ID,
  marginItems,
  marginKindFor,
  planMargin,
  reedShare, GRASS_MARGIN_ID, GRASS_PIECE_METRES, BERM_ID, BERM_PIECE_METRES, BERM_WATER_REACH_M, bermHeightAt } from '../waterlineMargin';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';

const PROFILES: readonly SceneryProfile[] = ['forest', 'wetland', 'beach', 'commercial', 'residential', 'fallback'] as SceneryProfile[];
const bands = (ps: readonly SceneryProfile[], band: number) => (a: number): SceneryProfile =>
  ps[Math.floor(a / band) % ps.length]!;

describe('planMargin', () => {
  it('reeds at least 40 % of the open bank on any route (AC)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 12_000 }),
        fc.array(fc.constantFrom(...PROFILES), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 100, max: 2000 }),
        fc.integer({ min: 0, max: 1e6 }),
        (length, ps, band, seed) => {
          const runs = planMargin(length, bands(ps, band), seed);
          if (runs.some((r) => r.kind !== 'wall')) expect(reedShare(runs)).toBeGreaterThanOrEqual(MIN_REED_SHARE);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('tiles the bank end to end in 40–160 m runs, the same every time', () => {
    const runs = planMargin(5000, bands(['forest', 'fallback'], 600), 7100);
    expect(planMargin(5000, bands(['forest', 'fallback'], 600), 7100)).toEqual(runs);
    expect(runs[0]!.startMetres).toBe(0);
    expect(runs.at(-1)!.endMetres).toBe(5000);
    runs.forEach((r, i) => {
      if (i > 0) expect(r.startMetres).toBe(runs[i - 1]!.endMetres);
      if (i < runs.length - 1) {
        expect(r.endMetres - r.startMetres).toBeGreaterThanOrEqual(MARGIN_RUN_METRES[0]);
        expect(r.endMetres - r.startMetres).toBeLessThanOrEqual(MARGIN_RUN_METRES[1]);
      }
    });
  });

  it('walls a built bank and leaves it out of the reed share', () => {
    expect(marginKindFor('commercial', 0)).toBe('wall');
    expect(marginKindFor('residential', 0.99)).toBe('wall');
    const runs = planMargin(3000, () => 'commercial', 1);
    expect(runs.every((r) => r.kind === 'wall')).toBe(true);
    expect(reedShare(runs)).toBe(0);
    expect(marginItems(runs, () => ['e01-oak-mature-summer'], 1)).toEqual([]);
  });
});

describe('marginItems', () => {
  it('stands leaning trees 20–60 m apart, tipped 0.15–0.3 rad, on a wooded run', () => {
    const items = marginItems([{ kind: 'lean', startMetres: 0, endMetres: 2000 }], () => ['e01-oak-mature-summer'], 3);
    expect(items.length).toBeGreaterThan(2000 / LEAN_SPACING_METRES[1] - 1);
    items.forEach((it, i) => {
      expect(it.leanRad).toBeGreaterThanOrEqual(LEAN_RADIANS[0]);
      expect(it.leanRad).toBeLessThanOrEqual(LEAN_RADIANS[1]);
      if (i > 0) {
        const gap = it.alongMetres - items[i - 1]!.alongMetres;
        expect(gap).toBeGreaterThanOrEqual(LEAN_SPACING_METRES[0]);
        expect(gap).toBeLessThanOrEqual(LEAN_SPACING_METRES[1]);
      }
    });
  });

  it('puts no tree where the profile names none', () => {
    expect(marginItems([{ kind: 'lean', startMetres: 0, endMetres: 500 }], () => [], 3)).toEqual([]);
  });

  it('lays reed-margin pieces end to end with clumps in front on a reed run', () => {
    const items = marginItems([{ kind: 'reed', startMetres: 100, endMetres: 240 }], () => [], 3);
    const pieces = items.filter((i) => i.id === REED_MARGIN_ID);
    expect(pieces).toHaveLength(20);
    expect(items.filter((i) => i.id === REED_CLUMP_ID).length).toBeGreaterThan(5);
    expect(items.every((i) => i.leanRad === 0 && i.alongMetres > 100 && i.alongMetres < 240)).toBe(true);
  });
});

// `bank-grass` — the uncut grass a towpath keeps: on a bare run the margin
// lays the grass-margin strip end to end, with mown gaps.
describe('marginItems (bank-grass)', () => {
  const runs = [
    { kind: 'bare' as const, startMetres: 0, endMetres: 400 },
    { kind: 'reed' as const, startMetres: 400, endMetres: 500 },
    { kind: 'wall' as const, startMetres: 500, endMetres: 600 },
  ];

  it('puts nothing on a bare run without the option', () => {
    expect(marginItems(runs, () => [], 3).filter((i) => i.alongMetres < 400)).toEqual([]);
  });

  it('lines a bare run with grass-margin pieces, most of its length, none on reed or wall runs', () => {
    const items = marginItems(runs, () => [], 3, { grassOnBare: true });
    // A wooded run takes it too, under its leaning trees.
    const lean = marginItems([{ kind: 'lean', startMetres: 0, endMetres: 100 }], () => ['e04-english-oak'], 3, { grassOnBare: true });
    expect(lean.some((i) => i.id === GRASS_MARGIN_ID)).toBe(true);
    expect(lean.some((i) => i.id === 'e04-english-oak')).toBe(true);
    const grass = items.filter((i) => i.id === GRASS_MARGIN_ID);
    expect(grass.every((i) => i.alongMetres >= 0 && i.alongMetres < 400)).toBe(true);
    const full = 400 / GRASS_PIECE_METRES;
    expect(grass.length).toBeGreaterThan(full * 0.6);
    expect(grass.length).toBeLessThan(full);
    expect(grass.every((i) => i.inset === 0 && i.leanRad === 0)).toBe(true);
    // The reed run is unchanged.
    expect(items.filter((i) => i.id !== GRASS_MARGIN_ID)).toEqual(marginItems(runs, () => [], 3));
  });
});

describe('route model slots (bank-grass)', () => {
  it('gives the grass margin a slot per piece on both banks of a long course', async () => {
    const { routeModelSlots } = await import('../../renderer/engine/assetStreaming');
    // Both banks of a 12 km course, every run bare.
    const pieces = marginItems([{ kind: 'bare', startMetres: 0, endMetres: 12_000 }], () => [], 1, { grassOnBare: true }).length * 2;
    expect(routeModelSlots(pieces)).toBeGreaterThanOrEqual(pieces);
  });
});

// `bank-berm` — a flat bank sat 0.1 m above the water, so from a boat the
// land met the water with no edge (reports/gfx/kw1, bow-crew-midday). The
// berm lays a low earth bank (f01, scaled down) end to end along bare and
// wooded runs.
describe('marginItems (bank-berm)', () => {
  const runs = [
    { kind: 'bare' as const, startMetres: 0, endMetres: 400 },
    { kind: 'lean' as const, startMetres: 400, endMetres: 500 },
    { kind: 'reed' as const, startMetres: 500, endMetres: 600 },
    { kind: 'wall' as const, startMetres: 600, endMetres: 700 },
  ];

  it('lines bare and wooded runs without a gap, none on reed or wall runs', () => {
    const berm = marginItems(runs, () => ['e04-english-oak'], 3, { bermOnBare: true }).filter((i) => i.id === BERM_ID);
    expect(berm.every((i) => i.alongMetres < 500 && i.inset === 0 && i.leanRad === 0)).toBe(true);
    const along = berm.map((i) => i.alongMetres).sort((a, b) => a - b);
    expect(along[0]!).toBeLessThanOrEqual(BERM_PIECE_METRES);
    for (let k = 1; k < along.length; k += 1) {
      const gap = along[k]! - along[k - 1]!;
      // End to end within a run; the step between runs is the run edge.
      if (along[k]! < 400 || along[k - 1]! >= 400) expect(gap).toBeCloseTo(BERM_PIECE_METRES, 6);
    }
    expect(along.at(-1)!).toBeGreaterThan(500 - BERM_PIECE_METRES);
  });

  it('leaves every other piece as it was', () => {
    const plain = marginItems(runs, () => ['e04-english-oak'], 3, { grassOnBare: true });
    const both = marginItems(runs, () => ['e04-english-oak'], 3, { grassOnBare: true, bermOnBare: true });
    expect(both.filter((i) => i.id !== BERM_ID)).toEqual(plain);
  });

  it('fits a long course in the route model slots, with the grass', async () => {
    const { routeModelSlots } = await import('../../renderer/engine/assetStreaming');
    const all = marginItems([{ kind: 'bare', startMetres: 0, endMetres: 12_000 }], () => [], 1, { grassOnBare: true, bermOnBare: true });
    const berm = all.filter((i) => i.id === BERM_ID).length * 2;
    expect(routeModelSlots(berm)).toBeGreaterThanOrEqual(berm);
  });
});

// The berm's profile in TS (grass placed on its crest) and its kit model
// (f49, scripts/scenery_kit/tier_f.py) must agree.
describe('bermHeightAt (bank-berm)', () => {
  it('is the kit model: its water edge where the footprint ends', () => {
    expect(BERM_ID).toBe('f49-grassy-berm');
    expect(SCENERY_FOOTPRINTS[BERM_ID]!.maxZ).toBeCloseTo(BERM_WATER_REACH_M, 3);
  });

  it('crosses the water level at the waterline, crests at 0.6 m and sinks under the bank behind', () => {
    expect(bermHeightAt(0)).toBeCloseTo(0, 6);
    expect(bermHeightAt(-0.2)).toBeLessThan(0);
    expect(bermHeightAt(1.25)).toBeCloseTo(0.6, 6);
    expect(Math.max(...Array.from({ length: 50 }, (_, k) => bermHeightAt(k * 0.1)))).toBeLessThanOrEqual(0.6);
    expect(bermHeightAt(4)).toBeLessThan(0.1);
    expect(bermHeightAt(10)).toBeLessThan(0);
  });

  it('is continuous', () => {
    fc.assert(fc.property(fc.double({ min: -1, max: 5, noNaN: true }), (d) =>
      Math.abs(bermHeightAt(d + 1e-4) - bermHeightAt(d)) < 1e-3));
  });
});
