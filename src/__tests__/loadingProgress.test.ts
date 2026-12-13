import { describe, it, expect } from 'vitest';
import {
  LOAD_PHASES,
  TIER_PROBE_LABEL,
  describeLoadProgress,
  holdForTierProbe,
  progressFromReports,
  withPhaseCounts,
  type LoadPhaseKey,
} from '../lib/utils/loadingProgress';

/**
 * How much of the wait is done (#318).
 *
 * The stage used to show one line of static text, dismissed when the *code
 * chunk* resolved. Measured on the demo route, built app, software rasteriser:
 *
 *   0 ms      "Loading 3D view…" shown, Rower3D chunk requested
 *   ~690 ms   chunk arrives (1,145 kB) — and the message goes
 *   ~1,294 ms route geometry ready
 *   ~1,335 ms first frame
 *   ~3,247 ms scull-male.glb finishes (1,960 kB)
 *
 * So the rower was told the wait was over at 0.7 s and it ended at 3.2 s, with
 * the single largest download happening after the message had gone.
 *
 * The rule lives here as a pure function, like describeSceneHealth and
 * describeCrashEvidence: testable without a browser, and it cannot drift from
 * the component that renders it.
 */

const done = (...keys: LoadPhaseKey[]) => new Set<LoadPhaseKey>(keys);

describe('the phases of a route load', () => {
  it('are worth 100 between them', () => {
    // Anything else and the bar cannot reach its own end.
    const total = LOAD_PHASES.reduce((sum, phase) => sum + phase.weight, 0);
    expect(total).toBe(100);
  });

  it('are worth roughly what they cost the rower', () => {
    // The two big downloads are the crew's scull GLB (~2 MB) and the kit
    // models near the start (#726 FR1); neither may be a token sliver.
    const crew = LOAD_PHASES.find((p) => p.key === 'crew')!;
    const near = LOAD_PHASES.find((p) => p.key === 'scenery-near')!;
    expect(crew.weight).toBeGreaterThanOrEqual(25);
    expect(near.weight).toBeGreaterThanOrEqual(25);

    // And the frame, measured at 41 ms, must not be worth a quarter.
    const frame = LOAD_PHASES.find((p) => p.key === 'frame')!;
    expect(frame.weight).toBeLessThanOrEqual(10);
  });

  it('each say what they are, in words a rower would use', () => {
    for (const phase of LOAD_PHASES) {
      expect(phase.label.length, `${phase.key} has no label`).toBeGreaterThan(0);
      expect(phase.label, `${phase.key} reads like a variable name`).not.toMatch(/[_A-Z]{2,}/);
    }
  });
});

// #726 VP-08 FR1 — the engine reports each of these as it settles.
describe('the engine load phases (#726 FR1)', () => {
  it('are the boat, crew, flora atlas and near scenery, between the scene and the first frame', () => {
    expect(LOAD_PHASES.map((p) => p.key)).toEqual(['scene', 'boat', 'crew', 'atlas', 'scenery-near', 'frame']);
  });
});

describe('describeLoadProgress', () => {
  it('starts at zero, naming the first thing it is waiting for', () => {
    const state = describeLoadProgress(done());

    expect(state.percent).toBe(0);
    expect(state.phase).toBe(LOAD_PHASES[0]!.label);
    expect(state.complete).toBe(false);
  });

  it('adds a phase only once it has finished', () => {
    const scene = LOAD_PHASES.find((p) => p.key === 'scene')!;

    expect(describeLoadProgress(done('scene')).percent).toBe(scene.weight);
  });

  it('names what it is waiting for now, not what it just finished', () => {
    const state = describeLoadProgress(done('scene'));

    expect(state.phase).toBe(LOAD_PHASES[1]!.label);
  });

  it('reaches exactly 100 when every phase is done, and says so', () => {
    const state = describeLoadProgress(done(...LOAD_PHASES.map((p) => p.key)));

    expect(state.percent).toBe(100);
    expect(state.complete).toBe(true);
  });

  it('never reads 100 while anything is outstanding', () => {
    // The bar reaching its end before the scene is ready is the fault this
    // whole issue is about, in miniature.
    for (const phase of LOAD_PHASES) {
      const allButOne = LOAD_PHASES.filter((p) => p.key !== phase.key).map((p) => p.key);
      const state = describeLoadProgress(done(...allButOne));

      expect(state.percent, `${phase.key} outstanding and the bar read 100`).toBeLessThan(100);
      expect(state.complete).toBe(false);
    }
  });

  it('only ever moves forward as phases complete in order', () => {
    let previous = -1;
    const finished: LoadPhaseKey[] = [];

    for (const phase of LOAD_PHASES) {
      finished.push(phase.key);
      const { percent } = describeLoadProgress(done(...finished));
      expect(percent, `progress went backwards at ${phase.key}`).toBeGreaterThan(previous);
      previous = percent;
    }
  });

  it('counts a phase that finished out of order, rather than losing it', () => {
    // The boat can finish before the first frame on a warm cache. Progress is
    // the sum of what is done, not a pointer to how far along a list we are.
    const boat = LOAD_PHASES.find((p) => p.key === 'boat')!;

    expect(describeLoadProgress(done('boat')).percent).toBe(boat.weight);
  });

  it('is complete when a phase failed rather than finished', () => {
    // A boat that 503s must not leave the rower at 41% for ever. The row goes
    // on without it, so the wait is over (#266, #267 set the precedent).
    const state = describeLoadProgress(done('scene', 'crew', 'atlas', 'scenery-near', 'frame'), done('boat'));

    expect(state.complete).toBe(true);
    expect(state.percent).toBe(100);
    expect(state.failed).toEqual(['boat']);
  });

  it('names a failed phase so the stage can explain it', () => {
    const state = describeLoadProgress(done(), done('boat'));

    expect(state.failed).toContain('boat');
  });

  it('does not count a failed phase twice', () => {
    const state = describeLoadProgress(done('boat'), done('boat'));

    expect(state.percent).toBeLessThanOrEqual(100);
  });

  it('ignores a key it does not know', () => {
    // Defensive: a renamed phase must not silently push the bar past its end.
    const state = describeLoadProgress(new Set(['nonsense'] as unknown as LoadPhaseKey[]));

    expect(state.percent).toBe(0);
  });
});

