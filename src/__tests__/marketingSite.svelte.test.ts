/**
 * #1258 (marketing site as prerendered SvelteKit routes, D1-b) and #1257
 * ("How VirtualRow grew"). Each page is rendered from its real server load
 * and held to the issues' acceptance criteria.
 */
import { describe, it, expect } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Landing from '../routes/(site)/site/+page.svelte';
import Developers from '../routes/(site)/site/developers/+page.svelte';
import Evolution from '../routes/(site)/site/evolution/+page.svelte';
import { load as loadLanding } from '../routes/(site)/site/+page.server';
import { load as loadDevelopers } from '../routes/(site)/site/developers/+page.server';
import { load as loadEvolution } from '../routes/(site)/site/evolution/+page.server';
import { fill, pngSize, siteFacts, DERIVATIVE_WIDTHS } from '../lib/site/siteContent';
import { KNOWN_TIERS } from '../lib/renderer/engine/shadowConfig';
import { DEMO_ROUTE_NAME, DEMO_ROUTE_RN_DISTANCE_M } from '../data/demoRouteCoordinates';
import { MARKETING_SHOTS } from '../../playwright/visual/marketing-shots';

const root = process.cwd();
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

/** Render a page and return its body and head HTML. */
function page(component: typeof Landing, data: unknown): { body: HTMLElement; head: string } {
  const { container } = render(component, { props: { data } as never });
  // A detached copy: auto-cleanup empties the live DOM after every test.
  const body = document.createElement('div');
  body.innerHTML = container.innerHTML;
  const head = document.head.innerHTML;
  cleanup();
  document.head.innerHTML = '';
  return { body, head };
}

const sectionIds = (el: HTMLElement): string[] =>
  [...el.querySelectorAll('main > section')].map((s) => s.id).filter(Boolean);

