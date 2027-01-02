#!/usr/bin/env node
// #1764 Phase 2 — stage @virtualrow/domain for `npm publish`.
//
//   node scripts/pack-domain.mjs <out-dir> [version]
//
// The package is src/lib/domain (pure TypeScript, no dependencies) plus
// src/lib/types/index.ts, which ten domain modules import as
// '../types/index'. Both are copied into <out-dir> as domain/ and types/ so
// that relative import still resolves, and package.json is written with
// `./*` -> `./domain/*.ts`. The source is published as TypeScript, the way
// the Worker already consumes it: its bundler (wrangler/esbuild) and its
// type-check read .ts directly, so a published build bundles byte-for-byte
// like the in-repo link.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DOMAIN_DIR = 'src/lib/domain';
const TYPES_FILE = 'src/lib/types/index.ts';

/** The domain modules that ship: every .ts file, no tests. */
export function domainModules(names) {
  return names.filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts') && !n.endsWith('.d.ts')).sort();
}

/** The published manifest, from the in-repo one. */
export function publishedManifest(repoManifest, version) {
  return {
    name: repoManifest.name,
    version: version ?? repoManifest.version,
    license: repoManifest.license,
    type: 'module',
    description: repoManifest.description,
    repository: { type: 'git', url: 'git+https://github.com/maximum-trainer/virtualrow.git', directory: DOMAIN_DIR },
    exports: { './*': './domain/*.ts', './types': './types/index.ts' },
    files: ['domain', 'types'],
  };
}

export function packDomain(outDir, version, root = '.') {
  const modules = domainModules(readdirSync(join(root, DOMAIN_DIR)));
  mkdirSync(join(outDir, 'domain'), { recursive: true });
  mkdirSync(join(outDir, 'types'), { recursive: true });
  for (const m of modules) copyFileSync(join(root, DOMAIN_DIR, m), join(outDir, 'domain', m));
  copyFileSync(join(root, TYPES_FILE), join(outDir, 'types', 'index.ts'));
  copyFileSync(join(root, 'LICENSE'), join(outDir, 'LICENSE'));
  copyFileSync(join(root, DOMAIN_DIR, 'README.md'), join(outDir, 'README.md'));
  const manifest = publishedManifest(JSON.parse(readFileSync(join(root, DOMAIN_DIR, 'package.json'), 'utf8')), version);
  writeFileSync(join(outDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { modules, manifest };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [outDir, version] = process.argv.slice(2);
  if (!outDir) {
    console.error('usage: node scripts/pack-domain.mjs <out-dir> [version]');
    process.exit(2);
  }
  const { modules, manifest } = packDomain(outDir, version);
  console.log(`staged ${manifest.name}@${manifest.version}: ${modules.length} modules + types -> ${outDir}`);
}
