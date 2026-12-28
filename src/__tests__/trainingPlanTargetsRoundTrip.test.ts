// #1674 AC8/AC16 — the targets a plan pushes come back into VirtualRow: the
// workout_doc intervals.icu really built from each description (recorded
// 2026-12-28) loads through "Load today's workout" with every step, its rate
// band, heart-rate zone (as bpm with the athlete's zones) and pace band.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/intervals-icu/training-plan-targets.events.json';
import { IntervalsIcuWorkoutService } from '../lib/adapters/intervalsIcuWorkoutService';
import { expandRepeats, validateWorkout } from '../lib/utils/workoutPlan';
import { parsePlan } from '../lib/domain/trainingPlanFormat';
import { sessionText } from '../lib/domain/trainingPlanSchedule';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';

const ZONES = [130, 145, 160, 172, 185];

async function load(name: string): Promise<StructuredWorkout> {
  const event = fixture.events.find((e) => e.name === `Plan probe: ${name}`);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([event]), { status: 200 })));
  const svc = new IntervalsIcuWorkoutService();
  const plans = await svc.fetchPlannedRowingWorkouts('token', 'i1', 7);
  expect(plans).toHaveLength(1);
  return svc.toStructuredWorkout(plans[0]!, ZONES);
}
const only = (w: StructuredWorkout): WorkoutSegment => {
  expect(w.segments).toHaveLength(1);
  return w.segments[0]!;
};

afterEach(() => vi.unstubAllGlobals());

describe('#1674 plan targets round trip', () => {
  it('stroke rate band', async () => {
    expect(only(await load('rate'))).toMatchObject({ duration: 600, targetRateMin: 20, targetRateMax: 22 });
  });
  it('heart-rate zone → bpm band from the athlete zones', async () => {
    expect(only(await load('hr'))).toMatchObject({ targetHeartRateMin: 130, targetHeartRateMax: 145, intensity: 'zone2' });
    expect(only(await load('hr-band+rate'))).toMatchObject({ targetHeartRateMin: 130, targetHeartRateMax: 160, targetRateMin: 20, targetRateMax: 22, intensity: 'zone3' });
  });
  it('pace → a band around the split; a pace band kept as given', async () => {
    expect(only(await load('pace'))).toMatchObject({ targetPaceMin: 120, targetPaceMax: 130 });
    expect(only(await load('pace-band'))).toMatchObject({ targetPaceMin: 120, targetPaceMax: 125 });
  });
  it('heart rate and pace together, and distance + pace + rate', async () => {
    expect(only(await load('hr+pace'))).toMatchObject({ targetHeartRateMin: 130, targetHeartRateMax: 145, targetPaceMin: 120, targetPaceMax: 130 });
    expect(only(await load('dist+pace+rate'))).toMatchObject({ distance: 2000, targetPaceMin: 120, targetPaceMax: 130, targetRateMin: 24, targetRateMax: 26 });
  });
  it('a whole session keeps every step, repeat and target', async () => {
    const w = await load('full');
    expect(validateWorkout(w).valid).toBe(true);
    const segs = expandRepeats(w.segments);
    expect(segs.map((s) => s.type)).toEqual(['warmup', 'work', 'rest', 'work', 'rest', 'work', 'rest', 'work', 'rest', 'cooldown']);
    expect(segs[0]).toMatchObject({ duration: 600, targetRateMin: 18, targetRateMax: 20, targetHeartRateMin: 111, targetHeartRateMax: 130 });
    expect(segs[1]).toMatchObject({ duration: 180, targetRateMin: 24, targetRateMax: 24, targetHeartRateMin: 145, targetHeartRateMax: 160 });
    expect(segs[2]).toMatchObject({ duration: 120 });
    expect(segs[2]?.targetHeartRateMin).toBeUndefined();
  });
  it('without zones a heart-rate step still sets the intensity, with no bpm band', async () => {
    const event = fixture.events.find((e) => e.name === 'Plan probe: hr');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([event]), { status: 200 })));
    const svc = new IntervalsIcuWorkoutService();
    const [plan] = await svc.fetchPlannedRowingWorkouts('token', 'i1', 7);
    const seg = svc.toStructuredWorkout(plan!).segments[0];
    expect(seg?.intensity).toBe('zone2');
    expect(seg?.targetHeartRateMin).toBeUndefined();
  });
  it('the compiled text uses exactly the syntax these events were built from', () => {
    const r = parsePlan('id: p\nname: P\ndistance: 2k\nlevel: beginner\nweeks: 1\nsessions-per-week: 1\ndescription: d\n\n# Week 1\n## Session 1: Full\n- 10m warmup @18-20spm Z1\n4x\n  - 3m work @24spm Z3\n  - 2m rest @18spm\n- 5m cooldown @18spm\n');
    if (!r.ok) throw new Error('parse');
    const full = fixture.events.find((e) => e.name === 'Plan probe: full');
    expect(sessionText(r.plan.schedule[0]!.sessions[0]!, { targets: { rate: true, hr: true, pace: false } })).toBe(full?.description);
  });
});
