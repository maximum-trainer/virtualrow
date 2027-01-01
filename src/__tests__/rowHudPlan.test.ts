import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

import { metricTiles, HUD_METRIC_LABEL, WIDE_HUD_MIN_PX, ALL_HUD_METRICS, raceTiles, hudTileLabel, headlineTiles } from '../lib/ui/rowHudPlan';

// #542 P1 workout view: which HUD tiles show is a function of the viewport,
// ported verbatim from rowHudPlan.ts.
describe('rowHudPlan.metricTiles', () => {
  it('shows all six tiles at or above the wide threshold', () => {
    expect(metricTiles(WIDE_HUD_MIN_PX)).toEqual(['split', 'spm', 'power', 'hr', 'distance', 'time']);
    expect(metricTiles(1280)).toEqual(['split', 'spm', 'power', 'hr', 'distance', 'time']);
  });

  it('drops power and time to four tiles below the wide threshold', () => {
    expect(metricTiles(WIDE_HUD_MIN_PX - 1)).toEqual(['split', 'spm', 'hr', 'distance']);
    expect(metricTiles(390)).toEqual(['split', 'spm', 'hr', 'distance']);
  });

  it('labels every default metric with its unit', () => {
    expect(HUD_METRIC_LABEL.split).toBe('Split (/500m)');
    expect(HUD_METRIC_LABEL.spm).toBe('SPM');
    expect(HUD_METRIC_LABEL.power).toBe('Power (W)');
    expect(HUD_METRIC_LABEL.hr).toBe('Heart Rate (bpm)');
    expect(HUD_METRIC_LABEL.distance).toBe('Meters');
    expect(HUD_METRIC_LABEL.time).toBe('Time');
  });

  it('labels the #1138 optional metrics', () => {
    expect(HUD_METRIC_LABEL.avgSplit).toBe('Avg Split (/500m)');
    expect(HUD_METRIC_LABEL.distanceRemaining).toBe('Meters remaining');
    expect(HUD_METRIC_LABEL.timeRemaining).toBe('Time remaining');
    expect(HUD_METRIC_LABEL.projectedFinish).toBe('Projected finish');
    expect(HUD_METRIC_LABEL.metresPerStroke).toBe('Meters/stroke');
  });

  it('uses a stored wide layout over the default when provided (#1138 FR2)', async () => {
    const { metricTiles: tiles } = await import('../lib/ui/rowHudPlan');
    expect(tiles(1280, { wide: ['split', 'avgSplit', 'projectedFinish'], narrow: null })).toEqual([
      'split',
      'avgSplit',
      'projectedFinish',
    ]);
  });

  it('falls back to the default when a stored layout is empty for this width', async () => {
    const { metricTiles: tiles } = await import('../lib/ui/rowHudPlan');
    expect(tiles(1280, { wide: null, narrow: ['split'] })).toEqual([
      'split',
      'spm',
      'power',
      'hr',
      'distance',
      'time',
    ]);
  });
});

// #1631 FR2 — the strokes overlay's headline: the picked numbers, with
// elapsed time and distance always, HR only with a heart rate, and the goal
// numbers only on a goal they apply to.
describe('rowHudPlan.headlineTiles (#1631 FR2, D3)', () => {
  const free = { goal: null, hasHeartRate: true } as const;

  it('is the default six on a laptop', () => {
    expect(headlineTiles(1280, undefined, free)).toEqual(['split', 'spm', 'power', 'hr', 'distance', 'time']);
  });

  it('adds elapsed time to the phone four', () => {
    expect(headlineTiles(390, undefined, free)).toEqual(['time', 'split', 'spm', 'hr', 'distance']);
  });

  it('always carries time and distance, whatever was picked', () => {
    expect(headlineTiles(1280, { wide: ['split', 'spm'], narrow: null }, free)).toEqual(['time', 'distance', 'split', 'spm']);
  });

  it('drops heart rate until a heart rate arrives', () => {
    expect(headlineTiles(1280, undefined, { goal: null, hasHeartRate: false })).not.toContain('hr');
  });

  it('adds meters remaining and projected finish on a distance goal', () => {
    expect(headlineTiles(1280, undefined, { goal: 'distance', hasHeartRate: true }).slice(-2)).toEqual([
      'distanceRemaining',
      'projectedFinish',
    ]);
  });

  it('adds time remaining on a time goal, and no distance-goal numbers', () => {
    const tiles = headlineTiles(1280, undefined, { goal: 'time', hasHeartRate: true });
    expect(tiles[tiles.length - 1]).toBe('timeRemaining');
    expect(tiles).not.toContain('distanceRemaining');
    expect(tiles).not.toContain('projectedFinish');
  });

  it('hides a picked goal number on a row without that goal', () => {
    const layout = { wide: ['split', 'timeRemaining', 'projectedFinish'] as const, narrow: null };
    expect(headlineTiles(1280, layout, free)).toEqual(['time', 'distance', 'split']);
    expect(headlineTiles(1280, layout, { goal: 'distance', hasHeartRate: true })).toEqual([
      'time',
      'distance',
      'split',
      'projectedFinish',
      'distanceRemaining',
    ]);
  });

  it('never repeats a number, for any picked layout and goal', () => {
    fc.assert(
      fc.property(
        fc.subarray([...ALL_HUD_METRICS]),
        fc.constantFrom('distance' as const, 'time' as const, null),
        fc.boolean(),
        fc.integer({ min: 320, max: 2560 }),
        (wide, goal, hasHeartRate, width) => {
          const tiles = headlineTiles(width, { wide, narrow: wide }, { goal, hasHeartRate });
          expect(new Set(tiles).size).toBe(tiles.length);
          expect(tiles).toContain('time');
          expect(tiles).toContain('distance');
        },
      ),
    );
  });
});

