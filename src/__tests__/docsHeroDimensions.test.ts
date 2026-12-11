import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { imageProblems } from '../../scripts/publish-site.mjs';
import { load } from '../routes/(site)/site/+page.server';

/**
 * The site must reserve the shape the picture actually is.
 *
 * The old hand-written `docs/index.html` declared the hero `1280x720` for a
 * 1214x377 file, and with `.hero-screenshot img` setting `width` but not
 * `height`, the 720 won: a wide river smeared into a portrait box at every
 * viewport. Two halves keep that fixed:
 *
 *  - CSS: `height: auto` on the hero image, so an attribute never dictates a
 *    literal height again;
 *  - sizes: since #1258 the landing page is a prerendered SvelteKit route that
 *    reads each picture's width/height from the PNG itself. The deploy runs
 *    this file again AFTER it overlays freshly rendered shots and publishes
 *    the page, where it checks the published HTML against the files actually
 *    shipped (`scripts/publish-site.mjs` makes the same check).
 */

const DOCS = path.join(process.cwd(), 'docs');
const PUBLISHED = path.join(DOCS, 'index.html');

describe('the docs page declares the shape its pictures really are', () => {
  const data = load();

  it('finds the images it is meant to be checking', () => {
    // A load that quietly returned no pictures would make every check vacuous.
    expect(data.gallery.length).toBeGreaterThan(2);
  });

  for (const shot of [data.hero, ...data.gallery]) {
    it(`${shot.file} is declared at the size of the file`, () => {
      const file = path.join(DOCS, shot.file);
      const head = fs.readFileSync(file).subarray(0, 24);
      expect(head.subarray(0, 8).toString('binary')).toBe('\x89PNG\r\n\x1a\n');
      expect([shot.width, shot.height]).toEqual([head.readUInt32BE(16), head.readUInt32BE(20)]);
    });
  }

  it.runIf(fs.existsSync(PUBLISHED))('the published docs/index.html matches the shipped files', () => {
    expect(imageProblems(fs.readFileSync(PUBLISHED, 'utf8'), DOCS)).toEqual([]);
  });
});

describe('the hero cannot be stretched by an attribute', () => {
  it('sets height: auto on the hero image', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/lib/site/site.css'), 'utf8');
    const rule = /\.hero-screenshot img \{([^}]*)\}/.exec(css)?.[1] ?? '';

    expect(rule, '.hero-screenshot img has no rule at all').not.toBe('');
    expect(
      rule.replace(/\s+/g, ' '),
      'without height: auto, the height="..." attribute sets a literal pixel ' +
        'height and the picture is stretched to it at every viewport width',
    ).toContain('height: auto');
  });
});
