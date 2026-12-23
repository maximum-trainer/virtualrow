import { describe, expect, it } from 'vitest';
import {
  createRegistrationQueue,
  FIRST_FRAME_LOOKAHEAD_METERS,
  planSceneryStream,
  streamLookaheadMeters,
  sceneryModelsToLoad,
  sceneryModelsToUnload,
  SCENERY_KEEP_NEAR_METRES,
  SCENERY_LOOKAHEAD_FLOOR_METRES,
  type CurveDistanceSample,
  STREAM_RECHECK_METERS,
  streamNeedsRecheck,
  streamLookaheadFloorFor,
  lateralDistanceMeters,
  wantsHqRung,
  SCENERY_HQ_FETCH_LATERAL_METRES,
} from '../sceneryStreamPlan';
import { SCENERY_LOD0_HQ_METRES } from '../../plan/sceneryLod';

// A straight 1000 m route sampled every 100 m along +Z... actually -Z, but the
// planner only cares about horizontal distance to each sample, so lay them on Z.
const samples: CurveDistanceSample[] = Array.from({ length: 11 }, (_, i) => ({
  position: [0, 0, -i * 100] as [number, number, number],
  distanceMeters: i * 100,
}));

describe('planSceneryStream', () => {
  it('sets each model trigger distance to its nearest instance along the route, sorted ascending', () => {
    const plan = planSceneryStream(
      [
        { id: 'finish-tower', instancePositions: [[5, 0, -980]] }, // near the end
        { id: 'bank-edge', instancePositions: [[3, 0, -20], [3, 0, -700]] }, // nearest is ~0
        { id: 'mid-dock', instancePositions: [[2, 0, -500]] },
      ],
      samples,
    );
    expect(plan.map((e) => e.id)).toEqual(['bank-edge', 'mid-dock', 'finish-tower']);
    expect(plan[0]!.triggerDistanceMeters).toBe(0);
    expect(plan[1]!.triggerDistanceMeters).toBe(500);
    expect(plan[2]!.triggerDistanceMeters).toBe(1000);
  });

  it('measures horizontal distance only (ignores Y height)', () => {
    const plan = planSceneryStream(
      [{ id: 'hilltop', instancePositions: [[0, 999, -300]] }],
      samples,
    );
    expect(plan[0]!.triggerDistanceMeters).toBe(300);
  });

  it('with no curve samples, everything triggers at 0 so nothing is deferred', () => {
    const plan = planSceneryStream([{ id: 'x', instancePositions: [[1, 2, 3]] }], []);
    expect(plan[0]!.triggerDistanceMeters).toBe(0);
  });
});

