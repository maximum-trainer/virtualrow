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
import { HEAD_START_INTERVAL_S, MAX_HEAD_ENTRIES, MAX_LANES } from '../lib/domain/race';
import type { RowerType } from '../lib/types';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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

describe('racing claims are tied to the code they describe (#1444 FR7 / AC6)', () => {
  const raw = JSON.parse(readFileSync(join(process.cwd(), 'docs/site/content.json'), 'utf8')) as ReturnType<typeof loadSiteData>['content'];
  const RACING = /\b(race|racing|regatta|head race|crews?)\b/i;

  /** Every part of the copy that can carry a racing claim, with its anchors. */
  const claims: { where: string; text: string; backedBy: readonly string[] | undefined }[] = [
    ...raw.features.cards.map((c) => ({ where: `card "${c.title}"`, text: `${c.title} ${c.body}`, backedBy: c.backedBy })),
    ...raw.race.steps.map((s) => ({ where: `racing step "${s.title}"`, text: `${s.title} ${s.body}`, backedBy: s.backedBy })),
    ...raw.faq.items.map((f) => ({ where: `FAQ "${f.q}"`, text: `${f.q} ${f.a}`, backedBy: f.backedBy })),
  ];

  it('every card, racing step and FAQ answer that talks about racing names the code behind it', () => {
    const racing = claims.filter((c) => RACING.test(c.text));
    expect(racing.length).toBeGreaterThanOrEqual(6);
    for (const c of racing) expect(c.backedBy?.length ?? 0, c.where).toBeGreaterThan(0);
  });

  it('every anchor still exists: the file is there and still says what the copy claims', () => {
    for (const c of claims) {
      for (const anchor of c.backedBy ?? []) {
        const [file, needle] = anchor.split('#', 2) as [string, string | undefined];
        const path = join(process.cwd(), file);
        expect(existsSync(path), `${c.where}: ${file}`).toBe(true);
        expect(needle, `${c.where}: ${anchor} names the text it relies on`).toBeTruthy();
        expect(readFileSync(path, 'utf8'), `${c.where}: ${anchor}`).toContain(needle);
      }
    }
  });

  it('quotes lane, entry and gap numbers from race.ts', () => {
    const values = placeholderValues(siteFacts([]));
    expect(values['maxLanes']).toBe(String(MAX_LANES));
    expect(values['maxHeadEntries']).toBe(String(MAX_HEAD_ENTRIES));
    expect(values['headGapS']).toBe(String(HEAD_START_INTERVAL_S));
    // No hand-typed copy of those numbers next to the words they count.
    const copy = JSON.stringify(raw);
    expect(copy).not.toMatch(new RegExp(`\\b${MAX_LANES} lanes|\\b${MAX_HEAD_ENTRIES} crews|\\b${HEAD_START_INTERVAL_S} s apart`));
  });
});

describe('the rowers the site names are the rowers the app pairs', () => {
  const raw = JSON.parse(readFileSync(join(process.cwd(), 'docs/site/content.json'), 'utf8')) as ReturnType<typeof loadSiteData>['content'];
  /** A new RowerType fails to compile here until the site says how it is named. */
  const SITE_NAME: Record<RowerType, RegExp> = { pm5: /\bPM5\b/, ftms: /\bFTMS\b/, smartrow: /\bSmartRow\b/ };
  const faq = raw.faq.items.find((f) => f.q === 'Which rowers work?');
  const requirement = raw.faq.requirements.items.find((r) => r.title === 'A Bluetooth rower');
  const places = [
    { where: 'site description', text: raw.site.description },
    { where: 'hero', text: raw.hero.sub },
    { where: 'card "Your own rower"', text: raw.features.cards.find((c) => c.title === 'Your own rower')?.body ?? '' },
    { where: 'step "Pair your rower"', text: raw.how.steps.find((s) => s.title === 'Pair your rower')?.body ?? '' },
    { where: 'FAQ "Which rowers work?"', text: faq?.a ?? '' },
    { where: 'requirement "A Bluetooth rower"', text: requirement?.body ?? '' },
  ];

  it('every place that lists rowers names each rower type', () => {
    for (const { where, text } of places) {
      for (const [type, name] of Object.entries(SITE_NAME)) expect(text, `${where} names ${type}`).toMatch(name);
    }
  });

  it('the rowers FAQ names the device setup that offers them', () => {
    expect(faq?.backedBy?.some((a) => a.startsWith('src/lib/ui/DeviceSetup.svelte#'))).toBe(true);
  });
});
