// `masonry-commercial` — the commercial block in masonry with punched windows.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MASONRY_COMMERCIAL_BASES, MASONRY_COMMERCIAL_SHARE, MASONRY_MEDIUM_SHARE, masonryCommercialId } from '../masonryCommercial';

describe('masonryCommercialId', () => {
  it('builds about its share of the commercial blocks in masonry, stably per building', () => {
    for (const base of MASONRY_COMMERCIAL_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => masonryCommercialId(base, id));
      expect(ids.filter((v) => v === `${base}-masonry`).length / 4000).toBeCloseTo(base === 'd-osm-commercial-medium' ? MASONRY_MEDIUM_SHARE : MASONRY_COMMERCIAL_SHARE, 1);
      expect(ids.every((v) => v === base || v === `${base}-masonry`)).toBe(true);
    }
  });

  it('leaves every other model as it is', () => {
    fc.assert(fc.property(fc.constantFrom('d-osm-commercial-small', 'd-osm-apartments-large', 'd-osm-residential-medium'), fc.nat(), (base, id) => masonryCommercialId(base, id) === base));
  });

  it('builds the four- and the eight-storey commercial blocks in masonry', () => {
    expect([...MASONRY_COMMERCIAL_BASES].sort()).toEqual(['d-osm-commercial-large', 'd-osm-commercial-medium']);
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of MASONRY_COMMERCIAL_BASES) expect(manifest.models[`${base}-masonry`]).toBeDefined();
  });
});