describe('sceneryModelsToLoad', () => {
  const plan = [
    { id: 'a', triggerDistanceMeters: 0 },
    { id: 'b', triggerDistanceMeters: 200 },
    { id: 'c', triggerDistanceMeters: 500 },
    { id: 'd', triggerDistanceMeters: 900 },
  ];

  it('loads models within boatDistance + lookahead, nearest first, capped', () => {
    // boat at 0, lookahead 400 → a(0) and b(200) are in range; c(500) is not.
    expect(sceneryModelsToLoad(plan, new Set(), 0, 400, 10)).toEqual(['a', 'b']);
  });

  it('excludes already-loaded models', () => {
    expect(sceneryModelsToLoad(plan, new Set(['a']), 0, 400, 10)).toEqual(['b']);
  });

  it('caps to maxCount, taking the nearest', () => {
    // at 600 with lookahead 400 → window reaches 1000: a,b,c,d all eligible; cap 2.
    expect(sceneryModelsToLoad(plan, new Set(), 600, 400, 2)).toEqual(['a', 'b']);
  });

  it('loads more as the boat advances', () => {
    expect(sceneryModelsToLoad(plan, new Set(['a', 'b']), 600, 400, 10)).toEqual(['c', 'd']);
  });

  // #647 FR6 — looping wraps the stream window around the end of the route so
  // the next lap's leading tiles are already there when the boat crosses the
  // seam.
  describe('with loopRouteMeters set (loop mode)', () => {
    it('loads entries at the start of the route as the boat approaches the seam', () => {
      // At boat 950 on a 1000 m route with 400 m lookahead, the horizon
      // reaches the start of the next lap (route-pos 350). a(0) and b(200)
      // are both within one lap of the current position; d(900) is behind.
      // Forward offsets: a→50, b→250, c→550, d→950 → d filtered.
      expect(
        sceneryModelsToLoad(plan, new Set(), 950, 400, 10, { loopRouteMeters: 1000 }),
      ).toEqual(['a', 'b']);
    });

    it('orders by forward route-distance, nearest first', () => {
      // boat at 850, lookahead 400 → forward offsets: a→150, b→350, c→650,
      // d→50. Order should be d, a, b.
      expect(
        sceneryModelsToLoad(plan, new Set(), 850, 400, 10, { loopRouteMeters: 1000 }),
      ).toEqual(['d', 'a', 'b']);
    });

    it('normalises cumulative distances past multiple laps', () => {
      // boat at 3850 = three laps + 850, same lookahead → identical to 850.
      expect(
        sceneryModelsToLoad(plan, new Set(), 3850, 400, 10, { loopRouteMeters: 1000 }),
      ).toEqual(['d', 'a', 'b']);
    });

    it('caps the lookahead at one lap on a tiny route', () => {
      // On a 1000 m route a 50_000 m lookahead would otherwise load every tile
      // every tick. Clamping to route length keeps the window at most one lap.
      const out = sceneryModelsToLoad(plan, new Set(), 0, 50_000, 10, {
        loopRouteMeters: 1000,
      });
      // All four tiles are within one lap, so they all qualify.
      expect(out).toEqual(['a', 'b', 'c', 'd']);
    });

    it('excludes already-loaded models', () => {
      expect(
        sceneryModelsToLoad(plan, new Set(['a']), 850, 400, 10, { loopRouteMeters: 1000 }),
      ).toEqual(['d', 'b']);
    });

    it('caps to maxCount, taking the nearest-forward', () => {
      expect(
        sceneryModelsToLoad(plan, new Set(), 850, 400, 1, { loopRouteMeters: 1000 }),
      ).toEqual(['d']);
    });

    it('loopRouteMeters = 0 falls back to the linear planner', () => {
      expect(
        sceneryModelsToLoad(plan, new Set(), 0, 400, 10, { loopRouteMeters: 0 }),
      ).toEqual(['a', 'b']);
    });
  });
});

// #726 VP-08 FR2 — the look-ahead is a minute of travel, never under 600 m.
describe('streamLookaheadMeters', () => {
  it('is 600 m at rest and at a paddle', () => {
    expect(streamLookaheadMeters(0)).toBe(600);
    expect(streamLookaheadMeters(5)).toBe(600);
  });

  it('is a minute of travel when that is further', () => {
    expect(streamLookaheadMeters(12)).toBe(720);
  });

  it('treats a missing or negative speed as rest', () => {
    expect(streamLookaheadMeters(Number.NaN)).toBe(600);
    expect(streamLookaheadMeters(-3)).toBe(600);
  });
});

