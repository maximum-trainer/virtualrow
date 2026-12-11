/**
 * Build-time data for the prerendered marketing routes (#1258 D1-b, #1257).
 * Runs only while SvelteKit prerenders (the routes set `csr = false`), so it
 * may read the repository: the copy, the rownative catalogue and the PNG
 * headers of every picture the pages show (width/height must match the file,
 * docsHeroDimensions.test.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  fillAll,
  placeholderValues,
  pngSize,
  siteFacts,
  type CatalogueEntry,
  type Milestones,
  type Shot,
  type SiteContent,
  type SiteFacts,
  type SizedShot,
} from './siteContent';

const repo = (...parts: string[]): string => join(process.cwd(), ...parts);
const json = <T>(...parts: string[]): T => JSON.parse(readFileSync(repo(...parts), 'utf8')) as T;

/** A docs-root picture with its real size. `file` is relative to `docs/`. */
export function sized(shot: Shot): SizedShot {
  return { ...shot, ...pngSize(readFileSync(repo('docs', shot.file))) };
}

export interface SiteData {
  readonly facts: SiteFacts;
  readonly content: SiteContent;
  readonly milestones: Milestones;
}

export function loadSiteData(): SiteData {
  const facts = siteFacts(json<CatalogueEntry[]>('public/assets/rownative/rownative-index.json'));
  const values = placeholderValues(facts);
  return {
    facts,
    content: fillAll(json<SiteContent>('docs/site/content.json'), values),
    milestones: fillAll(json<Milestones>('docs/evolution/milestones.json'), values),
  };
}
