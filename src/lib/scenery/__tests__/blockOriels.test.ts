// `block-oriels` — the pitched seven-storey block with bay windows up its front.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLOCK_ORIEL_BASES, BLOCK_ORIEL_SHARE, FLAT_ORIEL_SHARE, blockOrielId } from '../blockOriels';

describe('blockOrielId', () => {
  it('gives about its share of each base bay windows, stably per building', () => {
    for (const base of [...BLOCK_ORIEL_BASES].filter((b) => b !== 'd-osm-residential-large')) {
      const ids = Array.from({ length: 4000 }, (_, id) => blockOrielId(base, id));
      expect(ids.filter((v) => v === `${base}-oriel`).length / 4000).toBeCloseTo(BLOCK_ORIEL_SHARE, 1);
      expect(Array.from({ length: 4000 }, (_, id) => blockOrielId(base, id))).toEqual(ids);
    }
  });

  it('bays a quarter of the pitched blocks, so oriels, shops and turrets split them about evenly', () => {
    expect(BLOCK_ORIEL_SHARE).toBe(0.25);
  });

  it('bays the flat block only a fifth, so its setbacks, balconies and ribbons keep their turn', () => {
    const ids = Array.from({ length: 4000 }, (_, id) => blockOrielId('d-osm-residential-large', id));
    expect(FLAT_ORIEL_SHARE).toBe(0.2);
    expect(ids.filter((v) => v === 'd-osm-residential-large-oriel').length / 4000).toBeCloseTo(FLAT_ORIEL_SHARE, 1);
  });

  it('bays the flat seven-storey block too (Boston bow fronts)', () => {
    expect([...BLOCK_ORIEL_BASES].sort()).toEqual(['d-osm-residential-large', 'd-osm-residential-large-hip', 'd-osm-residential-large-mansard']);
  });

  it('leaves the flat block variants and the three-storey houses as they are', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('d-osm-residential-large-setback', 'd-osm-residential-large-balconies', 'd-osm-residential-medium-mansard', 'd-osm-residential-medium-gable'),
        fc.nat(),
        (base, id) => blockOrielId(base, id) === base,
      ),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of BLOCK_ORIEL_BASES) expect(manifest.models[`${base}-oriel`]).toBeDefined();
  });
});
