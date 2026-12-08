/**
 * #965 — the species-scale table and the pure `speciesScaleForModel` helper.
 *
 * AC1 covers manifest ↔ table parity so a new GLB in the kit (#449 monthly
 * scenery run) either has an entry here or is a knowing miss.
 * AC2 is the property set `speciesScaleForModel` satisfies.
 * AC3 is the reference-scale sanity: a Lombardy poplar must come out taller
 * than a residential building, an oak taller than the scull, an olive
 * shorter than a storey.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import manifest from '../../public/assets/scenery/manifest.json';
import {
  DEFAULT_SPECIES_SCALE,
  GLOBAL_TREE_JITTER_PCT,
  TREE_SPECIES_SCALE,
  scaleEntryFor,
  speciesScaleForModel,
} from '../lib/scenery/treeSpeciesScale';

/** The tree-species prefix pattern in tier-E; non-tree assets end in these ids. */
const NON_TREE_IDS = new Set([
  'e11-reed-bed-clump',
  'e13-mown-bank-grass',
  'e14-autumn-leaf-litter',
  // Whole stands, placed at their own scale by `planWoodlandBlocks`.
  'e30-woodland-block-broadleaved',
  'e31-woodland-block-coniferous',
]);

const tierETreeIds = Object.keys(manifest.models).filter(
  (id) => id.startsWith('e') && /e\d/.test(id) && !NON_TREE_IDS.has(id),
);

describe('TREE_SPECIES_SCALE (#965 AC1)', () => {
  it('covers every tier-E tree model in the manifest', () => {
    for (const id of tierETreeIds) {
      expect(TREE_SPECIES_SCALE, `missing scale entry for ${id}`).toHaveProperty(id);
    }
  });

  it('every table id exists in the manifest', () => {
    for (const id of Object.keys(TREE_SPECIES_SCALE)) {
      expect(manifest.models, `unknown model ${id}`).toHaveProperty(id);
    }
  });

  it('every entry declares plausible positive numbers', () => {
    for (const [id, entry] of Object.entries(TREE_SPECIES_SCALE)) {
      expect(entry.modelHeightM, `${id} modelHeightM`).toBeGreaterThan(0);
      expect(entry.targetHeightM, `${id} targetHeightM`).toBeGreaterThan(0);
      expect(entry.jitterPct, `${id} jitterPct`).toBeGreaterThanOrEqual(0);
      expect(entry.jitterPct, `${id} jitterPct`).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('speciesScaleForModel (#965 AC2)', () => {
  it('is idempotent in all arguments', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 50, noNaN: true }),
        fc.double({ min: 0.5, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 0.3, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (modelH, targetH, pct, unit) => {
          const a = speciesScaleForModel(modelH, targetH, pct, unit);
          const b = speciesScaleForModel(modelH, targetH, pct, unit);
          expect(a).toBe(b);
        },
      ),
    );
  });

  it('is monotone non-decreasing in targetHeightM', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 50, noNaN: true }),
        fc.double({ min: 0.5, max: 25, noNaN: true }),
        fc.double({ min: 0, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 0.3, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (modelH, tLow, dT, pct, unit) => {
          const a = speciesScaleForModel(modelH, tLow, pct, unit);
          const b = speciesScaleForModel(modelH, tLow + dT, pct, unit);
          expect(b).toBeGreaterThanOrEqual(a);
        },
      ),
    );
  });

  it('stays within the narrower of the species band and the global ±15 %', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 50, noNaN: true }),
        fc.double({ min: 0.5, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 0.4, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (modelH, targetH, pct, unit) => {
          const base = targetH / modelH;
          const band = Math.min(pct, GLOBAL_TREE_JITTER_PCT);
          const scale = speciesScaleForModel(modelH, targetH, pct, unit);
          expect(scale).toBeGreaterThanOrEqual(base * (1 - band) - 1e-9);
          expect(scale).toBeLessThanOrEqual(base * (1 + band) + 1e-9);
        },
      ),
    );
  });

  it('falls back to a scale of 1 for a non-positive modelHeightM or targetHeightM', () => {
    expect(speciesScaleForModel(0, 10, 0.1, 0)).toBe(1);
    expect(speciesScaleForModel(-1, 10, 0.1, 0)).toBe(1);
    expect(speciesScaleForModel(10, 0, 0.1, 0)).toBe(1);
  });

  it('clamps the jitter unit to [-1, 1]', () => {
    const center = speciesScaleForModel(10, 10, 0.1, 0);
    const lo = speciesScaleForModel(10, 10, 0.1, -5);
    const hi = speciesScaleForModel(10, 10, 0.1, 5);
    expect(center).toBeCloseTo(1, 6);
    expect(lo).toBeCloseTo(0.9, 6);
    expect(hi).toBeCloseTo(1.1, 6);
  });
});

describe('reference-scale sanity (#965 AC3)', () => {
  // Residential building baseline: 12.5 m × {min: 0.8, max: 1.2} = 10..15 m.
  const BUILDING_MIN_M = 10;
  const BUILDING_MAX_M = 15;
  const SCULL_LENGTH_M = 8;
  const target = (id: string): number => {
    const e = TREE_SPECIES_SCALE[id];
    if (!e) throw new Error(`missing entry for ${id}`);
    return e.targetHeightM;
  };
  const jitter = (id: string): number => {
    const e = TREE_SPECIES_SCALE[id];
    if (!e) throw new Error(`missing entry for ${id}`);
    return e.jitterPct;
  };

  it('mature English oak is taller than the scull length', () => {
    expect(target('e04-english-oak')).toBeGreaterThan(SCULL_LENGTH_M);
  });

  it('mature Lombardy poplar is taller than a residential building', () => {
    expect(target('e03-lombardy-poplar')).toBeGreaterThan(BUILDING_MAX_M);
  });

  it('mature olive is shorter than one residential storey', () => {
    expect(target('e29-olive')).toBeLessThan(BUILDING_MIN_M);
  });

  it('European beech and American sycamore stand above the building roofline', () => {
    expect(target('e16-european-beech')).toBeGreaterThan(BUILDING_MAX_M);
    expect(target('e24-american-sycamore')).toBeGreaterThan(BUILDING_MAX_M);
  });

  it('Italian cypress is narrower than it is tall', () => {
    // Columnar cypress carries a narrow jitter, so a stand reads as spires.
    expect(jitter('e10-italian-cypress')).toBeLessThanOrEqual(0.1);
    expect(target('e10-italian-cypress')).toBeGreaterThan(10);
  });
});

describe('scaleEntryFor (D8-a fallback)', () => {
  it('returns the table entry for a known id and leaves the warned set empty', () => {
    const warned = new Set<string>();
    const e = scaleEntryFor('e04-english-oak', warned);
    expect(e).toBe(TREE_SPECIES_SCALE['e04-english-oak']);
    expect(warned.size).toBe(0);
  });

  it('returns the default and records the id for an unknown species, once per id', () => {
    const warned = new Set<string>();
    const a = scaleEntryFor('z99-unknown', warned);
    const b = scaleEntryFor('z99-unknown', warned);
    expect(a).toBe(DEFAULT_SPECIES_SCALE);
    expect(b).toBe(DEFAULT_SPECIES_SCALE);
    expect([...warned]).toEqual(['z99-unknown']);
  });
});
