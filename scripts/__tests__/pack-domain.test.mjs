import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { domainModules, packDomain, publishedManifest } from '../pack-domain.mjs';

// #1764 Phase 2: @virtualrow/domain is published from a staged copy of
// src/lib/domain + src/lib/types/index.ts, laid out so the domain's
// '../types/index' imports still resolve inside the package.

let out = '';
afterEach(() => {
  if (out) rmSync(out, { recursive: true, force: true });
  out = '';
});

describe('pack-domain (#1764 Phase 2)', () => {
  it('ships every domain .ts module and nothing else', () => {
    expect(domainModules(['race.ts', 'README.md', 'package.json', 'race.test.ts', 'x.d.ts', 'a.ts'])).toEqual(['a.ts', 'race.ts']);
  });

  it('writes a manifest that maps each module by name and pins the version', () => {
    const m = publishedManifest({ name: '@virtualrow/domain', version: '0.0.0', license: 'MIT', description: 'd' }, '1.2.3');
    expect(m).toMatchObject({
      name: '@virtualrow/domain',
      version: '1.2.3',
      license: 'MIT',
      type: 'module',
      exports: { './*': './domain/*.ts', './types': './types/index.ts' },
      files: ['domain', 'types'],
    });
  });

  it('stages the real domain so every relative import resolves inside the package', () => {
    out = mkdtempSync(join(tmpdir(), 'pack-domain-'));
    const { modules } = packDomain(out, '0.1.0');
    const staged = readdirSync(join(out, 'domain')).sort();
    expect(staged).toEqual(modules);
    expect(staged.length).toBeGreaterThan(40);
    const have = new Set(staged.map((f) => f.replace(/\.ts$/, '')));
    for (const file of staged) {
      const src = readFileSync(join(out, 'domain', file), 'utf8');
      for (const [, spec] of src.matchAll(/from '(\.[^']+)'/g)) {
        if (spec === '../types/index') continue;
        expect(spec.startsWith('./') && have.has(spec.slice(2)), `${file} imports ${spec}`).toBe(true);
      }
      expect(src, `${file} imports a package`).not.toMatch(/from '[^.'][^']*'/);
    }
    expect(readFileSync(join(out, 'types', 'index.ts'), 'utf8')).not.toMatch(/^import /m);
    expect(JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).version).toBe('0.1.0');
  });
});
