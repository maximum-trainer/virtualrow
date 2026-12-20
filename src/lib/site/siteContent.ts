/**
 * The marketing site's content model (#1258 D1-b, #1257).
 *
 * The site is three prerendered SvelteKit routes under `src/routes/(site)/`,
 * built with the app and published at the Pages root by the deploy. Copy
 * lives in `docs/site/content.json` and `docs/evolution/milestones.json`;
 * facts the code owns are filled into `{placeholders}` here, from the code
 * itself, so the page cannot drift from the app (#1258 FR4 / AC5).
 *
 * Pure and framework-free: the route's server load does the file reading.
 */
import { KNOWN_TIERS } from '../renderer/engine/shadowConfig';
import { DEMO_ROUTE_NAME, DEMO_ROUTE_RN_DISTANCE_M } from '../../data/demoRouteCoordinates';
import { HEAD_START_INTERVAL_S, MAX_HEAD_ENTRIES, MAX_LANES } from '../domain/race';

/** Where the site is published: the Pages root, one level above the app. */
export const SITE_ROOT = '/virtualrow/';

export interface CatalogueEntry {
  readonly country?: string;
}

export interface SiteFacts {
  readonly tiers: readonly string[];
  readonly demoRouteName: string;
  readonly demoRouteFullName: string;
  readonly demoRouteKm: string;
  readonly courseCount: number;
  readonly courseCountries: number;
  /** #1444 FR2 — the racing numbers the copy quotes, from race.ts. */
  readonly maxLanes: number;
  readonly maxHeadEntries: number;
  readonly headGapS: number;
}

/** Read the facts the copy quotes from the code and the rownative index. */
export function siteFacts(catalogue: readonly CatalogueEntry[]): SiteFacts {
  const countries = new Set(catalogue.map((c) => c.country).filter((c): c is string => !!c));
  return {
    tiers: [...KNOWN_TIERS],
    // "Charles River - DeWolfe to Soldiers Field Rev F" → "Charles River":
    // the rownative name before its section qualifier.
    demoRouteName: (DEMO_ROUTE_NAME.split(' - ')[0] ?? DEMO_ROUTE_NAME).trim(),
    demoRouteFullName: DEMO_ROUTE_NAME,
    demoRouteKm: (DEMO_ROUTE_RN_DISTANCE_M / 1000).toFixed(1),
    courseCount: catalogue.length,
    courseCountries: countries.size,
    maxLanes: MAX_LANES,
    maxHeadEntries: MAX_HEAD_ENTRIES,
    headGapS: HEAD_START_INTERVAL_S,
  };
}

/** The `{name}` → text map the copy is filled from. */
export function placeholderValues(facts: SiteFacts): Readonly<Record<string, string>> {
  return {
    demoRouteName: facts.demoRouteName,
    demoRouteKm: facts.demoRouteKm,
    courseCount: String(facts.courseCount),
    courseCountries: String(facts.courseCountries),
    tierCount: String(facts.tiers.length),
    tierList: facts.tiers.join(', '),
    maxLanes: String(facts.maxLanes),
    maxHeadEntries: String(facts.maxHeadEntries),
    headGapS: String(facts.headGapS),
  };
}

/** Fill `{name}` placeholders; an unknown one fails the build rather than shipping as text. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{([a-zA-Z]+)\}/g, (whole, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`site: unknown placeholder ${whole}`);
    return value;
  });
}

/** Deep-fill every string of a content tree (the `$comment` keys excepted). */
export function fillAll<T>(node: T, values: Readonly<Record<string, string>>): T {
  if (typeof node === 'string') return fill(node, values) as T;
  if (Array.isArray(node)) return node.map((n: unknown) => fillAll(n, values)) as T;
  if (node !== null && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = k === '$comment' ? v : fillAll(v, values);
    }
    return out as T;
  }
  return node;
}

/** Content strings hold a little inline HTML; give its external links `rel`. */
export function inlineHtml(s: string): string {
  return s.replace(/<a href="(https?:\/\/[^"]+)">/g, '<a href="$1" rel="noopener noreferrer">');
}