// #726 VP-08 FR5 — at most one registration per frame.
describe('createRegistrationQueue', () => {
  it('hands over one item per drain, oldest first', () => {
    const q = createRegistrationQueue<string>();
    q.push('a');
    q.push('b');
    q.push('c');
    const done: string[] = [];
    expect(q.drainOne((id) => done.push(id))).toBe(true);
    expect(done).toEqual(['a']);
    expect(q.pending).toBe(2);
    q.drainOne((id) => done.push(id));
    q.drainOne((id) => done.push(id));
    expect(done).toEqual(['a', 'b', 'c']);
    expect(q.drainOne(() => { throw new Error('nothing waits'); })).toBe(false);
    expect(q.pending).toBe(0);
  });

  // #1189 FR4 — time-slice registrations to a wall-clock budget so a
  // backlog catches up (25 models at HEAD before the first frame) without
  // eating the tier budget.
  it('drainBudget drains items while an injected clock stays under budget', () => {
    const q = createRegistrationQueue<string>();
    for (const id of ['a', 'b', 'c', 'd', 'e']) q.push(id);
    let t = 0;
    const now = () => t;
    const done: string[] = [];
    // Each call to register costs 0.5 ms of the injected clock; budget 2 ms
    // → 4 items drained, the fifth one left for next frame.
    const drained = q.drainBudget(
      (id) => {
        done.push(id);
        t += 0.5;
      },
      2,
      now,
    );
    expect(done).toEqual(['a', 'b', 'c', 'd']);
    expect(drained).toBe(4);
    expect(q.pending).toBe(1);
  });

  it('drainBudget drains at least one item even on a slow registration, so the queue never starves', () => {
    const q = createRegistrationQueue<string>();
    q.push('slow');
    q.push('next');
    let t = 0;
    const now = () => t;
    const done: string[] = [];
    const drained = q.drainBudget(
      (id) => {
        done.push(id);
        t += 5; // past the 2 ms budget on its own
      },
      2,
      now,
    );
    expect(done).toEqual(['slow']);
    expect(drained).toBe(1);
    expect(q.pending).toBe(1);
  });
});

// #736 VP-18 FR2 — the stream looks again only when its answer can change.
describe('streamNeedsRecheck', () => {
  const last = { meters: 100, horizon: 700, loop: false };
  it('looks the first time, and whenever something is in flight', () => {
    expect(streamNeedsRecheck(null, 0, 600, false, false)).toBe(true);
    expect(streamNeedsRecheck(last, 100, 600, false, true)).toBe(true);
  });
  it('skips while the boat is within 5 m and the window has not grown 5 m', () => {
    expect(streamNeedsRecheck(last, 104.9, 600, false, false)).toBe(false);
    expect(streamNeedsRecheck(last, 100, 400, false, false)).toBe(false);
  });
  it('looks again after 5 m, after a seek back, a grown window, or a loop switch', () => {
    expect(streamNeedsRecheck(last, 100 + STREAM_RECHECK_METERS, 600, false, false)).toBe(true);
    expect(streamNeedsRecheck(last, 50, 600, false, false)).toBe(true);
    expect(streamNeedsRecheck(last, 101, 605, false, false)).toBe(true);
    expect(streamNeedsRecheck(last, 100, 600, true, false)).toBe(true);
  });
});

describe('unloading scenery the boat has left behind (#727 FR3)', () => {
  // A straight 6 km route along -z, sampled every 50 m.
  const long: CurveDistanceSample[] = Array.from({ length: 121 }, (_, i) => ({
    position: [0, 0, -i * 50] as [number, number, number],
    distanceMeters: i * 50,
  }));
  const plan = planSceneryStream(
    [
      { id: 'start-dock', instancePositions: [[20, 0, -10], [25, 0, -60]] },
      { id: 'willow', instancePositions: [[20, 0, -100], [20, 0, -5900]] },
      { id: 'finish-tower', instancePositions: [[30, 0, -5950]] },
    ],
    long,
  );

  it('keeps every instance distance, ascending', () => {
    const willow = plan.find((e) => e.id === 'willow')!;
    expect([...willow.instanceDistances!]).toEqual([100, 5900]);
  });

  it('unloads only what is behind along the route and far away in a straight line', () => {
    const loaded = ['start-dock', 'willow', 'finish-tower'];
    // At 3 km nothing is within the keep window (2.85-3.9 km) or 1 km of the
    // boat: the dock and the near willow are behind, the far willow and the
    // tower not needed yet.
    expect(sceneryModelsToUnload(plan, loaded, 3000, 600, 0, -3000).sort()).toEqual(['finish-tower', 'start-dock', 'willow']);
    // At 5.5 km the willow's far instance is inside the keep-ahead window.
    expect(sceneryModelsToUnload(plan, loaded, 5500, 600, 0, -5500)).toEqual(['start-dock']);
    // At 400 m the dock stays (behind, but close by) and so does the willow.
    expect(sceneryModelsToUnload(plan, loaded, 400, 600, 0, -400)).toEqual(['finish-tower']);
  });

  it('never unloads a model with an instance close by in a straight line (a lap\'s other leg)', () => {
    // Boat 3 km along the route, but standing beside the dock (the route doubled back).
    expect(sceneryModelsToUnload(plan, ['start-dock'], 3000, 600, 0, -(SCENERY_KEEP_NEAR_METRES - 100))).toEqual([]);
  });

  it('does not ask again for a model it has just unloaded', () => {
    const unloaded = sceneryModelsToUnload(plan, ['start-dock', 'willow', 'finish-tower'], 3000, 600, 0, -3000);
    const reload = sceneryModelsToLoad(plan, new Set(['finish-tower']), 3000, 600, 10);
    for (const id of unloaded) expect(reload).not.toContain(id);
  });

  it('still loads a model whose next instance is ahead, though its first is behind', () => {
    expect(sceneryModelsToLoad(plan, new Set(), 5500, 600, 10)).toEqual(['willow', 'finish-tower']);
  });
});

