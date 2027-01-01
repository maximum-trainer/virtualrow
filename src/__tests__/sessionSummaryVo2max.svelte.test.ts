// #1761 — VO2max through the summaries: shown (D4), sent with the upload as
// a description line and in the same single field write as FTP (D2).
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { Effect } from 'effect';

vi.mock('chart.js', () => {
  class Chart {
    static register() {}
    destroy() {}
  }
  const passthrough = {};
  return {
    Chart,
    CategoryScale: passthrough,
    Legend: passthrough,
    LinearScale: passthrough,
    LineController: passthrough,
    LineElement: passthrough,
    PointElement: passthrough,
    Tooltip: passthrough,
  };
});

import Harness from './fixtures/SessionSummaryHarness.svelte';
import type { RowVo2max } from '../lib/domain/rowVo2max';
import type { ActivitySample, WorkoutSession } from '../lib/types/index';

const samples = (seconds: number, watts: number): ActivitySample[] =>
  Array.from({ length: seconds }, (_, t) => ({ t, distance: t * 4.4, pace: 114, power: watts, cadence: 26 }));

const session = (overrides: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 'vo2-1',
  routeId: 'r1',
  routeName: 'Charles',
  startTime: new Date('2027-01-01T08:00:00Z'),
  duration: 1300,
  distance: 5720,
  averagePace: 114,
  calories: 300,
  splits: [],
  isActive: false,
  samples: samples(1300, 240),
  ...overrides,
});

const uploaded = () =>
  vi.fn((..._args: unknown[]) =>
    Effect.succeed({ status: 'uploaded' as const, activityId: 'i88', activityUrl: 'https://intervals.icu/activities/i88' }),
  );
const fields = () => ({ writeEstimates: vi.fn((..._args: unknown[]) => Effect.succeed('written' as const)) });
const rowingFtp = () => ({
  fetchRowingFtp: vi.fn(() => Effect.succeed({ id: '9', ftp: 215 })),
  saveRowingFtp: vi.fn(() => Effect.void),
});

const estimate: RowVo2max = { kind: 'estimate', estimate: { vo2max: 55.44, method: 'concept2', blocks: [55.1, 55.78] } };

describe('SessionSummary VO2max (#1761)', () => {
  it('waits for VO2max, then uploads both lines and writes both fields in one call', async () => {
    let release: (v: RowVo2max) => void = () => {};
    const vo2maxFor = vi.fn(() => new Promise<RowVo2max>((resolve) => (release = resolve)));
    const uploadActivity = uploaded();
    const activityFields = fields();
    render(Harness, { session: session(), onDone: vi.fn(), uploadActivity, activityFields, rowingFtp: rowingFtp(), vo2maxFor });
    await waitFor(() => expect(vo2maxFor).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(uploadActivity).not.toHaveBeenCalled();
    release(estimate);
    await waitFor(() => expect(activityFields.writeEstimates).toHaveBeenCalled());
    const sent = uploadActivity.mock.calls[0]![3];
    expect(sent).toEqual([
      expect.objectContaining({ field: 'VirtualRowFTP' }),
      expect.objectContaining({ field: 'VirtualRowVO2max', value: 55.44, method: 'Concept2 formula' }),
    ]);
    expect(activityFields.writeEstimates).toHaveBeenCalledTimes(1);
    expect(activityFields.writeEstimates).toHaveBeenCalledWith('i88', sent, expect.anything());
    expect(screen.getByTestId('session-summary-vo2max-value').textContent).toContain('55.4');
  });

  it('still uploads when VO2max fails, with no VO2max line', async () => {
    const uploadActivity = uploaded();
    render(Harness, {
      session: session(),
      onDone: vi.fn(),
      uploadActivity,
      activityFields: fields(),
      rowingFtp: rowingFtp(),
      vo2maxFor: () => Promise.reject(new Error('boom')),
    });
    await waitFor(() => expect(uploadActivity).toHaveBeenCalled());
    expect(uploadActivity.mock.calls[0]![3]).toEqual([expect.objectContaining({ field: 'VirtualRowFTP' })]);
    expect(screen.queryByTestId('session-summary-vo2max')).toBeNull();
  });

  it('shows what to add when the weight is missing', async () => {
    render(Harness, {
      session: session(),
      onDone: vi.fn(),
      uploadActivity: uploaded(),
      activityFields: fields(),
      rowingFtp: rowingFtp(),
      vo2maxFor: () => Promise.resolve({ kind: 'unavailable', reason: 'missing-weight' } as const),
    });
    expect(await screen.findByTestId('session-summary-vo2max-hint')).toBeTruthy();
  });
});

describe('GuestSessionSummary VO2max (#1761 D4)', () => {
  it('shows the estimate from the local profile and asks intervals.icu nothing', async () => {
    const { default: GuestSessionSummary } = await import('../lib/ui/GuestSessionSummary.svelte');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(GuestSessionSummary, {
      session: session({ isGuest: true }),
      onRowAgain: vi.fn(),
      onExit: vi.fn(),
      vo2maxFor: () => Promise.resolve(estimate),
    });
    expect((await screen.findByTestId('session-summary-vo2max-value')).textContent).toContain('55.4');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
