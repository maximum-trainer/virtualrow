/**
 * #1764 FR1.1 — the pure domain is a package, `@virtualrow/domain`, and the
 * Worker reaches it only by that name. This is the seam the Worker leaves the
 * repo along: swap the `file:` dependency for a published version and nothing
 * else in `workers/api` changes.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

const tsFilesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : tsFilesUnder(path);
    return path.endsWith('.ts') ? [path] : [];
  });

describe('#1764 FR1.1 @virtualrow/domain package', () => {
  it('names src/lib/domain as the package and maps each module by name', () => {
    const pkg = readJson('src/lib/domain/package.json');
    expect(pkg['name']).toBe('@virtualrow/domain');
    expect(pkg['exports']).toEqual({ './*': './*.ts' });
  });

  it('is a dependency of the Worker, in its manifest and its lockfile', () => {
    const worker = readJson('workers/api/package.json');
    expect(worker['dependencies']).toEqual({ '@virtualrow/domain': 'file:../../src/lib/domain' });
    const lock = readJson('workers/api/package-lock.json');
    const packages = lock['packages'] as Record<string, Record<string, unknown>>;
    expect(packages['node_modules/@virtualrow/domain']).toEqual({ resolved: '../../src/lib/domain', link: true });
  });

  it('is the only way the Worker reaches the domain: no relative path into src/', () => {
    const offenders = ['workers/api/src', 'workers/api/test']
      .flatMap(tsFilesUnder)
      .filter((file) => /from\s+'(\.\.\/)+src\/lib\//.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
