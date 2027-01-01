import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  ESTIMATE_MIN_WORK_METRES,
  isEligibleForEstimates,
  estimateDescriptionLines,
  activityDescription,
  activityFieldMap,
  activityFieldDefinition,
  definedFieldCodes,
  type ActivityEstimate,
} from '../lib/domain/activityEstimates';

/**
 * #1761 / #1762 shared step: which rows get a computed estimate (VO2max, FTP),
 * and how estimates reach intervals.icu (description lines + one field map).
 */

const vo2: ActivityEstimate = {
  field: 'VirtualRowVO2max',
  label: 'VO2max',
  value: 52.34,
  unit: 'ml/kg/min',
  decimals: 1,
  method: 'Concept2 formula',
};
const ftp: ActivityEstimate = {
  field: 'VirtualRowFTP',
  label: 'FTP',
  value: 231.6,
  unit: 'W',
  decimals: 0,
  method: '20 min best × 0.95',
};

describe('isEligibleForEstimates', () => {
  it('counts a 2,000 m row and refuses 1,999 m', () => {
    expect(ESTIMATE_MIN_WORK_METRES).toBe(2000);
    expect(isEligibleForEstimates({ distance: 2000, duration: 420 })).toBe(true);
    expect(isEligibleForEstimates({ distance: 1999, duration: 420 })).toBe(false);
  });

  it('excludes rest: 2 × 1,200 m with 600 m of rest paddling is 2,400 m of work', () => {
    const session = {
      distance: 3000,
      duration: 900,
      intervalBoundaries: [
        { time: 300, distance: 1200, intensity: 'active' as const },
        { time: 480, distance: 1800, intensity: 'rest' as const },
        { time: 780, distance: 3000, intensity: 'active' as const },
      ],
    };
    expect(isEligibleForEstimates(session)).toBe(true);
    expect(isEligibleForEstimates(session, 2500)).toBe(false);
  });

  it('is monotonic in distance for any threshold', () => {
    fc.assert(
      fc.property(fc.nat(50_000), fc.nat(50_000), fc.integer({ min: 1, max: 50_000 }), (a, b, min) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const eligible = (d: number) => isEligibleForEstimates({ distance: d, duration: 600 }, min);
        expect(!eligible(lo) || eligible(hi)).toBe(true);
      }),
    );
  });
});

describe('estimateDescriptionLines', () => {
  it('writes one "est." line per estimate, rounded to its decimals', () => {
    expect(estimateDescriptionLines([vo2, ftp])).toEqual([
      'VO2max (est., Concept2 formula): 52.3 ml/kg/min',
      'FTP (est., 20 min best × 0.95): 232 W',
    ]);
  });

  it('is empty for no estimates', () => {
    expect(estimateDescriptionLines([])).toEqual([]);
  });
});

describe('activityDescription', () => {
  it('keeps the base line first and adds each estimate below it', () => {
    expect(activityDescription('Rowed in VirtualRow on Charles.', [vo2])).toBe(
      'Rowed in VirtualRow on Charles.\nVO2max (est., Concept2 formula): 52.3 ml/kg/min',
    );
  });

  it('is the base line alone without estimates', () => {
    expect(activityDescription('Rowed.', [])).toBe('Rowed.');
  });
});

describe('activityFieldMap', () => {
  it('puts every estimate into one map, keyed by field code, rounded', () => {
    expect(activityFieldMap([vo2, ftp])).toEqual({ VirtualRowVO2max: 52.3, VirtualRowFTP: 232 });
  });

  it('drops non-finite values instead of sending NaN', () => {
    expect(activityFieldMap([{ ...vo2, value: Number.NaN }, ftp])).toEqual({ VirtualRowFTP: 232 });
  });
});

describe('activityFieldDefinition / definedFieldCodes', () => {
  it('defines a private numeric activity field named for the estimate', () => {
    expect(activityFieldDefinition(vo2)).toEqual({
      type: 'ACTIVITY_FIELD',
      visibility: 'PRIVATE',
      name: 'VO2max (est.)',
      description: 'VO2max estimated by VirtualRow from rows of 2 km or more (ml/kg/min).',
      content: {
        code: 'VirtualRowVO2max',
        name: 'VO2max (est.)',
        type: 'numeric',
        inline: true,
        units: 'ml/kg/min',
        suffix: 'ml/kg/min',
        number_format: '.1f',
      },
    });
  });

  it('reads the codes of existing activity fields only', () => {
    const items = [
      { type: 'ACTIVITY_FIELD', content: { code: 'VirtualRowFTP' } },
      { type: 'FITNESS_CHART', content: { code: 'VirtualRowVO2max' } },
      { type: 'ACTIVITY_FIELD', content: null },
      'junk',
    ];
    expect([...definedFieldCodes(items)]).toEqual(['VirtualRowFTP']);
    expect(definedFieldCodes({}).size).toBe(0);
  });
});
