/**
 * #1764 Phase 7 — the website reads engine facts from
 * `@virtualrow/domain/siteFacts.generated`. The file must match the engine's
 * live tables; when this fails, run `npm run site-facts` and commit the file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { siteFactsSource } from '../lib/renderer/engine/siteFactsSource';
import { KNOWN_TIERS as ENGINE_TIERS } from '../lib/renderer/engine/shadowConfig';
import { tierFeatures } from '../lib/renderer/engine/tierFeatures';
import { KNOWN_TIERS, TIER_FEATURES } from '../lib/domain/siteFacts.generated';

describe('#1764 Phase 7 site facts in @virtualrow/domain', () => {
  it('is up to date with the engine (run npm run site-facts)', () => {
    // `npm run site-facts` sets SITE_FACTS_WRITE=1 to rewrite the file.
    if (process.env['SITE_FACTS_WRITE'] === '1') writeFileSync('src/lib/domain/siteFacts.generated.ts', siteFactsSource());
    expect(readFileSync('src/lib/domain/siteFacts.generated.ts', 'utf8')).toBe(siteFactsSource());
  });

  it('lists every tier with the features the engine draws at it', () => {
    expect(KNOWN_TIERS).toEqual([...ENGINE_TIERS]);
    for (const tier of ENGINE_TIERS) expect(TIER_FEATURES[tier]).toEqual(tierFeatures(tier));
  });
});
