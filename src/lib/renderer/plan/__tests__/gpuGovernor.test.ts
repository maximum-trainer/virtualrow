import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DETAIL_SHED_SCALE,
  GOVERNOR_SETTLE_MS,
  PROBE_MS,
  GOVERNOR_WINDOW_MS,
  RENDER_SCALE_STEPS,
  TARGET_FRAME_MS,
  createDisplayInterval,
  createGpuGovernor,
  type GovernorAction,
  type GpuGovernor,
} from '../gpuGovernor';

/** Feed `ms` of frames at `dtMs` apart, each costing `gpuMs` + `cpuMs`. Returns the actions taken. */
const run = (
  g: GpuGovernor,
  start: number,
  ms: number,
  frame: { dtMs: number; gpuMs: number; cpuMs: number },
): { end: number; actions: { at: number; action: GovernorAction }[] } => {
  const actions: { at: number; action: GovernorAction }[] = [];
  let t = start;
  while (t < start + ms) {
    t += frame.dtMs;
    const action = g.sample({ nowMs: t, ...frame });
    if (action) actions.push({ at: t, action });
  }
  return { end: t, actions };
};

const heavy = { dtMs: 16.7, gpuMs: 40, cpuMs: 3 };
const light = { dtMs: 16.7, gpuMs: 8, cpuMs: 3 };