export const isExternal = (href: string): boolean => /^https?:\/\//.test(href);

/** Width and height from a PNG's IHDR, without decoding it. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) throw new Error('site: not a PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Widths of the WebP derivatives the deploy makes for every gallery shot. */
export const DERIVATIVE_WIDTHS = [640, 1280] as const;

/** `site/img/<name>-<w>.webp` srcset for a docs-root PNG. */
export function webpSrcset(file: string): string {
  const base = file.replace(/^.*\//, '').replace(/\.png$/, '');
  return DERIVATIVE_WIDTHS.map((w) => `${SITE_ROOT}site/img/${base}-${w}.webp ${w}w`).join(', ');
}

// ─── Content shapes ───────────────────────────────────────────────────────

export interface Link {
  readonly href: string;
  readonly label: string;
}
/**
 * #1444 FR7 — the code a racing claim describes, as `path#text`: the file
 * (from the repository root) must exist and contain the text, or the content
 * test fails. The page never renders it.
 */
export type BackedBy = readonly string[];

export interface Shot {
  readonly file: string;
  readonly alt: string;
  readonly caption?: string;
  readonly label?: string;
}
/** A shot with its pixel size, resolved by the server load. */
export type SizedShot = Shot & { readonly width: number; readonly height: number };

export interface SiteContent {
  readonly site: {
    readonly title: string;
    readonly description: string;
    readonly socialImage: string;
    readonly socialImageAlt: string;
    readonly canonical: string;
    readonly repoUrl: string;
    /**
     * #1395 FR3 — the one place the "Buy me a coffee" page is named. The footer
     * (every page) and the landing CTA render it as a plain link, new tab, no
     * third-party script (FR4).
     */
    readonly supportUrl: string;
    readonly supportLabel: string;
  };
  readonly nav: readonly Link[];
  readonly hero: {
    readonly badge: string;
    readonly headline: string;
    readonly sub: string;
    readonly primary: Link;
    readonly secondary: Link;
    readonly note: string;
    readonly image: string;
    readonly imageAlt: string;
  };
  readonly features: {
    readonly label: string;
    readonly title: string;
    readonly intro: string;
    readonly cards: readonly { icon: string; title: string; body: string; tag?: string; backedBy?: BackedBy }[];
  };
  readonly how: { readonly label: string; readonly title: string; readonly steps: readonly { title: string; body: string }[] };
  /** #1444 FR2 — how a race works, in steps. */
  readonly race: {
    readonly label: string;
    readonly title: string;
    readonly intro: string;
    readonly steps: readonly { title: string; body: string; backedBy: BackedBy }[];
  };
  readonly routes: {
    readonly label: string;
    readonly title: string;
    readonly intro: string;
    readonly paths: readonly { title: string; steps: readonly string[] }[];
    readonly credit: string;
  };
  readonly gallery: { readonly label: string; readonly title: string; readonly intro: string; readonly shots: readonly Shot[] };
  readonly faq: {
    readonly label: string;
    readonly title: string;
    readonly requirements: { readonly title: string; readonly items: readonly { title: string; body: string }[] };
    readonly items: readonly { q: string; a: string; backedBy?: BackedBy }[];
  };
  readonly cta: { readonly title: string; readonly body: string; readonly primary: Link; readonly secondary: Link };
  readonly footer: { readonly links: readonly Link[] };
  readonly developers: {
    readonly title: string;
    readonly description: string;
    readonly intro: string;
    readonly stackTitle: string;
    readonly stackBody: string;
    readonly stack: readonly string[];
    readonly docsTitle: string;
    readonly docsBody: string;
    readonly docs: readonly { href: string; title: string; body: string }[];
  };
}

export interface Era {
  readonly id: string;
  readonly name: string;
  readonly dates: string;
  readonly headline: string;
  readonly features: readonly string[];
  readonly links: readonly number[];
  readonly shots: readonly Shot[];
}

export interface Milestones {
  readonly title: string;
  readonly description: string;
  readonly intro: string;
  readonly compare: { readonly title: string; readonly shots: readonly Shot[] };
  readonly eras: readonly Era[];
}
