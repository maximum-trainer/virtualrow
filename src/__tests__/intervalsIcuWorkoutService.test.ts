import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IntervalsIcuWorkoutService } from '../lib/adapters/intervalsIcuWorkoutService';

describe('IntervalsIcuWorkoutService', () => {
  const service = new IntervalsIcuWorkoutService();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-04T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('loads and filters planned rowing workouts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ([
        {
          id: '1',
          activity_type: 'Rowing',
          workout_doc: {
            id: 'w1',
            name: '4x5min',
            steps: [
              { type: 'warmup', duration: 300, target_power: 180 },
              { type: 'interval', duration: 300, target_power: 240 },
            ],
          },
        },
        {
          id: '2',
          activity_type: 'Run',
          workout_doc: {
            id: 'w2',
            name: 'Tempo Run',
            steps: [{ type: 'work', duration: 1200 }],
          },
        },
      ]),
    } as Response);

    const plans = await service.fetchPlannedRowingWorkouts('token', 'i123');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(plans).toHaveLength(1);
    expect(plans[0]!.name).toBe('4x5min');
    expect(plans[0]!.blocks).toHaveLength(2);
    expect(plans[0]!.summary).toContain('@');
  });

  it('#1139 FR1 — maps intervals.icu cadence fields to a rate band', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ([
        {
          id: '1',
          activity_type: 'Rowing',
          workout_doc: {
            id: 'w-rate',
            name: 'UT2 r18-20',
            steps: [
              { type: 'work', duration: 1200, target_cadence_min: 18, target_cadence_max: 20 },
              { type: 'work', duration: 600, target_cadence: 22 },
              { type: 'work', duration: 600 },
            ],
          },
        },
      ]),
    } as Response);

    const plans = await service.fetchPlannedRowingWorkouts('token', 'i123');
    expect(fetchSpy).toHaveBeenCalled();
    const blocks = plans[0]!.blocks;
    expect(blocks[0]!.targetRateMin).toBe(18);
    expect(blocks[0]!.targetRateMax).toBe(20);
    // A single target_cadence becomes a one-spm band.
    expect(blocks[1]!.targetRateMin).toBe(22);
    expect(blocks[1]!.targetRateMax).toBe(22);
    expect(blocks[2]!.targetRateMin).toBeUndefined();
    expect(blocks[2]!.targetRateMax).toBeUndefined();

    const structured = service.toStructuredWorkout(plans[0]!);
    expect(structured.segments[0]!.targetRateMin).toBe(18);
    expect(structured.segments[0]!.targetRateMax).toBe(20);
  });

  it('maps a workout plan to a structured workout', () => {
    const structured = service.toStructuredWorkout({
      id: 'w1',
      name: 'Power Ladder',
      summary: '3 steps @ ~220W',
      source: 'intervals.icu',
      blocks: [
        { id: 'a', type: 'work', label: 'Step 1', durationSec: 120, targetPowerWatts: 220 },
        { id: 'b', type: 'rest', label: 'Recovery', durationSec: 60 },
      ],
      totalDurationSec: 180,
    });

    expect(structured.id).toBe('icu-plan-w1');
    expect(structured.totalDuration).toBe(180);
    expect(structured.targetMetric).toBe('power');
    expect(structured.segments).toHaveLength(2);
  });

  it('throws a user-facing error when planned workouts cannot be loaded', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
    } as Response);

    await expect(service.fetchPlannedRowingWorkouts('token', 'i123')).rejects.toThrow(
      'Unable to load planned workouts (500).',
    );
  });

  it('uses the requested daysAhead window when querying planned workouts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => [],
    } as Response);

    await service.fetchPlannedRowingWorkouts('token', 'i123', 14);

    const endpoint = String(fetchSpy.mock.calls[0]?.[0] ?? '');
    expect(endpoint).toContain('oldest=2026-07-04');
    expect(endpoint).toContain('newest=2026-07-18');
  });

  it('retries with i-prefixed athlete ID when numeric athlete ID returns 404', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      } as Response);

    await service.fetchPlannedRowingWorkouts('token', '123');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? '')).toContain('/api/v1/athlete/123/events');
    expect(String(fetchSpy.mock.calls[1]?.[0] ?? '')).toContain('/api/v1/athlete/i123/events');
  });
});
