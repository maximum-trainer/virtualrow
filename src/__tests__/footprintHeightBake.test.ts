// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BAKE_DEFAULT_HEIGHT_M, footprintHeightM as bakeHeightM } from '../../scripts/footprintHeight';
import { DEFAULT_HEIGHT_M, footprintHeightM as sceneHeightM } from '../lib/scenery/builtFormPlan';
import type { BuiltFootprint } from '../lib/types/landscape';

const footprint = (kind: string, heightM?: number): BuiltFootprint => ({ kind, points: [], ...(heightM === undefined ? {} : { heightM }) });

describe('the bake measures a building as high as the scene draws it', () => {
  it('holds the same default height for every kind the scene knows, and no other', () => {
    expect(BAKE_DEFAULT_HEIGHT_M).toEqual(DEFAULT_HEIGHT_M);
  });

  it('law: agrees with the scene for every kind, known or not, with a mapped height or without', () => {
    const kinds = fc.oneof(fc.constantFrom(...Object.keys(DEFAULT_HEIGHT_M)), fc.string());
    fc.assert(
      fc.property(kinds, fc.option(fc.double({ min: 0.5, max: 300, noNaN: true }), { nil: undefined }), (kind, heightM) => {
        expect(bakeHeightM(footprint(kind, heightM))).toBe(sceneHeightM(footprint(kind, heightM)));
      }),
    );
  });
});
