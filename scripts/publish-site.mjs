#!/usr/bin/env node
// Publishes the prerendered marketing site at the Pages root (#1258 D1-b).
//
// The pages are SvelteKit routes under `src/routes/(site)/site/`, prerendered
// by `npm run build` under the app's base path. The deploy runs this AFTER it
// overlays freshly rendered marketing shots onto docs/, and it:
//
//   1. copies build/site.html → docs/index.html, build/site/developers.html →
//      docs/developers.html, build/site/evolution.html → docs/evolution.html and
//      build/site/training-plans.html → docs/training-plans.html (#1674);
//   2. makes the WebP derivatives the pages' <picture> srcsets name
//      (docs/site/img/<shot>-<w>.webp, via sharp);
//   3. checks every local <img> on the published pages exists and has the
//      width/height of the file, so a regenerated shot of a new size fails the
//      deploy instead of shipping a stretched picture (docsHeroDimensions).
//
// Usage: node scripts/publish-site.mjs [--build build] [--docs docs] [--no-images]

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Prerendered file (under build/) → published file (under docs/). */
export const PAGES = [
  ['site.html', 'index.html'],
  ['site/developers.html', 'developers.html'],
  ['site/evolution.html', 'evolution.html'],
  // #1674 FR13 — how to add a training plan.
  ['site/training-plans.html', 'training-plans.html'],
  // #1691 FR7 — the device guide.
  ['site/devices.html', 'devices.html'],
  // How to check a browser has WebGPU, with a live check.
  ['site/webgpu.html', 'webgpu.html'],
];

export const DERIVATIVE_WIDTHS = [640, 1280];

/** Width and height from a PNG's IHDR. */
export function pngSize(file) {
  const head = readFileSync(file).subarray(0, 24);
  if (head.subarray(0, 8).toString('binary') !== '\x89PNG\r\n\x1a\n') throw new Error(`${file} is not a PNG`);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/**
 * Every problem with the local pictures of one published page: missing file,
 * or declared size that is not the file's. `/virtualrow/x.png` → `docs/x.png`.
 */
export function imageProblems(html, docsDir) {
  const problems = [];
  for (const [tag] of html.matchAll(/<img\b[^>]*\bsrc="[^"]*"[^>]*>/g)) {
    const src = /\bsrc="([^"]*)"/.exec(tag)?.[1] ?? '';
    if (!src.startsWith('/virtualrow/') || src.startsWith('/virtualrow/app/')) continue;
    const file = join(docsDir, src.slice('/virtualrow/'.length));
    if (!existsSync(file)) {
      problems.push(`${src}: no such file`);
      continue;
    }
    const width = Number(/\bwidth="(\d+)"/.exec(tag)?.[1]);
    const height = Number(/\bheight="(\d+)"/.exec(tag)?.[1]);
    const real = pngSize(file);
    if (width !== real.width || height !== real.height) {
      problems.push(`${src}: declared ${width}x${height}, file is ${real.width}x${real.height}`);
    }
  }
  return problems;
}

/** The docs-root PNGs the landing page shows (hero + gallery). */
export function galleryFiles(contentPath) {
  const c = JSON.parse(readFileSync(contentPath, 'utf8'));
  return [...new Set([c.hero.image, ...c.gallery.shots.map((s) => s.file)])];
}

async function makeDerivatives(docsDir, contentPath) {
  const { default: sharp } = await import('sharp');
  const outDir = join(docsDir, 'site/img');
  mkdirSync(outDir, { recursive: true });
  for (const file of galleryFiles(contentPath)) {
    for (const w of DERIVATIVE_WIDTHS) {
      const out = join(outDir, `${basename(file, '.png')}-${w}.webp`);
      await sharp(join(docsDir, file)).resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toFile(out);
    }
  }
}

export async function publish({ buildDir, docsDir, images = true }) {
  for (const [from, to] of PAGES) {
    const src = join(buildDir, from);
    if (!existsSync(src)) throw new Error(`publish-site: ${src} missing; run \`npm run build\` first`);
    copyFileSync(src, join(docsDir, to));
    console.log(`publish-site: ${from} → docs/${to}`);
  }
  // The deploy copies the whole build into docs/app/; the site pages there
  // would be a broken second copy (their links assume the site root).
  rmSync(join(docsDir, 'app/site.html'), { force: true });
  rmSync(join(docsDir, 'app/site'), { recursive: true, force: true });

  if (images) await makeDerivatives(docsDir, join(docsDir, 'site/content.json'));

  const problems = PAGES.flatMap(([, to]) =>
    imageProblems(readFileSync(join(docsDir, to), 'utf8'), docsDir).map((p) => `docs/${to}: ${p}`),
  );
  if (problems.length) throw new Error(`publish-site: pictures do not match the page:\n  ${problems.join('\n  ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : fallback;
  };
  publish({
    buildDir: resolve(arg('--build', join(REPO_ROOT, 'build'))),
    docsDir: resolve(arg('--docs', join(REPO_ROOT, 'docs'))),
    images: !process.argv.includes('--no-images'),
  }).catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
}
