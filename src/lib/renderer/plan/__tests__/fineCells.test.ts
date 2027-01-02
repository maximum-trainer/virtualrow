import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fineSquares, type FineCells } from '../fineCells';

const [PER, COLS] = [8, 6];
/** Flat land of 16 m cells; the cells of `rows` 1 to 3 and columns 1 to 3 are drawn finer. */
const field = { cell: 16, cols: COLS, rows: COLS, heights: new Float32Array(COLS * COLS).fill(5), tolerance: new Float32Array(COLS * COLS).fill(0.25) };
const cells = new Set([1, 2, 3].flatMap((r) => [1, 2, 3].map((c) => r * COLS + c)));
const squares = (offset: FineCells['offset'], over: Partial<FineCells> = {}) => fineSquares(field, { cells, per: PER, offset, ...over }, () => [0, 0]);
const inside = (i: number, j: number): boolean => i > PER && j > PER && i < 4 * PER && j < 4 * PER;

describe('fineSquares', () => {
  it('draws a level cell as one square, and one with a bank as many', () => {
    const s = squares((i, j) => (inside(i, j) && i >= 3 * PER + 4 ? 1.5 : 0));
    expect(s.squaresOf(COLS + 1)).toEqual([0, 0, PER]);
    expect(s.squaresOf(2 * COLS + 3).length / 3).toBeGreaterThan(10);
  });

  it('takes steps twice as long in the distance: wherever there is bare rock, on turf only where they keep to the ground', () => {
    const gentle: FineCells['offset'] = (i, j) => (inside(i, j) ? 0.2 * Math.sin(i * 1.3) * Math.sin(j * 1.1) : 0);
    const count = (s: ReturnType<typeof squares>): number => [...cells].reduce((n, at) => n + s.squaresOf(at).length / 3, 0);
    expect(count(squares(gentle, { far: () => true }))).toBeLessThan(count(squares(gentle)) / 2);
    const cliff: FineCells['offset'] = (i, j) => (inside(i, j) && i % 2 === 1 ? 3 : 0);
    expect(count(squares(cliff))).toBeGreaterThan(cells.size * 30);
    expect(count(squares(cliff, { far: () => true }))).toBe(count(squares(cliff)));
    const distant = squares(cliff, { far: () => true, bare: cells });
    expect(count(distant)).toBeLessThanOrEqual(cells.size * (PER / 2) ** 2);
    for (const at of cells) expect(distant.squaresOf(at).filter((_, k) => k % 3 === 2).every((side) => side >= 2)).toBe(true);
  });

  it('takes no longer a cell on a city’s worth of them', () => {
    const wide = 180;
    const city = { ...field, cols: wide, rows: wide, heights: new Float32Array(wide * wide).fill(5), tolerance: new Float32Array(wide * wide).fill(0.25) };
    const all = new Set(Array.from({ length: wide * wide }, (_, at) => at).filter((at) => at % wide < wide - 1 && at < wide * (wide - 1)));
    const stepped: FineCells['offset'] = (i) => (Math.floor(i / 2) % 2);
    const s = fineSquares(city, { cells: all, per: PER, offset: stepped, far: () => true, bare: all }, () => [0, 0]);
    expect([...all].every((at) => s.squaresOf(at).length > 0)).toBe(true);
  }, 5_000);

  it('law: covers each cell once, and two cells agree all along the side they share', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 1000 }), fc.integer({ min: 9, max: 31 }), (seed, edge) => {
      const s = squares((i, j) => (inside(i, j) && i + ((seed % 5) - 2) * 0.3 * j > edge ? (seed % 30) / 10 : 0));
      for (const at of cells) {
        const list = s.squaresOf(at);
        let area = 0;
        for (let q = 0; q < list.length; q += 3) area += list[q + 2]! ** 2;
        expect(area).toBe(PER * PER);
        for (let t = 0; t <= 1; t += 1 / 32) {
          if (cells.has(at + 1)) expect(s.heightAt(at, 1, t)).toBeCloseTo(s.heightAt(at + 1, 0, t), 4);
          if (cells.has(at + COLS)) expect(s.heightAt(at, t, 1)).toBeCloseTo(s.heightAt(at + COLS, t, 0), 4);
        }
      }
    }), { numRuns: 60 });
  });
});