describe('GPU-time governor (#1187 FR5)', () => {
  it('starts at full scale with nothing shed', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(g.renderScale).toBe(1);
    expect(g.cascadesShed).toBe(0);
    expect(g.tierDropDue).toBe(false);
    expect(g.steps).toBe(0);
  });

  // Laptop, 11 Dec: an RTX 2070 at 5 ms of GPU and 11–13 ms of CPU was scaled to
  // 0.7 when the budget read GPU + CPU. A smaller picture cannot cut CPU time;
  // that is #1149's CPU governor's to handle.
  it('leaves a CPU-heavy frame alone when the GPU has headroom', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(run(g, 0, 30_000, { dtMs: 16.7, gpuMs: 5.5, cpuMs: 13 }).actions).toEqual([]);
    expect(g.renderScale).toBe(1);
  });

  it('leaves a frame inside the budget alone', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(run(g, 0, 60_000, light).actions).toEqual([]);
    expect(g.renderScale).toBe(1);
  });

  it('Scenario: 40 ms of GPU at scale 1.0 is at 0.85 or lower within 5 s, with no tier change yet', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    run(g, 0, GOVERNOR_WINDOW_MS + 20, heavy);
    expect(g.renderScale).toBeLessThanOrEqual(0.85);
    expect(g.tierDropDue).toBe(false);
  });

  it('steps down in order: scale 0.85, scale 0.7, shed a cascade, then a tier', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    const { actions } = run(g, 0, 60_000, heavy);
    expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'shed-cascade', 'tier-drop']);
    expect(g.renderScale).toBe(RENDER_SCALE_STEPS[RENDER_SCALE_STEPS.length - 1]);
    expect(g.tierDropDue).toBe(true);
    expect(g.steps).toBe(4);
  });

  it('#1629 — laptop pass 3: Intel high at 0.7 costing 22–26 ms holds 30 fps, so the ladder ends without a drop', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    const { actions } = run(g, 0, 60_000, { dtMs: 16.7, gpuMs: 26, cpuMs: 0 });
    expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'shed-cascade']);
    expect(g.tierDropDue).toBe(false);
  });

  it('#1629 — a row that misses 30 fps even at the lowest scale still drops a tier', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    const { actions } = run(g, 0, 60_000, { dtMs: 16.7, gpuMs: 36, cpuMs: 0 });
    expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'shed-cascade', 'tier-drop']);
  });

  it('skips cascade shedding where shadows were not measured to cost GPU time', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { actions } = run(g, 0, 60_000, heavy);
    expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'tier-drop']);
  });

  it('restores a shed cascade that saved nothing, and moves on to the tier', () => {
    // Pixel-bound: shedding a cascade changes nothing (the Intel gen-9 measurement).
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    const { actions } = run(g, 0, 60_000, heavy);
    expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'shed-cascade', 'tier-drop']);
    expect(g.cascadesShed).toBe(0);
  });

  it('keeps a shed cascade that brought the frame inside the budget', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    let t = 0;
    const steps: GovernorAction[] = [];
    while (t < 60_000) {
      t += 16.7;
      // Shadows are 5 ms of this frame: over budget until a cascade is shed.
      const gpuMs = g.cascadesShed > 0 ? 12 : 17;
      const a = g.sample({ nowMs: t, dtMs: 16.7, gpuMs, cpuMs: 3 });
      if (a) steps.push(a);
    }
    expect(steps).toEqual(['scale-down', 'scale-down', 'shed-cascade']);
    expect(g.cascadesShed).toBe(1);
    expect(g.tierDropDue).toBe(false);
  });

  it('never changes direction mid-row, and never steps twice within 5 s', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 2, max: 60, noNaN: true }), { minLength: 50, maxLength: 3000 }), (gpu) => {
        const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
        let t = 0;
        let lastScale = g.renderScale;
        let lastStep = -Infinity;
        for (const gpuMs of gpu) {
          t += 16.7;
          const a = g.sample({ nowMs: t, dtMs: 16.7, gpuMs, cpuMs: 2 });
          expect(g.renderScale).toBeLessThanOrEqual(lastScale);
          lastScale = g.renderScale;
          if (a) {
            expect(t - lastStep).toBeGreaterThanOrEqual(GOVERNOR_WINDOW_MS);
            lastStep = t;
          }
        }
      }),
    );
  });

  it('recovers one scale step between rows when the last row had headroom', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { end } = run(g, 0, GOVERNOR_SETTLE_MS + GOVERNOR_WINDOW_MS, heavy);
    expect(g.renderScale).toBe(0.85);
    const after = run(g, end, 20_000, { dtMs: 16.7, gpuMs: 4, cpuMs: 2 });
    g.beginRow(after.end);
    expect(g.renderScale).toBe(1);
  });

  it('holds the scale between rows when the last row was near its budget', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { end } = run(g, 0, GOVERNOR_SETTLE_MS + GOVERNOR_WINDOW_MS, heavy);
    const after = run(g, end, 20_000, { dtMs: 16.7, gpuMs: 12, cpuMs: 3 });
    g.beginRow(after.end);
    expect(g.renderScale).toBe(0.85);
  });

  it('clears a delivered tier drop at the next row, keeping the scale until the scene is rebuilt', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { end } = run(g, 0, 60_000, heavy);
    expect(g.tierDropDue).toBe(true);
    g.beginRow(end);
    expect(g.tierDropDue).toBe(false);
    expect(g.renderScale).toBe(0.7);
  });

  it('ignores the settle period after a reset (a resize, a resume, the first frames)', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { end } = run(g, 0, GOVERNOR_WINDOW_MS - 100, heavy);
    g.reset(end);
    const { actions } = run(g, end, GOVERNOR_WINDOW_MS - 50, heavy);
    expect(actions).toEqual([]);
  });

  describe('without timestamp-query (case 5)', () => {
    it('reads the rAF interval: a 60 Hz display holding 60 fps is left alone', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
      expect(run(g, 0, 30_000, { dtMs: 16.7, gpuMs: 0, cpuMs: 4 }).actions).toEqual([]);
    });

    it('a 30 Hz display holding its own rate is left alone', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
      expect(run(g, 0, 30_000, { dtMs: 33.4, gpuMs: 0, cpuMs: 4 }).actions).toEqual([]);
    });

    it('a 60 Hz display missing every other vsync steps down', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
      let t = 0;
      const steps: GovernorAction[] = [];
      for (let i = 0; i < 2000; i++) {
        const dtMs = i % 2 === 0 ? 16.7 : 50;
        t += dtMs;
        const a = g.sample({ nowMs: t, dtMs, gpuMs: 0, cpuMs: 4 });
        if (a) steps.push(a);
      }
      expect(steps[0]).toBe('scale-down');
    });
  });

  it('targets 60 fps on a 120 Hz display rather than 8.3 ms', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    expect(run(g, 0, 30_000, { dtMs: 8.3, gpuMs: TARGET_FRAME_MS - 4, cpuMs: 2 }).actions).toEqual([]);
  });

  // Laptop, 11 Dec (#1185 run): an RTX 2070 at high on the 29 Hz panel, 9–20 ms
  // of GPU, was scaled to 0.7. A 34 ms vsync shows no more frames for it: the
  // picture only got softer.
  it('budgets a display slower than 60 Hz by its own interval: 20 ms of GPU at 29 Hz is left alone', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(run(g, 0, 30_000, { dtMs: 34.5, gpuMs: 20, cpuMs: 4 }).actions).toEqual([]);
    expect(g.renderScale).toBe(1);
  });

  // Laptop, 11 Dec (608f87ac): after each ~400 ms stall the next rAF came 8 ms
  // later, and the shortest interval pinned the budget back to 16.7 ms.
  it('is not fooled by the short rAF interval that follows a stall on a 29 Hz panel', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    let t = 0;
    const actions: GovernorAction[] = [];
    for (let i = 0; i < 900; i++) {
      // Every 60th frame stalls 400 ms; the frame after it lands 8 ms later.
      const dtMs = i % 60 === 0 ? 400 : i % 60 === 1 ? 8 : 34.5;
      t += dtMs;
      const a = g.sample({ nowMs: t, dtMs, gpuMs: 20, cpuMs: 4 });
      if (a) actions.push(a);
    }
    expect(actions).toEqual([]);
  });

  it('a 60 Hz panel missing some vsyncs still reads as 60 Hz', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    let t = 0;
    const actions: GovernorAction[] = [];
    for (let i = 0; i < 600; i++) {
      const dtMs = i % 3 === 0 ? 16.7 : 33.4;
      t += dtMs;
      const a = g.sample({ nowMs: t, dtMs, gpuMs: 20, cpuMs: 4 });
      if (a) actions.push(a);
    }
    expect(actions[0]).toBe('scale-down');
  });

  it('still steps at 29 Hz when the GPU cannot finish inside one vsync', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { actions } = run(g, 0, GOVERNOR_WINDOW_MS + 50, { dtMs: 69, gpuMs: 45, cpuMs: 4 });
    // The rAF interval is two vsyncs here, but the display interval read is capped at 34 ms.
    expect(actions.map((a) => a.action)).toEqual(['scale-down']);
  });

  it('the same 20 ms of GPU on a 60 Hz display steps down', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false });
    const { actions } = run(g, 0, GOVERNOR_WINDOW_MS + 50, { dtMs: 16.7, gpuMs: 20, cpuMs: 4 });
    expect(actions.map((a) => a.action)).toEqual(['scale-down']);
  });

  describe('at the lowest tier (laptop, Intel basic flagged a drop it could not take)', () => {
    it('ends the ladder at the last scale step without asking for a tier', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, canDropTier: false });
      const { actions } = run(g, 0, 60_000, heavy);
      expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down']);
      expect(g.tierDropDue).toBe(false);
      expect(g.renderScale).toBe(0.7);
    });

    it('still sheds a cascade, and puts it back if it saved nothing', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, canDropTier: false });
      const { actions } = run(g, 0, 60_000, heavy);
      expect(actions.map((a) => a.action)).toEqual(['scale-down', 'scale-down', 'shed-cascade']);
      expect(g.cascadesShed).toBe(0);
      expect(g.tierDropDue).toBe(false);
    });

    it('the probe scales but flags no tier drop', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true, canDropTier: false });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 16.7, gpuMs: 20, cpuMs: 0 });
      expect(g.renderScale).toBe(0.85);
      expect(g.probeTierDrop).toBe(false);
    });
  });

  describe('the warm-up probe (#1187 FR6)', () => {
    const probe = (gpuMs: number) => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      const { actions } = run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 16.7, gpuMs, cpuMs: 0 });
      return { g, actions };
    };

    it('Scenario: 30 ms at medium is over the 60 Hz budget, so it softens, but holds 30 fps and keeps its tier (#1629)', () => {
      const { g } = probe(30);
      expect(g.renderScale).toBeLessThan(1);
      expect(g.probeTierDrop).toBe(false);
    });

    it('Scenario: 36 ms at medium misses 30 fps, so the next row starts a tier lower (#1629)', () => {
      // Measured at full scale, as drawn: no credit for a softer picture (laptop pass 3:
      // Intel gen-9 at 0.7 still cost 22–26 ms, far above the pixel-count guess).
      const { g } = probe(36);
      expect(g.probeTierDrop).toBe(true);
    });

    it('judges the tier drop by the warm-up median, not upload spikes (#1629, Intel gen-9 laptop)', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      let t = 0;
      let i = 0;
      while (t < GOVERNOR_SETTLE_MS + PROBE_MS + 100) {
        // Median 30 ms, with one 70 ms upload frame in ten.
        g.sample({ nowMs: t, dtMs: 16.7, gpuMs: i % 10 === 0 ? 70 : 30, cpuMs: 0 });
        t += 16.7;
        i += 1;
      }
      expect(g.probeTierDrop).toBe(false);
    });

    it('jumps straight to the render scale the pixel cost says fits, without waiting out 5 s windows', () => {
      // 30 ms × 0.7² = 14.7 ms fits; 30 × 0.85² = 21.7 ms does not.
      const { g } = probe(30);
      expect(g.renderScale).toBe(0.7);
    });

    it('takes one step where one is enough', () => {
      // 20 × 0.85² = 14.5 ms fits.
      const { g } = probe(20);
      expect(g.renderScale).toBe(0.85);
      expect(g.probeTierDrop).toBe(false);
    });

    it('leaves a scene that fits at full scale alone', () => {
      const { g, actions } = probe(12);
      expect(g.renderScale).toBe(1);
      expect(g.probeTierDrop).toBe(false);
      expect(actions).toEqual([]);
    });

    it('does not probe without GPU timestamps: loading-screen frame intervals mean nothing', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 60, gpuMs: 0, cpuMs: 2 });
      expect(g.probeTierDrop).toBe(false);
      expect(g.renderScale).toBe(1);
    });

    it('probes against the display interval: 25 ms at 29 Hz is not over budget', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 34.5, gpuMs: 25, cpuMs: 0 });
      expect(g.probeTierDrop).toBe(false);
      expect(g.renderScale).toBe(1);
    });

    it('reports the full-scale warm-up cost and its budget once the window closes', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS - 100, { dtMs: 16.7, gpuMs: 30, cpuMs: 0 });
      expect(g.probeResult).toBeNull();
      run(g, GOVERNOR_SETTLE_MS + PROBE_MS - 100, 200, { dtMs: 16.7, gpuMs: 30, cpuMs: 0 });
      expect(g.probeResult?.p95Ms).toBe(30);
      // The display interval read from 16.7 ms frames.
      expect(g.probeResult?.budgetMs).toBeCloseTo(16.7, 5);
    });

    // #1629 — laptop, 21 Dec: Intel's medium warm-up had a median of 32–39 ms
    // but a p95 of 50–64 ms from a few ~70 ms upload frames. The tier search
    // reads the median; the p95 still drives the governor's own scale step.
    it('reports the warm-up median beside its p95', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      let t = 0;
      let i = 0;
      while (t < GOVERNOR_SETTLE_MS + PROBE_MS + 100) {
        g.sample({ nowMs: t, dtMs: 16.7, gpuMs: i % 10 === 0 ? 70 : 30, cpuMs: 0 });
        t += 16.7;
        i += 1;
      }
      expect(g.probeResult?.p95Ms).toBe(70);
      expect(g.probeResult?.p50Ms).toBe(30);
    });

    // #1691 FR3 — no `timestamp-query` (Safari, some Android drivers): the
    // warm-up is read from rAF frame intervals instead, and says so.
    it('reports an untimed warm-up from its frame intervals, marked as frames', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 16.7, gpuMs: 0, cpuMs: 2 });
      expect(g.probeResult?.source).toBe('frames');
      expect(g.probeResult?.p50Ms).toBeCloseTo(16.7, 5);
      expect(g.probeResult?.p95Ms).toBeCloseTo(16.7, 5);
      // Held to the display itself, not the untimed fallback's 1.25x tolerance.
      expect(g.probeResult?.budgetMs).toBeCloseTo(16.7, 5);
    });

    it('a frame-timed warm-up reads its median: a few loading hitches do not set it', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      let t = 0;
      let i = 0;
      while (t < GOVERNOR_SETTLE_MS + PROBE_MS + 100) {
        const dtMs = i % 10 === 0 ? 120 : 33.4;
        t += dtMs;
        g.sample({ nowMs: t, dtMs, gpuMs: 0, cpuMs: 0 });
        i += 1;
      }
      expect(g.probeResult?.source).toBe('frames');
      expect(g.probeResult?.p50Ms).toBeCloseTo(33.4, 5);
    });

    it('a GPU-timed warm-up is marked as gpu', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 16.7, gpuMs: 10, cpuMs: 0 });
      expect(g.probeResult?.source).toBe('gpu');
    });

    // Laptop, 11 Dec (90bede5f): each candidate scene's governor started with
    // no rAF intervals, read the 29 Hz panel as 60 Hz, and rejected Intel's
    // low tier at 24 ms.
    it('judges a rebuilt scene against the display the scenes before it measured', () => {
      const display = createDisplayInterval();
      for (let i = 0; i < 200; i++) display.record(34.5);
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true, display });
      // A loading scene: slow, uneven frames.
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 90, gpuMs: 24, cpuMs: 0 });
      expect(g.probeResult?.budgetMs).toBeCloseTo(34, 0);
      expect(g.probeTierDrop).toBe(false);
    });

    it('waits for the display to be known before it judges', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      // 300 ms frames: 8 intervals by the end of the window, not enough to read the display.
      run(g, 0, GOVERNOR_SETTLE_MS + PROBE_MS + 50, { dtMs: 300, gpuMs: 20, cpuMs: 0 });
      expect(g.probeResult).toBeNull();
      run(g, GOVERNOR_SETTLE_MS + PROBE_MS + 50, 2_000, { dtMs: 34.5, gpuMs: 20, cpuMs: 0 });
      expect(g.probeResult?.budgetMs).toBeCloseTo(34, 0);
    });

    it('carries on with the normal ladder after the probe', () => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, probe: true });
      const { actions } = run(g, 0, 30_000, { dtMs: 16.7, gpuMs: 60, cpuMs: 0 });
      // 60 × 0.49 = 29 ms: nothing fits, so the probe takes scale to 0.7 and the ladder asks for the tier.
      expect(g.renderScale).toBe(0.7);
      expect(actions.map((a) => a.action)).toContain('tier-drop');
    });
  });
});

