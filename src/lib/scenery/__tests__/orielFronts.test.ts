// `oriel-fronts` — the three-storey block with bay windows up its front.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ORIEL_BASES, ORIEL_SHARE, orielVariantId } from '../orielFronts';

describe('orielVariantId', () => {
  it('gives about its share of the gabled and mansard blocks bay windows, stably per building', () => {
    for (const base of ORIEL_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => orielVariantId(base, id));
      expect(ids.filter((v) => v === `${base}-oriel`).length / 4000).toBeCloseTo(ORIEL_SHARE, 1);
      expect(ids.every((v) => v === base || v === `${base}-oriel`)).toBe(true);
    }
    fc.assert(fc.property(fc.nat(), (id) => orielVariantId('d-osm-residential-medium-gable', id) === orielVariantId('d-osm-residential-medium-gable', id)));
  });

  it('bays the hipped three-storey house too', () => {
    expect([...ORIEL_BASES].sort()).toEqual(['d-osm-residential-medium', 'd-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);
  });

  it('leaves every other model as it is', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-medium-balconies', 'd-osm-residential-medium-flat', 'd-osm-house-small', 'd-osm-commercial-small'), fc.nat(), (base, id) => orielVariantId(base, id) === base),
    );
  });

  it('names models the kit and the facade set ship', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of ORIEL_BASES) expect(manifest.models[`${base}-oriel`]).toBeDefined();
  });
});
