// `regional-roofs` — the commonest kit homes under their region's roof forms.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REGIONAL_ROOF_WEIGHTS, ROOF_FORMS, ROOF_VARIANT_BASES, roofFormFor, roofVariantId, roofedTerraceId } from '../regionalRoofs';
import { existsSync } from 'node:fs';
import { TREE_CLIMATES } from '../treeClimate';

const share = (climate: Parameters<typeof roofFormFor>[0], form: string) =>
  Array.from({ length: 4000 }, (_, id) => roofFormFor(climate, id)).filter((f) => f === form).length / 4000;

describe('roofFormFor', () => {
  it('follows each climate\'s weights', () => {
    expect(share('mediterranean', 'low')).toBeCloseTo(6 / 8, 1);
    expect(share('continental', 'steep')).toBeCloseTo(4 / 9, 1);
    expect(share('australia', 'hip')).toBeCloseTo(5 / 11, 1);
    expect(share('mediterranean', 'gambrel')).toBe(0);
    expect(share('australia', 'veranda')).toBeCloseTo(4 / 11, 1);
    expect(share('oceanic', 'veranda')).toBe(0);
  });

  it('only picks forms its climate names, for every climate, and is stable per building', () => {
    fc.assert(
      fc.property(fc.constantFrom(...TREE_CLIMATES), fc.integer({ min: 0, max: 2 ** 31 }), (climate, id) => {
        const f = roofFormFor(climate, id);
        expect((REGIONAL_ROOF_WEIGHTS[climate][f] ?? 0) > 0).toBe(true);
        expect(roofFormFor(climate, id)).toBe(f);
      }),
    );
  });

  it('takes a tagged roof:shape', () => {
    expect(roofFormFor('mediterranean', 1, 'gabled')).toBe('gable');
    expect(roofFormFor('oceanic', 1, 'hipped')).toBe('hip');
    expect(roofFormFor('oceanic', 1, 'Gambrel')).toBe('gambrel');
    expect(['gable', 'hip', 'steep', 'gambrel']).toContain(roofFormFor('oceanic', 1, 'skillion'));
  });
});

describe('roofVariantId', () => {
  it('names a variant only for the homes that have them, and every one is in the kit', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of ROOF_VARIANT_BASES) {
      for (const form of ROOF_FORMS) expect(manifest.models[roofVariantId(base, form)]).toBeDefined();
    }
    expect(roofVariantId('d-osm-house-small', 'gable')).toBe('d-osm-house-small');
    expect(roofVariantId('d-osm-church-small', 'hip')).toBe('d-osm-church-small');
  });

  it('gives the three-storey block a flat roof where homes are low, a mansard where they are steep', () => {
    expect(roofVariantId('d-osm-residential-medium', 'low')).toBe('d-osm-residential-medium-flat');
    expect(roofVariantId('d-osm-residential-medium', 'steep')).toBe('d-osm-residential-medium-mansard');
    expect(roofVariantId('d-osm-residential-medium', 'gambrel')).toBe('d-osm-residential-medium-mansard');
    expect(roofVariantId('d-osm-residential-medium', 'gable')).toBe('d-osm-residential-medium-gable');
    expect(roofVariantId('d-osm-residential-medium', 'hip')).toBe('d-osm-residential-medium');
  });
});

describe('roofedTerraceId', () => {
  it('names a row under each form, and the terrace folder ships every one', () => {
    for (const base of ['d-osm-house-small', 'd-osm-residential-small']) {
      for (const [count, rows] of [[2, 1], [3, 1], [1, 2], [2, 2], [3, 2]] as const) {
        for (const form of ROOF_FORMS) {
          const id = roofedTerraceId(base, count, rows, form);
          expect(existsSync(join(process.cwd(), 'public/assets/buildings/terraces', `${id}.glb`))).toBe(true);
        }
      }
    }
    expect(roofedTerraceId('d-osm-house-small', 2, 2, 'gable')).toBe('d-osm-house-small-x2-d2');
    expect(roofedTerraceId('d-osm-house-small', 3, 1, 'low')).toBe('d-osm-house-small-x3-low');
    // A row has no veranda: one porch down a whole terrace is not a row of homes.
    expect(roofedTerraceId('d-osm-house-small', 3, 1, 'veranda')).toBe('d-osm-house-small-x3-hip');
    expect(roofVariantId('d-osm-residential-small', 'veranda')).toBe('d-osm-residential-small-veranda');
    expect(roofedTerraceId('d-osm-apartments-small', 2, 1, 'hip')).toBe('d-osm-apartments-small-x2');
    expect(roofedTerraceId('d-osm-house-small', 1, 1, 'hip')).toBe('d-osm-house-small-hip');
  });
});

// Each roof form is another model (and its terraces): on Cambridge's phone
// shot the full mix cost 0.18 ms. A tier caps the forms a route uses.
describe('roofFormFor with a cap on forms', () => {
  it('keeps to the climate\'s most-weighted forms, tagged roofs included', () => {
    for (const climate of TREE_CLIMATES) {
      const top = ROOF_FORMS.map((f) => [f, REGIONAL_ROOF_WEIGHTS[climate][f] ?? 0] as const)
        .filter(([, w]) => w > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([f]) => f);
      for (let id = 0; id < 300; id += 1) {
        expect(top).toContain(roofFormFor(climate, id, undefined, 2));
        expect(top).toContain(roofFormFor(climate, id, id % 2 ? 'gambrel' : 'pyramidal', 2));
      }
    }
  });

  it('uses both kept forms, and is the uncapped pick without a cap', () => {
    const seen = new Set(Array.from({ length: 300 }, (_, id) => roofFormFor('oceanic', id, undefined, 2)));
    expect(seen.size).toBe(2);
    for (let id = 0; id < 100; id += 1) expect(roofFormFor('na-south', id, undefined, 99)).toBe(roofFormFor('na-south', id));
  });
});