// #1149 FR5 / D1149-a (maintainer, 12-11): a CPU p95 over the tier's budget for
// 10 s asks for a tier drop through this governor's own tier-drop path. One
// tier, never raised, and the render scale (which cannot buy back CPU time)
// is left alone.
describe('CPU overload drops a tier through the governor (#1149 FR5)', () => {
  const cpuHeavy = { dtMs: 16.7, gpuMs: 6, cpuMs: 20 }; // medium budget p95 14 ms
  const cpuFine = { dtMs: 16.7, gpuMs: 6, cpuMs: 9 };

  it('drops a tier after a sustained 10 s breach, and only once', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, tier: 'medium' });
    const early = run(g, 0, GOVERNOR_SETTLE_MS + 9_000, cpuHeavy);
    expect(early.actions).toEqual([]);
    const later = run(g, early.end, 4_000, cpuHeavy);
    expect(later.actions.map((a) => a.action)).toEqual(['tier-drop']);
    expect(g.tierDropDue).toBe(true);
    expect(g.cpuTierDrop).toBe(true);
    expect(g.renderScale).toBe(1);
    expect(g.cascadesShed).toBe(0);
    expect(run(g, later.end, 20_000, cpuHeavy).actions).toEqual([]);
  });

  it('a CPU inside budget never asks', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, tier: 'medium' });
    expect(run(g, 0, 30_000, cpuFine).actions).toEqual([]);
    expect(g.tierDropDue).toBe(false);
  });

  it('a recovery inside the 10 s resets the clock', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, tier: 'medium' });
    let t = run(g, 0, GOVERNOR_SETTLE_MS + 8_000, cpuHeavy).end;
    t = run(g, t, 3_000, cpuFine).end;
    expect(run(g, t, 8_000, cpuHeavy).actions).toEqual([]);
  });

  it('at basic there is no tier below to ask for', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, tier: 'basic', canDropTier: false });
    expect(run(g, 0, 30_000, { dtMs: 16.7, gpuMs: 6, cpuMs: 30 }).actions).toEqual([]);
    expect(g.tierDropDue).toBe(false);
  });

  it('without a tier the governor stays GPU-only, as before', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(run(g, 0, 30_000, cpuHeavy).actions).toEqual([]);
  });

  it('a new row clears the CPU breach clock', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, tier: 'high' });
    const t = run(g, 0, GOVERNOR_SETTLE_MS + 9_000, { dtMs: 16.7, gpuMs: 6, cpuMs: 30 }).end;
    g.beginRow(t);
    expect(run(g, t, 9_500, { dtMs: 16.7, gpuMs: 6, cpuMs: 30 }).actions).toEqual([]);
  });
});

