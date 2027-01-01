// The small-functions ratchet: functions longer than the limit may only
// shrink, and a new one may not appear.
import { describe, expect, it } from 'vitest';
import { checkFunctionLengths, measureFunctions } from '../functionLength.mjs';

const body = (lines) => Array.from({ length: lines }, (_, i) => `  const v${i} = ${i};`).join('\n');

describe('measureFunctions', () => {
  it('names declarations, arrows, methods and nested functions, counting their lines', () => {
    const src = [
      `export function outer() {`,
      body(3),
      `  const inner = () => {`,
      body(2),
      `  };`,
      `  return inner;`,
      `}`,
      `class Room {`,
      `  step() {`,
      `    return [1].map((x) => {`,
      `      return x;`,
      `    });`,
      `  }`,
      `}`,
    ].join('\n');
    const found = measureFunctions(src, 'a.ts');
    expect(found).toEqual([
      { key: 'a.ts::outer', lines: 10 },
      { key: 'a.ts::outer/inner', lines: 4 },
      { key: 'a.ts::Room.step', lines: 5 },
      { key: 'a.ts::Room.step/<anon>', lines: 3 },
    ]);
  });

  it('tells apart two anonymous functions in one scope by their order', () => {
    const src = `const f = () => {\n  [1].map(() => 1);\n  [2].map(() => 2);\n};`;
    expect(measureFunctions(src, 'b.ts').map((m) => m.key)).toEqual(['b.ts::f', 'b.ts::f/<anon>', 'b.ts::f/<anon>#2']);
  });
});

describe('checkFunctionLengths', () => {
  const measured = [
    { key: 'a.ts::long', lines: 80 },
    { key: 'a.ts::short', lines: 10 },
  ];

  it('passes when every long function is listed at its length', () => {
    expect(checkFunctionLengths(measured, { limit: 60, functions: { 'a.ts::long': 80 } })).toEqual([]);
  });

  it('fails a new long function', () => {
    expect(checkFunctionLengths(measured, { limit: 60, functions: {} })).toEqual([
      'a.ts::long is 80 lines (limit 60): split it into smaller functions',
    ]);
  });

  it('fails a listed function that grew', () => {
    expect(checkFunctionLengths(measured, { limit: 60, functions: { 'a.ts::long': 75 } })).toEqual([
      'a.ts::long grew from 75 to 80 lines: split it rather than add to it',
    ]);
  });

  it('asks to lower an entry that shrank and drop one that is short or gone', () => {
    const problems = checkFunctionLengths(
      [{ key: 'a.ts::long', lines: 70 }, { key: 'a.ts::fixed', lines: 30 }],
      { limit: 60, functions: { 'a.ts::long': 80, 'a.ts::fixed': 90, 'a.ts::gone': 100 } },
    );
    expect(problems).toEqual([
      'a.ts::long shrank from 80 to 70 lines: lower its entry (npm run ratchet:functions -- --write)',
      'a.ts::fixed is within the limit now: drop its entry (npm run ratchet:functions -- --write)',
      'a.ts::gone no longer exists: drop its entry (npm run ratchet:functions -- --write)',
    ]);
  });
});

describe('tightened', () => {
  it('lowers and drops entries but never raises or adds one', async () => {
    const { tightened } = await import('../functionLength.mjs');
    const measured = [
      { key: 'a.ts::lower', lines: 70 },
      { key: 'a.ts::grew', lines: 99 },
      { key: 'a.ts::fixed', lines: 20 },
      { key: 'a.ts::new', lines: 90 },
    ];
    const ratchet = { _doc: ['kept'], limit: 60, functions: { 'a.ts::lower': 80, 'a.ts::grew': 90, 'a.ts::fixed': 75, 'a.ts::gone': 65 } };
    expect(tightened(measured, ratchet)).toEqual({ _doc: ['kept'], limit: 60, functions: { 'a.ts::lower': 70, 'a.ts::grew': 90 } });
  });
});