/** `/virtualrow/x.png` → `docs/x.png`. */
const docsFile = (src: string): string => join(root, 'docs', src.replace(/^\/virtualrow\//, ''));

describe('the site is prerendered static HTML from the app build (#1258 D1-b / FR4)', () => {
  it('renders on the server at build time and ships no SvelteKit client', () => {
    const layout = read('src/routes/(site)/+layout.ts');
    expect(layout).toMatch(/prerender = true/);
    expect(layout).toMatch(/ssr = true/);
    expect(layout).toMatch(/csr = false/);
  });

  it('keeps the app a client-rendered SPA in its own group', () => {
    expect(read('src/routes/(app)/+layout.ts')).toMatch(/ssr = false/);
    expect(read('src/routes/+layout.svelte')).not.toMatch(/import/);
  });

  it('is published at the Pages root after the marketing shots are overlaid', () => {
    const wf = read('.github/workflows/deploy-pages.yml');
    const publish = wf.indexOf('node scripts/publish-site.mjs');
    expect(publish).toBeGreaterThan(wf.indexOf('- name: Overlay regenerated marketing screenshots'));
    expect(publish).toBeLessThan(wf.indexOf('upload-pages-artifact'));
  });

  it('fails the build on an unknown placeholder rather than printing it', () => {
    expect(() => fill('{nope}', {})).toThrow(/unknown placeholder/);
    expect(fill('{a} and {a}', { a: 'x' })).toBe('x and x');
  });
});

describe('landing page (#1258 FR1 / AC1)', () => {
  const data = loadLanding();
  const { body, head } = page(Landing, data);
  const html = body.innerHTML;

  it('runs hero → features → how it works → your routes → gallery → requirements/FAQ → CTA', () => {
    expect(sectionIds(body)).toEqual(['home', 'features', 'how-it-works', 'your-routes', 'gallery', 'faq', 'cta']);
  });

  it('leads with the demo and the add-a-route call to action', () => {
    const hero = body.querySelector('#home');
    const links = [...(hero?.querySelectorAll('.ctas a') ?? [])].map((a) => [a.getAttribute('href'), a.textContent]);
    expect(links).toEqual([
      ['/virtualrow/app/', 'Row the Charles demo'],
      ['#your-routes', 'Add your own route'],
    ]);
  });

  it('has at most six feature cards and labels the flagged one', () => {
    const cards = body.querySelectorAll('.card');
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(6);
    expect(body.querySelector('.card .tag')?.textContent).toMatch(/Preview/);
  });

  it('carries no engineering sections (FR2)', () => {
    expect(body.querySelector('#tech')).toBeNull();
    expect(html).not.toContain('Technical documentation');
    expect(html).not.toContain('WGSL');
  });

  it('says an intervals.icu account is required (Dan, 11 Dec)', () => {
    const reqs = body.querySelector('#faq .reqs')?.textContent ?? '';
    expect(reqs).toMatch(/An intervals\.icu account\s*Required/);
    const accounts = [...body.querySelectorAll('#faq details')].find((d) => /accounts/.test(d.textContent ?? ''));
    expect(accounts?.textContent).toMatch(/An intervals\.icu account is required/);
    expect(html).not.toMatch(/no account/i);
  });

  it('links the developers page, evolution page and change log from the footer', () => {
    const hrefs = [...body.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
    for (const href of ['/virtualrow/developers.html', '/virtualrow/evolution.html', '/virtualrow/changelog.html']) {
      expect(hrefs).toContain(href);
    }
  });

  it('has Open Graph and Twitter card meta with a social image (FR6)', () => {
    for (const meta of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card', 'twitter:image']) {
      expect(head, meta).toMatch(new RegExp(`(property|name)="${meta}" content="[^"]+"`));
    }
  });

  it('loads no third-party fonts, scripts or trackers (FR6)', () => {
    expect(head + html).not.toMatch(/<script\b[^>]*src=/);
    expect(head + html).not.toMatch(/googletagmanager|google-analytics|fonts\.googleapis/);
  });

  it('sends old #tech and #screenshots links to their new homes (AC2)', () => {
    expect(html).toContain("location.replace('/virtualrow/developers.html#tech')");
    expect(html).toContain("location.replace('#gallery')");
  });

  describe('facts come from the code, not the copy (AC5)', () => {
    const catalogue = JSON.parse(read('public/assets/rownative/rownative-index.json')) as { country?: string }[];
    const content = read('docs/site/content.json');
    const facts = siteFacts(catalogue);

    it('quotes the catalogue size from rownative-index.json', () => {
      expect(html).toContain(`${catalogue.length} real courses`);
      expect(content).not.toContain(`${catalogue.length} real`);
    });

    it('quotes the quality tiers from KNOWN_TIERS', () => {
      expect(html).toContain(`one of ${KNOWN_TIERS.length} tiers (${KNOWN_TIERS.join(', ')})`);
    });

    it('names the demo route and its length from demoRouteCoordinates.ts', () => {
      expect(DEMO_ROUTE_NAME.startsWith(facts.demoRouteName)).toBe(true);
      expect(html).toContain(`${facts.demoRouteName} demo (${(DEMO_ROUTE_RN_DISTANCE_M / 1000).toFixed(1)} km)`);
      expect(content).not.toMatch(/\d\.\d km/);
    });
  });

  describe('add your own route (FR3 / AC3)', () => {
    const section = body.querySelector('#your-routes');
    const text = section?.textContent ?? '';
    const hrefs = [...(section?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));

    it('covers importing an existing course and submitting a new one', () => {
      expect(text).toContain('Row a course that already exists');
      expect(text).toContain("Create a course that isn't there yet");
      expect(text).toContain('rownativeCourseId=');
      expect(text).toContain('provisional');
      expect(read('src/lib/ui/deepLink.svelte.ts')).toContain('rownativeCourseId');
    });

    it('links rownative.icu, its submit and import pages, the courses repo and ODbL', () => {
      for (const href of [
        'https://rownative.icu',
        'https://rownative.icu/submit',
        'https://rownative.icu/import',
        'https://github.com/rownative/courses',
        'https://opendatacommons.org/licenses/odbl/1-0/',
      ]) {
        expect(hrefs).toContain(href);
      }
    });
  });

  describe('pictures (FR6 / AC7)', () => {
    const imgs = [...body.querySelectorAll('img[src]')];

    it('shows committed files with alt text at their true size', () => {
      expect(imgs.length).toBeGreaterThan(3);
      for (const img of imgs) {
        const src = img.getAttribute('src') ?? '';
        expect(existsSync(docsFile(src)), src).toBe(true);
        expect((img.getAttribute('alt') ?? '').length, src).toBeGreaterThan(10);
        const size = pngSize(readFileSync(docsFile(src)));
        expect([Number(img.getAttribute('width')), Number(img.getAttribute('height'))], src).toEqual([
          size.width,
          size.height,
        ]);
      }
    });

    it('lazy-loads everything below the hero', () => {
      expect(imgs[0]?.getAttribute('loading')).toBe('eager');
      for (const img of imgs.slice(1)) expect(img.getAttribute('loading')).toBe('lazy');
    });

    it('names WebP derivatives the deploy makes for every gallery shot', () => {
      for (const source of body.querySelectorAll('source[type="image/webp"]')) {
        const entries = (source.getAttribute('srcset') ?? '').split(',').map((e) => e.trim());
        expect(entries).toHaveLength(DERIVATIVE_WIDTHS.length);
        for (const e of entries) expect(e).toMatch(/^\/virtualrow\/site\/img\/[\w-]+-\d+\.webp \d+w$/);
      }
    });

    it('shows only shots the marketing pipeline regenerates on deploy (#648)', () => {
      const regenerated = MARKETING_SHOTS.map((s) => s.file);
      for (const shot of [data.hero, ...data.gallery]) {
        expect(regenerated, shot.file).toContain(shot.file.replace(/-canvas\.png$/, '.png'));
      }
    });
  });
});

describe('developers page (#1258 FR2 / AC2)', () => {
  const { body } = page(Developers, loadDevelopers());
  const hrefs = [...body.querySelectorAll('a')].map((a) => a.getAttribute('href'));

  it('keeps every engineering doc link the old landing page carried', () => {
    for (const doc of ['docs/architecture.md', 'docs/rendering.md', 'docs/deploy.md', 'docs/observability.md', 'agents.md', 'docs/d1.md', 'README.md']) {
      expect(hrefs).toContain(`https://github.com/maximum-trainer/virtualrow/blob/main/${doc}`);
    }
  });

  it('keeps the tech stack at #tech', () => {
    expect(body.querySelector('#tech')?.textContent).toContain('WebGPU + WGSL');
  });
});

describe('"How VirtualRow grew" (#1257)', () => {
  const data = loadEvolution();
  const { body } = page(Evolution, data);

  it('shows the prologue and five eras, in order, each with screenshots (AC1, D1-a)', () => {
    const ids = [...body.querySelectorAll('article.era')].map((a) => a.id);
    expect(ids).toEqual(['prologue', 'poc', 'september', 'october', 'november', 'now']);
    for (const era of body.querySelectorAll('article.era')) {
      expect(era.querySelectorAll('img').length, era.id).toBeGreaterThan(0);
      const n = era.querySelectorAll('ul.feat li').length;
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
    }
  });

  it('opens with a then-and-now strip that enlarges on click (FR3)', () => {
    expect(body.querySelectorAll('#compare [data-full-image]')).toHaveLength(4);
    expect(body.querySelector('#modal')).not.toBeNull();
  });

  it('serves every image from docs/evolution/, named YYYY-MM-<what>.png, ≤ 300 KB, with alt text (AC3 / FR4)', () => {
    for (const img of body.querySelectorAll('img[src]')) {
      const src = img.getAttribute('src') ?? '';
      expect(src).toMatch(/^\/virtualrow\/evolution\/\d{4}-\d{2}-[a-z0-9-]+\.png$/);
      expect(statSync(docsFile(src)).size).toBeLessThanOrEqual(300 * 1024);
      expect((img.getAttribute('alt') ?? '').length).toBeGreaterThan(10);
    }
  });

  it('links issues with well-formed GitHub URLs (FR6)', () => {
    const links = [...body.querySelectorAll('.refs a')].map((a) => a.getAttribute('href') ?? '');
    expect(links.length).toBeGreaterThan(10);
    for (const href of links) expect(href).toMatch(/^https:\/\/github\.com\/maximum-trainer\/virtualrow\/issues\/\d+$/);
  });

  it('stacks to one column under 600 px (FR5)', () => {
    expect(read('src/lib/site/site.css')).toMatch(/@media \(max-width:600px\)\{[^@]*\.era\{grid-template-columns:1fr/);
  });

  it('is linked from the landing nav and the change log header (AC2)', () => {
    const { body: landing } = page(Landing, loadLanding());
    expect([...landing.querySelectorAll('header.top a')].map((a) => a.getAttribute('href'))).toContain(
      '/virtualrow/evolution.html',
    );
    expect(read('scripts/build-changelog.mjs')).toContain('href="/virtualrow/evolution.html"');
  });

  it('reads its eras from docs/evolution/milestones.json (D2-a)', () => {
    expect(data.eras.map((e) => e.id)).toEqual(
      (JSON.parse(read('docs/evolution/milestones.json')) as { eras: { id: string }[] }).eras.map((e) => e.id),
    );
  });
});