// `governor-detail` — before the picture softens, small ground detail (scrub,
// flower patches, boulders) is drawn to a shorter distance: the planted
// slopes by a bridge cost 0.2 ms on the laptop and more on a phone.
describe('GPU-time governor: shedding ground detail (governor-detail)', () => {
  it('draws detail to its full distance until a step is needed, and only when asked', () => {
    const off = createGpuGovernor({ nowMs: 0, canShedCascades: true });
    expect(off.detailScale).toBe(1);
    expect(run(off, 0, 60_000, heavy).actions.map((a) => a.action)).not.toContain('shed-detail');
    expect(off.detailScale).toBe(1);
    const on = createGpuGovernor({ nowMs: 0, canShedCascades: true, canShedDetail: true });
    run(on, 0, 60_000, light);
    expect(on.detailScale).toBe(1);
  });

  it('sheds detail first, then steps down as before: scale, scale, cascade, tier', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, canShedDetail: true });
    const { actions } = run(g, 0, 80_000, heavy);
    expect(actions.map((a) => a.action)).toEqual(['shed-detail', 'scale-down', 'scale-down', 'shed-cascade', 'tier-drop']);
    expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
    expect(g.steps).toBe(5);
  });

  it('the detail step does not hold back the scale step a window', () => {
    // The detail limit comes in no faster than the boat (27 s for 125 m in a
    // real ride), so a 5 s window could never judge it: an over-budget frame
    // gets its scale step at the next evaluation, not a window later.
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, canShedDetail: true });
    const { actions } = run(g, 0, GOVERNOR_SETTLE_MS + GOVERNOR_WINDOW_MS + 500, heavy);
    expect(actions.map((a) => a.action)).toEqual(['shed-detail', 'scale-down']);
    expect(actions[1]!.at - actions[0]!.at).toBeLessThan(500);
    expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
    expect(g.renderScale).toBe(0.85);
  });

  it('the render scale steps down when it would without governor-detail (a boat at rest sheds no detail)', () => {
    const at = (canShedDetail: boolean): number => {
      const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, canShedDetail });
      const first = run(g, 0, 20_000, heavy).actions.find((a) => a.action === 'scale-down');
      return first!.at;
    };
    expect(at(true) - at(false)).toBeLessThan(500);
  });

  it('gives the scale back before the detail between rows, one step a row', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, canShedDetail: true });
    // Two steps, a quarter second apart; the heavy frames end inside the next settle.
    let t = run(g, 0, GOVERNOR_SETTLE_MS + GOVERNOR_WINDOW_MS + 400, heavy).end;
    expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
    expect(g.renderScale).toBe(0.85);
    const roomy = { dtMs: 16.7, gpuMs: 4, cpuMs: 2 };
    t = run(g, t, 20_000, roomy).end;
    g.beginRow(t);
    expect(g.renderScale).toBe(1);
    expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
    t = run(g, t, 20_000, roomy).end;
    g.beginRow(t);
    expect(g.detailScale).toBe(1);
  });

  it('holds the shed detail between rows when the last row was near its budget', () => {
    const g = createGpuGovernor({ nowMs: 0, canShedCascades: false, canShedDetail: true });
    const { end } = run(g, 0, GOVERNOR_SETTLE_MS + GOVERNOR_WINDOW_MS, heavy);
    const after = run(g, end, 20_000, { dtMs: 16.7, gpuMs: 12, cpuMs: 3 });
    g.beginRow(after.end);
    expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
  });

  it('law: the detail scale is always full or shed, and never comes back mid-row', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 1, max: 60, noNaN: true }), { minLength: 50, maxLength: 400 }), (gpu) => {
        const g = createGpuGovernor({ nowMs: 0, canShedCascades: true, canShedDetail: true });
        let t = 0;
        let shed = false;
        for (const gpuMs of gpu) {
          t += 50;
          g.sample({ nowMs: t, dtMs: 16.7, gpuMs, cpuMs: 2 });
          expect([1, DETAIL_SHED_SCALE]).toContain(g.detailScale);
          if (shed) expect(g.detailScale).toBe(DETAIL_SHED_SCALE);
          shed = g.detailScale !== 1;
        }
      }),
      { numRuns: 60 },
    );
  });
});
