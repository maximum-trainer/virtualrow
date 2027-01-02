/**
 * #1764 FR1.1 — the pure domain is a package, `@virtualrow/domain`, published
 * to npm (scripts/pack-domain.mjs). The Worker, in maximum-trainer/virtualrow-api
 * since #1764 Phase 2, installs it by that name.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

describe('#1764 FR1.1 @virtualrow/domain package', () => {
  it('names src/lib/domain as the package and maps each module by name', () => {
    const pkg = readJson('src/lib/domain/package.json');
    expect(pkg['name']).toBe('@virtualrow/domain');
    expect(pkg['exports']).toEqual({ './*': './*.ts' });
  });
});
