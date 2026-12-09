// #1121 acceptance tests for the ReadingNormaliser.
//
// Each test corresponds to a Gherkin scenario in the issue.

import { describe, expect, it } from 'vitest';
import { ReadingNormaliser } from '../../lib/domain/rowReading';

describe('ReadingNormaliser — session-relative offsetting (#1121 FR3)', () => {
  it('offsets distance, time and calories against the first reading (mid-piece connect)', () => {
    const n = new ReadingNormaliser();
    n.next({ distance: 1250, elapsedTime: 300, calories: 60 });
    const r = n.next({ distance: 1260, elapsedTime: 303, calories: 61 });
    expect(r.d as number).toBe(10);
    expect(r.t as number).toBe(3);
    expect(r.kcal as number).toBe(1);
  });

  it('offsets strokeCount at session start too', () => {
    const n = new ReadingNormaliser();
    n.next({ distance: 0, elapsedTime: 0, strokeCount: 42 });
    const r = n.next({ distance: 10, elapsedTime: 3, strokeCount: 44 });
    expect(r.strokes).toBe(2);
  });
});

describe('ReadingNormaliser — rebase on device reset (#1121 FR4)', () => {
  it('carries session distance forward across a PM5 reset', () => {
    const n = new ReadingNormaliser();
    n.next({ distance: 0, elapsedTime: 0 });
    const before = n.next({ distance: 800, elapsedTime: 200 });
    expect(before.d as number).toBe(800);

    // Reset: device drops to 0, then counts up.
    const atReset = n.next({ distance: 0, elapsedTime: 0 });
    expect(atReset.d as number).toBe(800);
    expect(atReset.t as number).toBe(200);
    const after = n.next({ distance: 15, elapsedTime: 4 });
    expect(after.d as number).toBe(815);
    expect(after.t as number).toBe(204);
  });

  it('never regresses on a transient backwards packet within a run', () => {
    const n = new ReadingNormaliser();
    n.next({ distance: 0, elapsedTime: 0 });
    const high = n.next({ distance: 1234, elapsedTime: 240 });
    // A stale packet reports slightly less — below the 1 m rebase threshold
    // would still be a backwards step but not a reset.
    const stale = n.next({ distance: 1233.5, elapsedTime: 240 });
    expect(stale.d as number).toBe(high.d as number);
  });
});

describe('ReadingNormaliser — paused-time discount (#1121 FR6)', () => {
  it('discounts the next reading jump after resumeAfterGap', () => {
    const n = new ReadingNormaliser();
    n.next({ distance: 0, elapsedTime: 0 });
    const a = n.next({ distance: 40, elapsedTime: 10 });
    expect(a.t as number).toBe(10);

    n.resumeAfterGap();
    // The ergometer kept counting through 20 s of nothing-rowed. The next
    // reading shows elapsed=30; the normaliser discounts the 20 s jump.
    const b = n.next({ distance: 40, elapsedTime: 30 });
    expect(b.t as number).toBe(10);

    // Rowing resumes — only real elapsed time after the resume counts.
    const c = n.next({ distance: 60, elapsedTime: 35 });
    expect(c.t as number).toBe(15);
  });
});
