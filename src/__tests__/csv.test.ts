/**
 * #1147 FR3 — RFC 4180 quoting for the workout CSV export.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { csvField, csvRecord, csvDocument, parseCsv } from '../lib/domain/csv';

describe('csv (#1147 FR3)', () => {
  it('leaves plain fields alone', () => {
    expect(csvField('Henley')).toBe('Henley');
    expect(csvField(118.5)).toBe('118.5');
    expect(csvField(undefined)).toBe('');
    expect(csvField(null)).toBe('');
  });

  it('quotes a comma, a quote and a line break', () => {
    expect(csvField('Henley, Temple Island')).toBe('"Henley, Temple Island"');
    expect(csvField('The "Tideway"')).toBe('"The ""Tideway"""');
    expect(csvField('a\nb')).toBe('"a\nb"');
    expect(csvField('a\r\nb')).toBe('"a\r\nb"');
  });

  it('parses a quoted record back', () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3')).toEqual([
      ['a', 'b, c', 'd "e"'],
      ['1', '2', '3'],
    ]);
  });

  it('law: parseCsv(csvDocument(records)) === records for any strings', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.string(), { minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 5 }),
        (records) => {
          // A lone empty field is an empty line, which RFC 4180 can't tell
          // from no record at all; give such rows a second field.
          const safe = records.map((r) => (r.length === 1 && r[0] === '' ? ['', ''] : r));
          expect(parseCsv(csvDocument(safe))).toEqual(safe);
        },
      ),
    );
  });

  it('law: a record keeps its field count whatever the fields hold', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 2, maxLength: 8 }), (fields) => {
        expect(parseCsv(csvRecord(fields))[0]).toHaveLength(fields.length);
      }),
    );
  });
});