// #726 VP-08 FR1 — the ride page turns the engine's phase reports into the bar.
describe('progressFromReports (#726 FR1)', () => {
  it('shows the bar until the engine has reported every phase', () => {
    const reports = new Map<string, 'done' | 'failed'>([['scene', 'done'], ['boat', 'done']]);
    const state = progressFromReports(reports, false);
    expect(state.complete).toBe(false);
    expect(state.phase).toBe('Loading the crew');
  });

  it('counts a failed phase as settled, and names it', () => {
    const reports = new Map<string, 'done' | 'failed'>(LOAD_PHASES.map((p) => [p.key, 'done'] as const));
    reports.set('boat', 'failed');
    const state = progressFromReports(reports, false);
    expect(state.complete).toBe(true);
    expect(state.failed).toEqual(['boat']);
  });

  it('ignores a phase the bar does not know', () => {
    const state = progressFromReports(new Map([['warp-drive', 'done']]), false);
    expect(state.percent).toBe(0);
  });

  it('is complete when the engine declined, so the needs-WebGPU screen shows alone', () => {
    expect(progressFromReports(new Map(), true).complete).toBe(true);
  });
});

describe('the tier probe holds the loading screen (#1187 FR6)', () => {
  const all = new Set<LoadPhaseKey>(LOAD_PHASES.map((p) => p.key));

  it('keeps the bar up after every phase settled while candidate tiers are timed', () => {
    const held = holdForTierProbe(describeLoadProgress(all), true);
    expect(held.complete).toBe(false);
    expect(held.phase).toBe(TIER_PROBE_LABEL);
    expect(held.percent).toBeLessThan(100);
  });

  it('lets the bar go once the probe is done', () => {
    expect(holdForTierProbe(describeLoadProgress(all), false).complete).toBe(true);
  });

  it('leaves a load still in progress as it is', () => {
    const partial = describeLoadProgress(new Set<LoadPhaseKey>(['scene']));
    expect(holdForTierProbe(partial, true)).toEqual(partial);
  });
});

describe('the bar shows the start-scenery count (#1221)', () => {
  const upToScenery = new Map<string, 'done' | 'failed'>([
    ['scene', 'done'],
    ['boat', 'done'],
    ['crew', 'done'],
    ['atlas', 'done'],
  ]);

  it('names how many start models are in, out of how many', () => {
    const p = withPhaseCounts(progressFromReports(upToScenery, false), new Map([['scenery-near', { done: 12, total: 34 }]]));
    expect(p.phase).toBe('Placing the scenery (12 of 34)');
  });

  it('fills the phase share in proportion, never reaching the next phase', () => {
    const before = progressFromReports(upToScenery, false).percent;
    const half = withPhaseCounts(progressFromReports(upToScenery, false), new Map([['scenery-near', { done: 17, total: 34 }]]));
    const all = withPhaseCounts(progressFromReports(upToScenery, false), new Map([['scenery-near', { done: 34, total: 34 }]]));
    const weight = LOAD_PHASES.find((ph) => ph.key === 'scenery-near')?.weight ?? 0;
    expect(half.percent).toBe(before + Math.floor(weight / 2));
    expect(all.percent).toBeLessThan(before + weight);
  });

  it('ignores a count for a phase that is not the one outstanding', () => {
    const base = progressFromReports(new Map(), false);
    expect(withPhaseCounts(base, new Map([['scenery-near', { done: 3, total: 9 }]]))).toEqual(base);
  });

  it('ignores an empty count and leaves a complete load alone', () => {
    const base = progressFromReports(upToScenery, false);
    expect(withPhaseCounts(base, new Map([['scenery-near', { done: 0, total: 0 }]]))).toEqual(base);
    const done = progressFromReports(new Map(LOAD_PHASES.map((ph) => [ph.key, 'done' as const])), false);
    expect(withPhaseCounts(done, new Map([['scenery-near', { done: 1, total: 2 }]]))).toEqual(done);
  });
});
