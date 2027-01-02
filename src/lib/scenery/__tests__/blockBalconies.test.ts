// `block-balconies` — the flat seven-storey block with balcony stacks.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BALCONY_BASES, BALCONY_SHARE, balconyId } from '../blockBalconies';

describe('balconyId', () => {
  it('gives about its share of the flat blocks balconies, stably per building', () => {
    for (const base of BALCONY_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => balconyId(base, id));
      expect(ids.filter((v) => v === `${base}-balconies`).length / 4000).toBeCloseTo(BALCONY_SHARE, 1);
    }
  });

  it('leaves a set-back, pitched or other model as it is', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large-setback', 'd-osm-residential-large-hip', 'd-osm-apartments-large'), fc.nat(), (base, id) => balconyId(base, id) === base),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of BALCONY_BASES) expect(manifest.models[`${base}-balconies`]).toBeDefined();
  });
});
