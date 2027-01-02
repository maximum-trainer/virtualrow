// #1764 Phase 7 — old /virtualrow/ site pages send visitors to the new site.
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MOVED_PAGES, SITE_ORIGIN, redirectHtml, writeRedirects } from '../site-redirects.mjs';

describe('site-redirects', () => {
  it('covers every page the site published under /virtualrow/', () => {
    expect(MOVED_PAGES.map(([file]) => file)).toEqual([
      'index.html',
      'developers.html',
      'evolution.html',
      'training-plans.html',
      'devices.html',
      'webgpu.html',
    ]);
  });

  it('redirects by meta refresh and script, keeps the #anchor and names the canonical page', () => {
    const html = redirectHtml('/developers.html');
    const url = `${SITE_ORIGIN}/developers.html`;
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${url}" />`);
    expect(html).toContain(`<link rel="canonical" href="${url}" />`);
    expect(html).toContain(`location.replace("${url}" + location.hash)`);
    expect(html).toContain(`<a href="${url}">`);
  });

  it('writes one page per moved address', () => {
    const docs = mkdtempSync(join(tmpdir(), 'docs-'));
    writeRedirects(docs);
    for (const [file, path] of MOVED_PAGES) expect(readFileSync(join(docs, file), 'utf8')).toContain(`${SITE_ORIGIN}${path}`);
  });

  it('is what the deploy runs in place of the old publish step', () => {
    const wf = readFileSync('.github/workflows/deploy-pages.yml', 'utf8');
    expect(wf).toContain('node scripts/site-redirects.mjs');
    expect(wf).not.toContain('publish-site');
  });
});
