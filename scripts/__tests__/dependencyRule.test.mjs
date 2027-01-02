// #1764 FR1.4: the module dependency rule, checked by a shrink-only ratchet
// (ratchet/dependency-rule.json). The rule says which parts of the code may
// import which, so the seams a later split needs stay open.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkDependencies,
  forbiddenEdges,
  importSpecifiers,
  isScanned,
  moduleOf,
  resolveSpecifier,
  tightened,
} from '../dependencyRule.mjs';

describe('moduleOf', () => {
  it.each([
    ['src/lib/domain/race.ts', 'domain'],
    ['src/lib/renderer/engine/device.ts', 'renderer'],
    ['src/lib/deployEnv.ts', 'lib'],
    ['src/routes/(app)/row/+page.svelte', 'routes'],
    ['scripts/bake-landscape-bundles.ts', 'scripts'],
    ['src/data/x.json', 'data'],
    ['public/assets/rownative/rownative-index.json', 'public'],
  ])('%s is in %s', (file, module) => {
    expect(moduleOf(file)).toBe(module);
  });
});

describe('isScanned', () => {
  it('no longer scans workers/api, which left for virtualrow-api (#1764 Phase 2)', () => {
    expect(isScanned('workers/api/src/worker.ts')).toBe(false);
  });
  it.each(['src/lib/renderer/plan/x.ts', 'src/lib/ui/Hud.svelte', 'scripts/x.mjs'])(
    'scans %s',
    (file) => expect(isScanned(file)).toBe(true),
  );
  it.each([
    'src/lib/renderer/__tests__/x.test.ts',
    'src/__tests__/x.test.ts',
    'scripts/__tests__/x.test.mjs',
    'src/lib/domain/x.d.ts',
    'src/lib/vendor/pm5-base.js',
  ])('leaves out %s (tests, declarations, vendored code)', (file) => expect(isScanned(file)).toBe(false));
});

describe('importSpecifiers', () => {
  it('finds static, type-only, re-export and dynamic imports, not ones in comments', () => {
    const source = [
      "import { a } from '../adapters/a';",
      "import type { B } from '$lib/ui/b';",
      "export { c } from './c';",
      "const d = await import('../scene/d');",
      "// import { e } from '../adapters/e';",
      "/* import f from '../ui/f'; */",
    ].join('\n');
    expect(importSpecifiers(source, 'x.ts').sort()).toEqual(['$lib/ui/b', '../adapters/a', '../scene/d', './c']);
  });

  it('reads the script blocks of a Svelte file', () => {
    const source = "<script lang=\"ts\">\n  import X from '../adapters/x';\n</script>\n<p>import y from 'nope'</p>";
    expect(importSpecifiers(source, 'A.svelte')).toEqual(['../adapters/x']);
  });
});

describe('resolveSpecifier', () => {
  it('resolves $lib and relative paths to repo paths, and ignores packages', () => {
    expect(resolveSpecifier('src/lib/ui/A.svelte', '$lib/adapters/x')).toBe('src/lib/adapters/x');
    expect(resolveSpecifier('src/lib/renderer/engine/a.ts', '../../adapters/x')).toBe('src/lib/adapters/x');
    expect(resolveSpecifier('scripts/bakes/r.mjs', '../../src/lib/domain/race')).toBe('src/lib/domain/race');
    expect(resolveSpecifier('src/lib/ui/A.svelte', 'effect')).toBeNull();
    expect(resolveSpecifier('src/lib/ui/A.svelte', 'node:fs')).toBeNull();
  });
});

describe('forbiddenEdges (the rule)', () => {
  it.each([
    ['domain', 'types', false],
    ['domain', 'utils', true],
    ['domain', 'adapters', true],
    ['types', 'domain', false],
    ['types', 'scene', true],
    ['renderer', 'scenery', false],
    ['scenery', 'renderer', false],
    ['renderer', 'domain', false],
    ['renderer', 'adapters', true],
    ['scenery', 'ui', true],
    ['scene', 'adapters', true],
    ['utils', 'adapters', true],
    ['site', 'renderer', true],
    ['scripts', 'adapters', true],
    ['scripts', 'scripts', false],
    ['scripts', 'utils', false],
    ['scripts', 'domain', false],
    ['scripts', 'types', false],
    ['scripts', 'scenery', true],
    ['scripts', 'renderer', true],
    ['ui', 'adapters', false],
    ['adapters', 'domain', false],
    ['routes', 'ui', false],
  ])('%s → %s forbidden: %s', (from, to, forbidden) => {
    expect(forbiddenEdges(from, [to])).toEqual(forbidden ? [to] : []);
  });
});

describe('scanRepo', () => {
  it('lets a bake import the pure shared code (utils, domain, types) and nothing else of src/', async () => {
    const { scanRepo } = await import('../dependencyRule.mjs');
    const sources = {
      'scripts/good.ts': "import { heightAt } from '../src/lib/utils/elevationGrid';\nimport type { Landscape } from '../src/lib/types/landscape';\nimport { x } from '../src/lib/domain/x';",
      'scripts/bad.ts': "import { footprintHeightM } from '../src/lib/scenery/builtFormPlan';",
    };
    expect(scanRepo(Object.keys(sources), (f) => sources[f])).toEqual({ 'scripts/bad.ts': ['scenery'] });
  });
});

describe('checkDependencies (the ratchet)', () => {
  const found = { 'src/lib/renderer/a.ts': ['adapters'], 'src/lib/utils/b.ts': ['adapters', 'ui'] };

  it('passes when every forbidden edge is listed', () => {
    expect(checkDependencies(found, { allowlist: found })).toEqual([]);
  });

  it('fails a new file, or a listed file that gains a module, naming the rule', () => {
    const problems = checkDependencies(found, { allowlist: { 'src/lib/utils/b.ts': ['adapters'] } });
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toContain('src/lib/renderer/a.ts');
    expect(problems.join('\n')).toContain('ui');
  });

  it('fails an entry the code no longer needs, so the list only shrinks', () => {
    const problems = checkDependencies({}, { allowlist: { 'src/lib/renderer/gone.ts': ['adapters'] } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('--write');
  });

  it('tightened() drops what is no longer needed and never adds', () => {
    const next = tightened({ 'src/lib/utils/b.ts': ['ui'], 'src/lib/new.ts': ['adapters'] }, { allowlist: found });
    expect(next.allowlist).toEqual({ 'src/lib/utils/b.ts': ['ui'] });
  });
});

describe('dependency rule over the real code (ratchet/dependency-rule.json)', () => {
  it('holds: no forbidden import beyond the listed ones, and no stale entry', async () => {
    const { scanRepo } = await import('../dependencyRule.mjs');
    const files = execFileSync('git', ['ls-files', 'src', 'scripts'], { encoding: 'utf8' }).split('\n');
    const ratchet = JSON.parse(readFileSync('ratchet/dependency-rule.json', 'utf8'));
    expect(checkDependencies(scanRepo(files, (f) => readFileSync(f, 'utf8')), ratchet)).toEqual([]);
  }, 60_000);
});
