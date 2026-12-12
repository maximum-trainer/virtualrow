// #1194 FR1 / FR4 — the coverage report Markdown and the top-20 check.
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain .mjs script, no types
import { renderCoverage, topCourseIds } from '../../scripts/landmark-coverage.mjs';

const catalogue = [{ id: '1', name: 'Quinsig' }, { id: '142', name: 'Charles' }, { id: '7', name: 'No bundle' }];
const bundle = (courseId: string, quality: string) => ({
  courseId,
  coverage: {
    counts: { authored: 1, typed: 0, generic: 0, missing: quality === 'missing' ? 1 : 0 },
    features: [
      { osm: 'way/1', kind: 'bridge', name: 'Weeks', alongMetres: 400, distanceMetres: 0, model: 'r-142-weeks-footbridge', quality: 'authored' },
      ...(quality === 'missing' ? [{ osm: 'node/2', kind: 'tower', alongMetres: 900, distanceMetres: 50, quality: 'missing' }] : []),
    ],
  },
});

describe('landmark coverage report', () => {
  it('lists every catalogue course with counts by match quality (AC: coverage is reported)', () => {
    const { markdown } = renderCoverage([bundle('142', 'missing'), bundle('1', 'ok')], catalogue, []) as { markdown: string };
    expect(markdown).toContain('| 142 | Charles | 1 | 0 | 0 | 1 |');
    expect(markdown).toContain('| 1 | Quinsig | 1 | 0 | 0 | 0 |');
    expect(markdown).toContain('| 7 | No bundle |');
    expect(markdown).toContain('skipped until the weekly usage file has data');
  });

  it('fails a top-20 course with a missing named feature, once usage data exists (FR4)', () => {
    const top = topCourseIds({ routes: [{ courseId: '142' }, { courseId: '1' }] }) as string[];
    expect(top).toEqual(['142', '1']);
    const { failures } = renderCoverage([bundle('142', 'missing'), bundle('1', 'ok')], catalogue, top) as { failures: string[] };
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('142 Charles: tower');
  });

  it('reads no top courses from an empty or absent usage file', () => {
    expect(topCourseIds([])).toEqual([]);
    expect(topCourseIds({})).toEqual([]);
    expect(topCourseIds({ routes: [{ routeId: 'rownative-142', riders: 3 }] })).toEqual(['142']);
  });
});
