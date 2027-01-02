// `block-ribbons` — the flat seven-storey block with ribbon windows.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RIBBON_BASES, RIBBON_SHARE, ribbonId } from '../blockRibbons';

describe('ribbonId', () => {
  it('gives about its share of the flat blocks ribbon windows, stably per building', () => {
    for (const base of RIBBON_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => ribbonId(base, id));
      expect(ids.filter((v) => v === `${base}-ribbons`).length / 4000).toBeCloseTo(RIBBON_SHARE, 1);
    }
  });

  it('leaves a set-back, balcony, pitched or other model as it is', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large-setback', 'd-osm-residential-large-balconies', 'd-osm-residential-large-hip', 'd-osm-apartments-large'), fc.nat(), (base, id) => ribbonId(base, id) === base),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of RIBBON_BASES) expect(manifest.models[`${base}-ribbons`]).toBeDefined();
  });
});
