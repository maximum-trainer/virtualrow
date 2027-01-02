// #1327 FR1-FR3 — what the landscape bake owes the catalogue: a bundle for
// every established course or a named reason (FR1), a re-bake of exactly the
// added/changed courses when the catalogue changes (FR2), and no bundle left
// behind for a course that left it (FR3).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LANDSCAPE_BUNDLE_MAX_AGE_DAYS } from '../lib/adapters/landscapeBundle';
import {
  catalogueChanges,
  catalogueIds,
  missingBundles,
  prunableFiles,
  refreshPlan,
  REFRESH_FRESH_DAYS,
  REFRESH_STALE_DAYS,
} from '../../scripts/landscapeCatalogue.mjs';

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Course ${id}`, status: 'established', ...extra });

describe('landscape catalogue (#1327)', () => {
  it('lists established courses only (D3)', () => {
    expect(catalogueIds([row('1'), row('2', { status: 'provisional' }), row('3'), { name: 'no id' }])).toEqual(['1', '3']);
  });

  it('FR2: names added and edited courses for a re-bake, and removed ones for pruning', () => {
    const before = [row('1'), row('2'), row('3')];
    const after = [row('1'), row('2', { distanceMeters: 2100 }), row('4')];
    expect(catalogueChanges(before, after)).toEqual({ rebake: ['2', '4'], removed: ['3'] });
    expect(catalogueChanges(after, after)).toEqual({ rebake: [], removed: [] });
  });

  it('FR1: every catalogue course without a bundle is named, with the bake\'s reason when there is one', () => {
    const reports = [
      { courseId: '2', status: 'failed', reason: 'Error: Overpass failed on both endpoints three times' },
      { courseId: '5', status: 'failed', reason: 'Error: rownative HTTP 404' },
    ];
    expect(missingBundles(['1', '2', '3'], ['1'], reports)).toEqual({
      '2': 'Error: Overpass failed on both endpoints three times',
      '3': 'not baked yet',
    });
    expect(missingBundles(['1'], ['1'], reports)).toEqual({});
  });

  it('FR3: a course that left the catalogue loses its bundle and chunks, nothing else does', () => {
    const files = ['1.json', '1.terrain.json', '3.json', '3.c0.json', '3.c1.json', '3.terrain.json', '3.buildings.json', '31.json', 'index.json', 'README.md'];
    expect(prunableFiles(files, ['1', '31'])).toEqual(['3.json', '3.c0.json', '3.c1.json', '3.terrain.json', '3.buildings.json']);
  });

  it('FR2/FR3: the workflow re-bakes on a catalogue change on main and prunes at publish', () => {
    const yml = readFileSync('.github/workflows/landscape-bundles.yml', 'utf8');
    expect(yml).toMatch(/push:\s*\n\s*branches: \[main\]\s*\n\s*paths:\s*\n\s*- 'public\/assets\/rownative\/rownative-index\.json'/);
    expect(yml).toContain('scripts/landscape-catalogue-diff.mjs');
    expect(yml).toContain('--catalogue public/assets/rownative/rownative-index.json');
    expect(yml).toContain('--prune');
  });

  describe('daily refresh order (maintainer 12-13)', () => {
    const now = Date.parse('2026-12-13T00:00:00Z');
    const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

    it('skips a course refreshed in the past 90 days', () => {
      expect(REFRESH_FRESH_DAYS).toBe(90);
    });

    it('orders new, then unpublished, then edited courses, and leaves unchanged ones alone', () => {
      const plan = refreshPlan({
        catalogue: ['e-old', 'unchanged', 'unpub', 'new1', 'e-fresh', 'new2'],
        published: {
          'e-old': { bakedAt: daysAgo(120), sourceSha: 'aaa' },
          unchanged: { bakedAt: daysAgo(100), sourceSha: 'bbb' },
          'e-fresh': { bakedAt: daysAgo(10), sourceSha: 'ccc' },
        },
        known: ['e-old', 'unchanged', 'unpub', 'e-fresh'],
        sourceShas: { 'e-old': 'aaa2', unchanged: 'bbb', unpub: 'ddd', new1: 'eee', 'e-fresh': 'ccc2', new2: 'fff' },
        now,
      });
      expect(plan.order).toEqual([
        { id: 'new1', reason: 'new' },
        { id: 'new2', reason: 'new' },
        { id: 'unpub', reason: 'unpublished' },
        { id: 'e-old', reason: 'edited' },
      ]);
      expect(plan.omitted).toEqual({ unchanged: 'unchanged', 'e-fresh': `refreshed ${daysAgo(10)}, within 90 days` });
    });

    it('refreshes an unchanged bundle last, before the client\'s 180-day limit', () => {
      expect(REFRESH_STALE_DAYS).toBeLessThan(LANDSCAPE_BUNDLE_MAX_AGE_DAYS);
      const plan = refreshPlan({
        catalogue: ['old', 'ok', 'edited'],
        published: {
          old: { bakedAt: daysAgo(REFRESH_STALE_DAYS + 1), sourceSha: 'a' },
          ok: { bakedAt: daysAgo(REFRESH_STALE_DAYS - 1), sourceSha: 'b' },
          edited: { bakedAt: daysAgo(95), sourceSha: 'c' },
        },
        known: ['old', 'ok', 'edited'],
        sourceShas: { old: 'a', ok: 'b', edited: 'c2' },
        now,
      });
      expect(plan.order).toEqual([
        { id: 'edited', reason: 'edited' },
        { id: 'old', reason: 'stale' },
      ]);
      expect(plan.omitted).toEqual({ ok: 'unchanged' });
    });

    it('re-bakes a bundle the buildings-only trim packed, before the stale ones', () => {
      // Before the farthest-of-anything trim (2026-12-21), an over-budget file lost only buildings:
      // Hamburg's tagged street trees filled the budget and all 10,769 buildings went. Such an index
      // entry counts trimmed buildings and no trimmed scenery.
      const plan = refreshPlan({
        catalogue: ['hollow', 'packed', 'whole', 'old'],
        published: {
          hollow: { bakedAt: daysAgo(16), sourceSha: 'a', trimmed: { buildings: 10769 } },
          packed: { bakedAt: daysAgo(5), sourceSha: 'b', trimmed: { buildings: 8882, scenery: 15000 } },
          whole: { bakedAt: daysAgo(16), sourceSha: 'c' },
          old: { bakedAt: daysAgo(REFRESH_STALE_DAYS + 1), sourceSha: 'd' },
        },
        known: ['hollow', 'packed', 'whole', 'old'],
        sourceShas: { hollow: 'a', packed: 'b', whole: 'c', old: 'd' },
        now,
      });
      expect(plan.order).toEqual([
        { id: 'hollow', reason: 'trimmed' },
        { id: 'old', reason: 'stale' },
      ]);
      expect(plan.omitted).toEqual({ packed: 'unchanged', whole: 'unchanged' });
    });

    it('counts every course with no bundle as unpublished when no earlier index says what was known', () => {
      const plan = refreshPlan({ catalogue: ['a', 'b'], published: {}, known: null, sourceShas: {}, now });
      expect(plan.order).toEqual([
        { id: 'a', reason: 'unpublished' },
        { id: 'b', reason: 'unpublished' },
      ]);
    });

    it('treats a course whose file could not be read as edited only when it has no bundle to keep', () => {
      const plan = refreshPlan({
        catalogue: ['x', 'y'],
        published: { x: { bakedAt: daysAgo(100), sourceSha: 'aaa' } },
        known: ['x', 'y'],
        sourceShas: {},
        now,
      });
      // y has no bundle: try it (its bake reports the HTTP error). x keeps its bundle.
      expect(plan.order).toEqual([{ id: 'y', reason: 'unpublished' }]);
      expect(plan.omitted).toEqual({ x: 'course file unreadable, bundle kept' });
    });
  });
});
