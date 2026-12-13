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
  reedShare,
} from '../waterlineMargin';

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
