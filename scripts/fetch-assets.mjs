#!/usr/bin/env node
// #1764 Phase 3 (FR3.3) — the scenery, boat and building assets live in
// maximum-trainer/virtualrow-assets. assets.lock.json pins one immutable set
// (version + sha256). This downloads that release once (cached under
// node_modules/.cache), checks its digest and unpacks it into the paths it
// always had (public/assets/{scenery,flora,boat,buildings,backdrop},
// src/lib/scenery/*.generated.ts, scripts/scenery_kit/palette.py). None of
// them is tracked here; `npm ci` runs this (postinstall).
//
// Usage: node scripts/fetch-assets.mjs [--from <archive.tar.gz>] [--force]
//   --from   unpack a local archive (an unreleased set: `npm run pack` in a
//            virtualrow-assets checkout); its digest is not checked.
//   VIRTUALROW_ASSETS=skip skips the step (no assets: most tests then fail).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MARKER = 'public/assets/.asset-set';

/** What a set unpacks to (RELEASE_PATHS in virtualrow-assets/scripts/pack-release.mjs). */
export const SET_PATHS = [
  'public/assets/scenery',
  'public/assets/flora',
  'public/assets/boat',
  'public/assets/buildings',
  'public/assets/backdrop',
  'src/lib/scenery/sceneryFootprints.generated.ts',
  'src/lib/scenery/bridgeSpans.generated.ts',
  'src/lib/scenery/buildingFarPaths.generated.ts',
  'scripts/scenery_kit/palette.py',
];

export function readLock(root = ROOT) {
  const lock = JSON.parse(readFileSync(join(root, 'assets.lock.json'), 'utf8'));
  if (!Number.isInteger(lock.version) || lock.version < 1) throw new Error('assets.lock.json: version must be a whole number ≥ 1');
  if (!/^[0-9a-f]{64}$/.test(lock.sha256)) throw new Error('assets.lock.json: sha256 must be 64 hex digits');
  return lock;
}

export const archiveName = (version) => `virtualrow-assets-v${version}.tar.gz`;
export const releaseUrl = (lock) =>
  `https://github.com/${lock.repo}/releases/download/v${lock.version}/${archiveName(lock.version)}`;
export const markerText = (lock) => `v${lock.version} ${lock.sha256}\n`;

/** True when the pinned set is already unpacked. */
export function isCurrent(lock, root = ROOT) {
  const marker = join(root, MARKER);
  return existsSync(marker) && readFileSync(marker, 'utf8') === markerText(lock) && SET_PATHS.every((p) => existsSync(join(root, p)));
}

export const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function download(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'virtualrow-fetch-assets' } });
  if (!res.ok) throw new Error(`fetch-assets: ${url} → HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The pinned archive: from the cache, else downloaded; its digest must match the lock. */
async function pinnedArchive(lock, root) {
  const cached = join(root, 'node_modules', '.cache', 'virtualrow-assets', archiveName(lock.version));
  if (existsSync(cached) && sha256Of(readFileSync(cached)) === lock.sha256) return cached;
  const bytes = await download(releaseUrl(lock));
  const got = sha256Of(bytes);
  if (got !== lock.sha256) throw new Error(`fetch-assets: ${archiveName(lock.version)} has sha256 ${got}, assets.lock.json pins ${lock.sha256}`);
  mkdirSync(dirname(cached), { recursive: true });
  writeFileSync(cached, bytes);
  return cached;
}

export function unpack(archive, root = ROOT) {
  for (const p of SET_PATHS) rmSync(join(root, p), { recursive: true, force: true });
  const res = spawnSync('tar', ['-xzf', archive, '-C', root], { stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`fetch-assets: tar exited ${res.status}`);
  const missing = SET_PATHS.filter((p) => !existsSync(join(root, p)));
  if (missing.length > 0) throw new Error(`fetch-assets: the archive lacks ${missing.join(', ')}`);
}

export async function fetchAssets({ root = ROOT, from, force = false } = {}) {
  const lock = readLock(root);
  if (from) {
    unpack(resolve(from), root);
    writeFileSync(join(root, MARKER), `local ${resolve(from)}\n`);
    return `unpacked ${from} (not the pinned set v${lock.version})`;
  }
  if (!force && isCurrent(lock, root)) return `v${lock.version} already in place`;
  unpack(await pinnedArchive(lock, root), root);
  writeFileSync(join(root, MARKER), markerText(lock));
  return `v${lock.version} unpacked`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.VIRTUALROW_ASSETS === 'skip') {
    console.log('fetch-assets: skipped (VIRTUALROW_ASSETS=skip)');
  } else {
    const i = process.argv.indexOf('--from');
    fetchAssets({ from: i > -1 ? process.argv[i + 1] : undefined, force: process.argv.includes('--force') })
      .then((msg) => console.log(`fetch-assets: ${msg}`))
      .catch((err) => {
        console.error(err.message ?? err);
        process.exit(1);
      });
  }
}
