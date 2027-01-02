// #1764 Phase 3 FR3.3 — the app unpacks the pinned asset set, checked by digest.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MARKER, SET_PATHS, archiveName, fetchAssets, isCurrent, markerText, readLock, releaseUrl, sha256Of } from '../fetch-assets.mjs';

function archive(dir) {
  const src = mkdtempSync(join(tmpdir(), 'set-'));
  for (const p of SET_PATHS) {
    if (/\.(ts|py)$/.test(p)) {
      mkdirSync(join(src, dirname(p)), { recursive: true });
      writeFileSync(join(src, p), `// ${p}\n`);
    } else {
      mkdirSync(join(src, p), { recursive: true });
      writeFileSync(join(src, p, 'a.bin'), p);
    }
  }
  const file = join(dir, 'set.tar.gz');
  spawnSync('tar', ['-czf', file, 'public', 'src', 'scripts'], { cwd: src });
  return file;
}

function app(lock) {
  const root = mkdtempSync(join(tmpdir(), 'app-'));
  writeFileSync(join(root, 'assets.lock.json'), JSON.stringify(lock));
  return root;
}

describe('fetch-assets', () => {
  it('reads the pinned set, and its release URL', () => {
    const lock = readLock(app({ repo: 'o/r', version: 2, sha256: 'a'.repeat(64) }));
    expect(releaseUrl(lock)).toBe('https://github.com/o/r/releases/download/v2/virtualrow-assets-v2.tar.gz');
  });

  it('refuses a lock without a whole version or a sha256', () => {
    expect(() => readLock(app({ repo: 'o/r', version: 0, sha256: 'a'.repeat(64) }))).toThrow(/version/);
    expect(() => readLock(app({ repo: 'o/r', version: 1, sha256: 'abc' }))).toThrow(/sha256/);
  });

  it('unpacks the cached set whose digest matches, with no download, and then knows it is current', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rel-'));
    const file = archive(tmp);
    const lock = { repo: 'o/r', version: 3, sha256: sha256Of(readFileSync(file)) };
    const root = app(lock);
    const cache = join(root, 'node_modules/.cache/virtualrow-assets');
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, archiveName(3)), readFileSync(file));
    expect(await fetchAssets({ root })).toBe('v3 unpacked');
    for (const p of SET_PATHS) expect(existsSync(join(root, p))).toBe(true);
    expect(readFileSync(join(root, MARKER), 'utf8')).toBe(markerText(lock));
    expect(isCurrent(lock, root)).toBe(true);
    expect(await fetchAssets({ root })).toBe('v3 already in place');
  });

  it('is not current once the pin moves', () => {
    const root = app({ repo: 'o/r', version: 1, sha256: 'b'.repeat(64) });
    mkdirSync(join(root, 'public/assets'), { recursive: true });
    writeFileSync(join(root, MARKER), markerText({ version: 1, sha256: 'c'.repeat(64) }));
    expect(isCurrent(readLock(root), root)).toBe(false);
  });

  it('unpacks a local archive with --from', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rel-'));
    const root = app({ repo: 'o/r', version: 1, sha256: 'd'.repeat(64) });
    expect(await fetchAssets({ root, from: archive(tmp) })).toMatch(/not the pinned set v1/);
    expect(existsSync(join(root, 'public/assets/scenery/a.bin'))).toBe(true);
  });
});
