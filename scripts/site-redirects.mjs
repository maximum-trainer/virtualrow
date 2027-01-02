#!/usr/bin/env node
// #1764 Phase 7 — the website moved to maximum-trainer/maximum-trainer.github.io,
// served at https://maximum-trainer.github.io/. Pages has no server redirects,
// so the deploy writes a small page at each old address under /virtualrow/
// that sends the visitor on (meta refresh, rel=canonical, and a script that
// keeps any #anchor).
//
// Usage: node scripts/site-redirects.mjs [--docs docs]
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE_ORIGIN = 'https://maximum-trainer.github.io';

/** Every page the site published under /virtualrow/ → its new path. */
export const MOVED_PAGES = [
  ['index.html', '/'],
  ['developers.html', '/developers.html'],
  ['evolution.html', '/evolution.html'],
  ['training-plans.html', '/training-plans.html'],
  ['devices.html', '/devices.html'],
  ['webgpu.html', '/webgpu.html'],
];

/** The redirect page for one moved page. */
export function redirectHtml(path) {
  const url = `${SITE_ORIGIN}${path}`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>VirtualRow has moved</title>
    <link rel="canonical" href="${url}" />
    <meta name="robots" content="noindex" />
    <meta http-equiv="refresh" content="0; url=${url}" />
    <script>location.replace(${JSON.stringify(url)} + location.hash);</script>
  </head>
  <body>
    <p>The VirtualRow website has moved to <a href="${url}">${url}</a>.</p>
  </body>
</html>
`;
}

export function writeRedirects(docsDir) {
  for (const [file, path] of MOVED_PAGES) writeFileSync(join(docsDir, file), redirectHtml(path));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--docs');
  const docs = resolve(i > -1 ? process.argv[i + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', 'docs'));
  writeRedirects(docs);
  console.log(`site-redirects: ${MOVED_PAGES.length} pages → ${SITE_ORIGIN}`);
}