// #733 VP-15 — the HUD tells the engine which part of the stage it covers.
describe('hudInsetsFromRects (#733 FR1)', () => {
  const stage = { left: 0, top: 100, right: 1280, bottom: 820 };

  it('is no insets when nothing covers the stage', async () => {
    const { hudInsetsFromRects } = await import('../lib/ui/rowHudPlan');
    expect(hudInsetsFromRects(stage, [])).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it('takes the bottom inset from the highest panel in the lower half', async () => {
    const { hudInsetsFromRects } = await import('../lib/ui/rowHudPlan');
    const strip = { left: 0, top: 640, right: 1280, bottom: 820 };
    const block = { left: 0, top: 500, right: 1280, bottom: 640 };
    const gap = { left: 500, top: 470, right: 780, bottom: 495 };
    expect(hudInsetsFromRects(stage, [strip, block, gap]).bottom).toBe(820 - 470);
  });

  it('takes the top inset from panels in the upper half', async () => {
    const { hudInsetsFromRects } = await import('../lib/ui/rowHudPlan');
    const banner = { left: 0, top: 100, right: 1280, bottom: 160 };
    expect(hudInsetsFromRects(stage, [banner])).toEqual({ top: 60, right: 0, bottom: 0, left: 0 });
  });

  it('ignores hidden (zero-size) and off-stage elements', async () => {
    const { hudInsetsFromRects } = await import('../lib/ui/rowHudPlan');
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    const below = { left: 0, top: 900, right: 1280, bottom: 950 };
    expect(hudInsetsFromRects(stage, [hidden, below]).bottom).toBe(0);
  });
});

describe('compact HUD (#733 FR4)', () => {
  it('compacts on stages shorter than 800 px that are wide enough for one row', async () => {
    const { COMPACT_HUD_MAX_STAGE_PX, isCompactHud } = await import('../lib/ui/rowHudPlan');
    expect(COMPACT_HUD_MAX_STAGE_PX).toBe(800);
    expect(isCompactHud(799, 1280)).toBe(true);
    expect(isCompactHud(800, 1280)).toBe(false);
    expect(isCompactHud(0, 1280)).toBe(false);
  });

  // #1251 FR1 — every portrait phone has a stage under 800 px, and compacting
  // there laid four tiles and three buttons in one ~330 px row.
  it('never compacts a stage narrower than a phone breakpoint (#1251)', async () => {
    const { isCompactHud, PHONE_HUD_MAX_PX } = await import('../lib/ui/rowHudPlan');
    expect(PHONE_HUD_MAX_PX).toBe(600);
    expect(isCompactHud(473, 333)).toBe(false); // 375x667
    expect(isCompactHud(658, 351)).toBe(false); // 393x852
    expect(isCompactHud(192, 770)).toBe(true); // 812x375 landscape
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4000 }), fc.integer({ min: 0, max: PHONE_HUD_MAX_PX - 1 }), (h, w) =>
        !isCompactHud(h, w),
      ),
    );
  });
});

describe('condensed workout block (#1251 D2)', () => {
  it('condenses on a phone in either orientation and wherever the strip compacts', async () => {
    const { isCondensedWorkout } = await import('../lib/ui/rowHudPlan');
    expect(isCondensedWorkout(473, 333)).toBe(true); // portrait phone
    expect(isCondensedWorkout(192, 770)).toBe(true); // landscape phone
    expect(isCondensedWorkout(600, 1280)).toBe(true); // short wide desktop
    expect(isCondensedWorkout(833, 718)).toBe(false); // tablet portrait
    expect(isCondensedWorkout(0, 0)).toBe(false); // not measured yet
  });
});

