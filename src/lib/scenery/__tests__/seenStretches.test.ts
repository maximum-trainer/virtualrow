// @vitest-environment node
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { seenAtStretch, stretchAt, type StretchRun } from '../seenStretches';
import { stretchRuns } from '../../../../scripts/seenStretchRuns';

const stretchCount = ({ stretchM, courseM }: { stretchM: number; courseM: number }): number => Math.ceil(courseM / stretchM);

const runsOf = fc
  .uniqueArray(fc.integer({ min: 0, max: 60 }), { maxLength: 20 })
  .map((stretches) => stretchRuns(stretches));

describe('seen stretches', () => {
  it('puts the boat in the stretch its course distance falls in, first to last', () => {
    const course = { stretchM: 100, courseM: 1_050 };
    expect(stretchAt(0, course)).toBe(0);
    expect(stretchAt(0.099, course)).toBe(1);
    expect(stretchAt(1, course)).toBe(10);
    expect(stretchAt(-0.2, course)).toBe(0);
    expect(stretchAt(Number.NaN, course)).toBe(0);
  });

  it('draws a building at progress p iff p lies within one of its runs widened by a stretch each side', () => {
    const course = { stretchM: 100, courseM: 6_150 };
    fc.assert(
      fc.property(runsOf, fc.double({ min: 0, max: 1, noNaN: true }), (runs, p) => {
        const along = p * course.courseM;
        const widened = runs.some(([first, count]) => along >= (first - 1) * course.stretchM && along < (first + count + 1) * course.stretchM);
        const last = along >= course.courseM && runs.some(([first, count]) => first + count >= stretchCount(course) - 1);
        expect(seenAtStretch(runs, stretchAt(p, course), course, false)).toBe(runs.length === 0 || widened || last);
      }),
    );
  });

  it('wraps the margin round the seam of a looped course, and not of an open one', () => {
    const course = { stretchM: 100, courseM: 1_000 };
    const atStart: StretchRun[] = [[0, 1]];
    const atEnd: StretchRun[] = [[9, 1]];
    expect(seenAtStretch(atStart, 9, course, true)).toBe(true);
    expect(seenAtStretch(atEnd, 0, course, true)).toBe(true);
    expect(seenAtStretch(atStart, 9, course, false)).toBe(false);
    expect(seenAtStretch(atEnd, 0, course, false)).toBe(false);
  });

  it('draws a building with no runs everywhere: nothing says where it is hidden', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 99 }), fc.boolean(), (s, loop) => {
      expect(seenAtStretch([], s, { stretchM: 100, courseM: 10_000 }, loop)).toBe(true);
    }));
  });
});