describe('per-kind look-ahead (#726 FR7)', () => {
  // A straight 4 km route sampled every 100 m.
  const long: CurveDistanceSample[] = Array.from({ length: 41 }, (_, i) => ({
    position: [0, 0, -i * 100] as [number, number, number],
    distanceMeters: i * 100,
  }));
  const at = (id: string, metres: number) => ({ id, instancePositions: [[20, 0, -metres] as [number, number, number]] });

  it('looks 600 m ahead for trees and furniture, 800 m for buildings, 3 km for far silhouettes', () => {
    expect(streamLookaheadFloorFor('e04-english-oak')).toBe(600);
    expect(streamLookaheadFloorFor('a01-buoy-lane-sphere')).toBe(600);
    expect(streamLookaheadFloorFor('b01-boathouse-new-england')).toBe(800);
    expect(streamLookaheadFloorFor('d-gb-02-church-square-tower')).toBe(800);
    for (const id of ['f45-treeline-strip', 'f46-hill-ridge-far', 'f47-skyline-strip', 'f10-ridge-rolling-meadow', 'f11-hillside-wooded', 'f12-bluff-steep', 'g01-islet-small', 'g06-outcrop', 'g09-woodland-block']) {
      expect(streamLookaheadFloorFor(id), id).toBe(3000);
    }
  });

  // #1189 FR1 — spans (bridges `c*`, mid-span `g02`–`g05`) and named
  // landmarks (`l-*`, `r-*`) are seen from well downstream on a straight,
  // so they get a 1.5 km floor. The AC's test-case table pins this out.
  it('looks 1500 m ahead for bridges, mid-size spans and named landmarks (#1189 FR1)', () => {
    expect(streamLookaheadFloorFor('c01-pedestrian-bridge')).toBe(1500);
    expect(streamLookaheadFloorFor('c04-stone-arch')).toBe(1500);
    expect(streamLookaheadFloorFor('g02-dam-concrete')).toBe(1500);
    expect(streamLookaheadFloorFor('g05-weir-stepped')).toBe(1500);
    expect(streamLookaheadFloorFor('l-barnes-railway-bridge')).toBe(1500);
    expect(streamLookaheadFloorFor('r-142-weeks-footbridge')).toBe(1500);
  });

  it('keeps the plain floor for small furniture and trees (#1189 FR1)', () => {
    expect(streamLookaheadFloorFor('a07-start-dock')).toBe(600);
    expect(streamLookaheadFloorFor('e04-english-oak')).toBe(600);
  });

  it('requests each model once its nearest instance is inside the window for its kind', () => {
    const plan = planSceneryStream(
      [at('e04-english-oak', 700), at('b01-boathouse-new-england', 750), at('d-gb-01-terrace', 900), at('f46-hill-ridge-far', 2800), at('f10-ridge-rolling-meadow', 3200)],
      long,
    );
    expect(sceneryModelsToLoad(plan, new Set(), 0, 600, Infinity).sort()).toEqual(['b01-boathouse-new-england', 'f46-hill-ridge-far']);
    // The start window (FR1) keeps to the plain look-ahead.
    expect(sceneryModelsToLoad(plan, new Set(), 0, 600, Infinity, { kindFloors: false })).toEqual([]);
  });

  it('keeps a far silhouette loaded while it is inside its window', () => {
    const plan = planSceneryStream([at('f46-hill-ridge-far', 2800)], long);
    expect(sceneryModelsToUnload(plan, ['f46-hill-ridge-far'], 0, 600, 0, 0)).toEqual([]);
  });
});

