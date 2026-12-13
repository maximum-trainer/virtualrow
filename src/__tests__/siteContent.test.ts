/**
 * #1258 — the marketing site's content model (siteContent), its build-time
 * loader (siteData.server) and its static fragments (siteStatic).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  fill,
  fillAll,
  inlineHtml,
  pngSize,
  placeholderValues,
  siteFacts,
  webpSrcset,
} from '../lib/site/siteContent';
import { loadSiteData, sized } from '../lib/site/siteData.server';
import { FAVICON_HREF, ICONS, LEGACY_ANCHORS_JS, MODAL_JS } from '../lib/site/siteStatic';
import { KNOWN_TIERS } from '../lib/renderer/engine/shadowConfig';

describe('fill (law: text without placeholders is untouched)', () => {
  it('returns brace-free text unchanged', () => {
    fc.assert(
      fc.property(fc.string().filter((s) => !/[{}]/.test(s)), (s) => {
        expect(fill(s, {})).toBe(s);
      }),
    );
  });

  it('replaces every occurrence of a known placeholder', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('a', ' ', '{x}'), { maxLength: 20 }), fc.string().filter((v) => !/[{}]/.test(v)), (parts, v) => {
        expect(fill(parts.join(''), { x: v })).toBe(parts.map((p) => (p === '{x}' ? v : p)).join(''));
      }),
    );
  });

  it('refuses an unknown placeholder', () => {
    expect(() => fill('{courseCont}', { courseCount: '1' })).toThrow(/unknown placeholder \{courseCont\}/);
  });

  it('fills a whole tree but leaves $comment alone', () => {
    expect(fillAll({ $comment: '{raw}', a: ['{x}'], b: { c: '{x}!' }, n: 3 }, { x: 'y' })).toEqual({
      $comment: '{raw}',
      a: ['y'],
      b: { c: 'y!' },
      n: 3,
    });
  });
});

describe('siteFacts', () => {
  it('counts courses and distinct countries, and takes the tiers from KNOWN_TIERS', () => {
    const facts = siteFacts([{ country: 'UK' }, { country: 'UK' }, { country: 'US' }, {}]);
    expect(facts.courseCount).toBe(4);
    expect(facts.courseCountries).toBe(2);
    expect(facts.tiers).toEqual([...KNOWN_TIERS]);
    expect(facts.demoRouteFullName.startsWith(facts.demoRouteName)).toBe(true);
    expect(placeholderValues(facts)['tierList']).toBe(KNOWN_TIERS.join(', '));
  });
});

describe('helpers', () => {
  it('adds rel to external links only', () => {
    expect(inlineHtml('<a href="https://x.org">x</a> <a href="/virtualrow/app/">y</a>')).toBe(
      '<a href="https://x.org" rel="noopener noreferrer">x</a> <a href="/virtualrow/app/">y</a>',
    );
  });

  it('reads a PNG size from its header and rejects anything else', () => {
    const b = new Uint8Array(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(b.buffer).setUint32(16, 1412);
    new DataView(b.buffer).setUint32(20, 692);
    expect(pngSize(b)).toEqual({ width: 1412, height: 692 });
    expect(() => pngSize(new Uint8Array(24))).toThrow(/not a PNG/);
  });

  it('names one WebP per derivative width under the site root', () => {
    expect(webpSrcset('screenshot-a-canvas.png')).toBe(
      '/virtualrow/site/img/screenshot-a-canvas-640.webp 640w, /virtualrow/site/img/screenshot-a-canvas-1280.webp 1280w',
    );
  });
});

describe('siteData.server', () => {
  it('loads the copy with every placeholder filled', () => {
    const { content, milestones } = loadSiteData();
    // The $comment keys document the placeholders, so they keep their braces.
    const { $comment: _doc, ...copy } = content as typeof content & { $comment?: string };
    void _doc;
    expect(JSON.stringify(copy)).not.toMatch(/\{[a-zA-Z]+\}/);
    expect(JSON.stringify(milestones.eras)).not.toMatch(/\{[a-zA-Z]+\}/);
  });

  it('sizes a docs picture from its file', () => {
    const shot = sized({ file: 'evolution/2025-11-rower.png', alt: 'x' });
    expect(shot.width).toBeGreaterThan(0);
    expect(shot.height).toBeGreaterThan(0);
  });
});

describe('siteStatic', () => {
  it('has an icon for every feature card the copy names', () => {
    for (const card of loadSiteData().content.features.cards) expect(ICONS[card.icon], card.icon).toBeTruthy();
  });

  it('ships a self-contained favicon and scripts', () => {
    expect(FAVICON_HREF.startsWith('data:image/svg+xml,')).toBe(true);
    expect(MODAL_JS).toContain('[data-full-image]');
    expect(LEGACY_ANCHORS_JS).toContain('#tech');
  });
});
