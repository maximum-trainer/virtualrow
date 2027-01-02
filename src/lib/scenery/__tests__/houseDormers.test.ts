// `house-dormers` — the three-storey hip or gable house with dormers on its street roof.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOUSE_DORMER_BASES, HOUSE_DORMER_SHARE, houseDormerId } from '../houseDormers';

describe('houseDormerId', () => {
  it('gives about its share of each base dormers, stably per building', () => {
    for (const base of HOUSE_DORMER_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => houseDormerId(base, id));
      expect(ids.filter((v) => v === `${base}-dormers`).length / 4000).toBeCloseTo(HOUSE_DORMER_SHARE, 1);
      expect(Array.from({ length: 4000 }, (_, id) => houseDormerId(base, id))).toEqual(ids);
    }
  });

  it('leaves the mansard, balconied, oriel and large models as they are', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('d-osm-residential-medium-mansard', 'd-osm-residential-medium-balconies', 'd-osm-residential-medium-gable-oriel', 'd-osm-residential-large-hip'),
        fc.nat(),
        (base, id) => houseDormerId(base, id) === base,
      ),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of HOUSE_DORMER_BASES) expect(manifest.models[`${base}-dormers`]).toBeDefined();
  });
});
