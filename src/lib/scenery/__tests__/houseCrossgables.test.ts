// `house-crossgables` — the three-storey block with a street-facing cross-gable.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CROSS_BASES, CROSS_SHARE, crossGableId } from '../houseCrossgables';

describe('crossGableId', () => {
  it('gives about its share of each base a cross-gable, stably per building', () => {
    for (const base of CROSS_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => crossGableId(base, id));
      expect(ids.filter((v) => v === `${base}-cross`).length / 4000).toBeCloseTo(CROSS_SHARE, 1);
      expect(Array.from({ length: 4000 }, (_, id) => crossGableId(base, id))).toEqual(ids);
    }
  });

  it('raises a cross gable on the hipped three-storey house too (a Zwerchhaus on a hipped roof)', () => {
    expect([...CROSS_BASES].sort()).toEqual(['d-osm-residential-medium', 'd-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);
  });

  it('leaves an oriel, flat-roofed or other model as it is', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-flat', 'd-osm-residential-large'), fc.nat(), (base, id) => crossGableId(base, id) === base),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of CROSS_BASES) expect(manifest.models[`${base}-cross`]).toBeDefined();
  });
});
