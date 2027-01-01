// #1258 D1-b: scripts/publish-site.mjs moves the prerendered marketing pages
// to the Pages root and refuses pictures whose size no longer matches.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PAGES, imageProblems, publish } from '../publish-site.mjs';

/** A minimal PNG header of the given size (enough for IHDR reads). */
const png = (w, h) => {
  const b = Buffer.alloc(24);
  Buffer.from('\x89PNG\r\n\x1a\n', 'binary').copy(b, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

describe('publish-site', () => {
  it('publishes the prerendered pages at the site root', () => {
    expect(PAGES).toEqual([
      ['site.html', 'index.html'],
      ['site/developers.html', 'developers.html'],
      ['site/evolution.html', 'evolution.html'],
      // #1674 FR13
      ['site/training-plans.html', 'training-plans.html'],
      // #1691 FR7
      ['site/devices.html', 'devices.html'],
      // WebGPU check and guide
      ['site/webgpu.html', 'webgpu.html'],
    ]);
  });

  it('flags a missing picture and one whose declared size is not the file', () => {
    const docs = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(docs, 'a.png'), png(1600, 900));
    const html =
      '<img src="/virtualrow/a.png" width="1600" height="900" alt="ok">' +
      '<img src="/virtualrow/a.png" width="1280" height="720" alt="stretched">' +
      '<img src="/virtualrow/gone.png" width="1" height="1" alt="missing">' +
      '<img src="/virtualrow/app/vite.svg" alt="app asset, not checked">' +
      '<img alt="">';
    expect(imageProblems(html, docs)).toEqual([
      '/virtualrow/a.png: declared 1280x720, file is 1600x900',
      '/virtualrow/gone.png: no such file',
    ]);
  });

  it('copies the pages, drops the stray copies under docs/app and checks them', async () => {
    const build = mkdtempSync(join(tmpdir(), 'build-'));
    const docs = mkdtempSync(join(tmpdir(), 'docs-'));
    mkdirSync(join(build, 'site'));
    mkdirSync(join(docs, 'app/site'), { recursive: true });
    writeFileSync(join(docs, 'app/site.html'), 'stray');
    writeFileSync(join(docs, 'a.png'), png(10, 5));
    for (const [from] of PAGES) writeFileSync(join(build, from), `<img src="/virtualrow/a.png" width="10" height="5" alt="${from}">`);

    await publish({ buildDir: build, docsDir: docs, images: false });

    expect(readFileSync(join(docs, 'index.html'), 'utf8')).toContain('alt="site.html"');
    expect(readFileSync(join(docs, 'evolution.html'), 'utf8')).toContain('alt="site/evolution.html"');
    expect(existsSync(join(docs, 'app/site.html'))).toBe(false);
    expect(existsSync(join(docs, 'app/site'))).toBe(false);

    writeFileSync(join(build, 'site.html'), '<img src="/virtualrow/a.png" width="20" height="5" alt="x">');
    await expect(publish({ buildDir: build, docsDir: docs, images: false })).rejects.toThrow(/declared 20x5/);
  });
});
