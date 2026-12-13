// #1327 FR1-FR3 — what the landscape bake owes the catalogue: a bundle for
// every established course or a named reason (FR1), a re-bake of exactly the
// added/changed courses when the catalogue changes (FR2), and no bundle left
// behind for a course that left it (FR3).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  catalogueChanges,
  catalogueIds,
  missingBundles,
  prunableFiles,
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
    const files = ['1.json', '3.json', '3.c0.json', '3.c1.json', '31.json', 'index.json', 'README.md'];
    expect(prunableFiles(files, ['1', '31'])).toEqual(['3.json', '3.c0.json', '3.c1.json']);
  });

  it('FR2/FR3: the workflow re-bakes on a catalogue change on main and prunes at publish', () => {
    const yml = readFileSync('.github/workflows/landscape-bundles.yml', 'utf8');
    expect(yml).toMatch(/push:\s*\n\s*branches: \[main\]\s*\n\s*paths:\s*\n\s*- 'public\/assets\/rownative\/rownative-index\.json'/);
    expect(yml).toContain('scripts/landscape-catalogue-diff.mjs');
    expect(yml).toContain('--catalogue public/assets/rownative/rownative-index.json');
    expect(yml).toContain('--prune');
  });
});