describe('FIRST_FRAME_LOOKAHEAD_METERS (#957 FR5)', () => {
  it('is smaller than the full stream look-ahead floor', () => {
    expect(FIRST_FRAME_LOOKAHEAD_METERS).toBeLessThan(SCENERY_LOOKAHEAD_FLOOR_METRES);
    expect(FIRST_FRAME_LOOKAHEAD_METERS).toBeGreaterThan(0);
  });
});

describe('HQ rung fetch (#870 FR4)', () => {
  it('measures each model nearest instance off the route line, between samples too', () => {
    // Halfway between the 0 m and 100 m samples, 30 m off the line.
    expect(lateralDistanceMeters([30, 0, -50], samples)).toBeCloseTo(30, 6);
    const plan = planSceneryStream(
      [
        { id: 'e04-english-oak', instancePositions: [[90, 0, -200], [25, 0, -450]] },
        { id: 'f10-ridge-rolling-meadow', instancePositions: [[400, 0, -300]] },
      ],
      samples,
    );
    const byId = new Map(plan.map((e) => [e.id, e]));
    expect(byId.get('e04-english-oak')?.nearestLateralMeters).toBeCloseTo(25, 6);
    expect(byId.get('f10-ridge-rolling-meadow')?.nearestLateralMeters).toBeCloseTo(400, 6);
  });

  it('records where along the route the closest-in instance stands, for the lab to park beside it', () => {
    // The oak 25 m off the line stands by the 500 m sample; the one 90 m off
    // is nearer the start but further out, so it is not the one to frame.
    const plan = planSceneryStream([{ id: 'e04-english-oak', instancePositions: [[90, 0, -200], [25, 0, -470]] }], samples);
    expect(plan[0]?.nearestLateralAlongMeters).toBe(500);
    // And where it stands, for the lab's aimed shot (`cameraAim`).
    expect(plan[0]?.nearestXZ).toEqual([25, -470]);
    expect(plan[0]?.triggerDistanceMeters).toBe(200);
  });

  it('fetches HQ only where the HQ ring can reach an instance, and never for a silhouette', () => {
    expect(wantsHqRung('e04-english-oak', { nearestLateralMeters: 25 })).toBe(true);
    expect(wantsHqRung('e04-english-oak', { nearestLateralMeters: SCENERY_HQ_FETCH_LATERAL_METRES })).toBe(true);
    expect(wantsHqRung('f46-hill-ridge-far', { nearestLateralMeters: SCENERY_HQ_FETCH_LATERAL_METRES + 1 })).toBe(false);
    expect(wantsHqRung('f46-hill-ridge-far@far', { nearestLateralMeters: 0 })).toBe(false);
    expect(wantsHqRung('f12-bluff-steep@mid', undefined)).toBe(false);
    // No plan entry or no lateral: keep the old behaviour.
    expect(wantsHqRung('a08-umpire-launch', undefined)).toBe(true);
    expect(SCENERY_HQ_FETCH_LATERAL_METRES).toBeGreaterThan(SCENERY_LOD0_HQ_METRES);
  });
});