describe('bottom stack height (#1251 FR3)', () => {
  const stage = { left: 0, top: 100, right: 400, bottom: 600 };

  it('is the distance from the stage bottom to the top of the highest bottom panel', async () => {
    const { bottomStackHeight } = await import('../lib/ui/rowHudPlan');
    const strip = { left: 0, top: 450, right: 400, bottom: 600 };
    const gap = { left: 150, top: 420, right: 250, bottom: 445 };
    expect(bottomStackHeight(stage, [strip])).toBe(150);
    expect(bottomStackHeight(stage, [strip, gap])).toBe(180);
  });

  it('ignores hidden panels and stays inside the stage', async () => {
    const { bottomStackHeight } = await import('../lib/ui/rowHudPlan');
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(bottomStackHeight(stage, [hidden])).toBe(0);
    expect(bottomStackHeight(stage, [])).toBe(0);
    const rect = fc
      .tuple(fc.integer({ min: -200, max: 900 }), fc.integer({ min: 0, max: 900 }))
      .map(([top, h]) => ({ left: 0, top, right: 400, bottom: top + h }));
    fc.assert(
      fc.property(fc.array(rect, { maxLength: 5 }), (rects) => {
        const h = bottomStackHeight(stage, rects);
        return h >= 0 && h <= stage.bottom - stage.top;
      }),
    );
  });
});

describe('phone labels (#1251 FR4)', () => {
  it('uses a short label for every metric wherever the narrow tile set shows', async () => {
    const { hudMetricLabel, ALL_HUD_METRICS, HUD_METRIC_LABEL } = await import('../lib/ui/rowHudPlan');
    expect(hudMetricLabel('hr', 390)).toBe('HR (bpm)');
    // A landscape phone's one-row strip too (iPhone 14 landscape is 750 wide).
    expect(hudMetricLabel('hr', 750)).toBe('HR (bpm)');
    expect(hudMetricLabel('split', 390)).toBe('Split (/500m)');
    for (const metric of ALL_HUD_METRICS) {
      expect(hudMetricLabel(metric, WIDE_HUD_MIN_PX)).toBe(HUD_METRIC_LABEL[metric]);
      // Short enough to sit on one line of a half-width tile on a 320 px phone.
      expect(hudMetricLabel(metric, 320).length).toBeLessThanOrEqual(13);
    }
  });
});

// #1513 UX-05 FR2 — in a race "To the line" takes the place of "Meters
// remaining", and shows even when the rower's tiles leave it out.
describe('raceTiles (#1513 FR2)', () => {
  it('replaces Meters remaining with To the line', () => {
    expect(raceTiles(['split', 'distanceRemaining', 'time'])).toEqual(['split', 'toTheLine', 'time']);
  });

  it('takes the Meters tile when the rower has no Meters remaining', () => {
    expect(raceTiles(['split', 'spm', 'distance', 'time'])).toEqual(['split', 'spm', 'toTheLine', 'time']);
  });

  it('takes the last tile when there is neither', () => {
    expect(raceTiles(['split', 'spm', 'hr', 'power'])).toEqual(['split', 'spm', 'hr', 'toTheLine']);
  });

  it('always shows exactly one To the line, never more tiles than before', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.constantFrom(...ALL_HUD_METRICS), { minLength: 1, maxLength: 6 }), (tiles) => {
        const out = raceTiles(tiles);
        return out.length === tiles.length && out.filter((t) => t === 'toTheLine').length === 1;
      }),
    );
  });

  it('labels it "To the line"', () => {
    expect(hudTileLabel('toTheLine', 1200)).toBe('To the line');
    expect(hudTileLabel('toTheLine', 400)).toBe('To the line');
    expect(hudTileLabel('split', 1200)).toBe(HUD_METRIC_LABEL.split);
  });
});

// #1739 D1 — the Debug button is fixed to the viewport's bottom-right corner,
// outside the stage; it lifts by how far the bottom stack reaches up the
// viewport, so it sits over the workout bar and Pause / End, not on them.
describe('viewport lift for the bottom stack (#1739)', () => {
  it('is the stack height plus the space below the stage', async () => {
    const { viewportLiftForStack } = await import('../lib/ui/rowHudPlan');
    expect(viewportLiftForStack(120, 0)).toBe(120);
    expect(viewportLiftForStack(120, 40)).toBe(160);
    expect(viewportLiftForStack(120, -30)).toBe(90);
  });

  it('is 0 with no stack, and never negative', async () => {
    const { viewportLiftForStack } = await import('../lib/ui/rowHudPlan');
    expect(viewportLiftForStack(0, 200)).toBe(0);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: -3000, max: 3000 }), (stack, foot) => {
        const lift = viewportLiftForStack(stack, foot);
        return lift >= 0 && lift <= stack + Math.max(0, foot) && (stack === 0 ? lift === 0 : true);
      }),
    );
  });
});
