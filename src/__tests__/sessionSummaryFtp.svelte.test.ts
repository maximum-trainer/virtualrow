// #1762 — the FTP estimate through the signed-in session summary: shown,
// sent with the upload (description line) and written as one custom field.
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
import { FieldsRejected, type ActivityFieldsError, type ActivityFieldsWritten } from '../lib/adapters/intervalsIcuActivityFieldsService';
import type { ActivitySample, WorkoutSession } from '../lib/types/index';

const samples = (seconds: number, watts: number): ActivitySample[] =>
  Array.from({ length: seconds }, (_, t) => ({ t, distance: t * 4.4, pace: 114, power: watts, cadence: 26 }));

const session = (overrides: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 'ftp-1',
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
    Effect.succeed({ status: 'uploaded' as const, activityId: 'i77', activityUrl: 'https://intervals.icu/activities/i77' }),
  );

const fields = (outcome: Effect.Effect<ActivityFieldsWritten, ActivityFieldsError> = Effect.succeed('written')) => ({
  writeFields: vi.fn((..._args: unknown[]) => outcome),
});

const rowingFtp = () => ({
  fetchRowingFtp: vi.fn(() => Effect.succeed({ id: '9', ftp: 215 })),
  saveRowingFtp: vi.fn(() => Effect.void),
});

describe('SessionSummary FTP estimate (#1762)', () => {
  it('shows the estimate and sends it with the upload and as one field', async () => {
    const uploadActivity = uploaded();
    const activityFields = fields();
    render(Harness, { session: session(), onDone: vi.fn(), uploadActivity, activityFields, rowingFtp: rowingFtp() });
    expect(screen.getByTestId('session-summary-ftp').textContent).toMatch(/228\s*W/);
    await waitFor(() => expect(activityFields.writeFields).toHaveBeenCalled());
    const estimates = uploadActivity.mock.calls[0]![3];
    expect(estimates).toEqual([expect.objectContaining({ field: 'VirtualRowFTP', value: 228 })]);
    expect(activityFields.writeFields).toHaveBeenCalledWith('i77', { VirtualRowFTP: 228 }, expect.anything());
    expect(await screen.findByTestId('session-summary-ftp-prompt')).toBeTruthy();
  });

  it('keeps the upload reported as saved when the field write fails', async () => {
    const activityFields = fields(Effect.fail(new FieldsRejected({ httpStatus: 500, message: 'refused' })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(Harness, { session: session(), onDone: vi.fn(), uploadActivity: uploaded(), activityFields, rowingFtp: rowingFtp() });
    expect(await screen.findByText('Saved to intervals.icu.', { exact: false })).toBeTruthy();
    await waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  it('waits for estimatesReady before the upload reads the estimates', async () => {
    const uploadActivity = uploaded();
    let release: () => void = () => {};
    const estimatesReady = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    render(Harness, { session: session(), onDone: vi.fn(), uploadActivity, activityFields: fields(), rowingFtp: rowingFtp(), estimatesReady });
    await waitFor(() => expect(estimatesReady).toHaveBeenCalled());
    expect(uploadActivity).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(uploadActivity).toHaveBeenCalled());
  });

  it('shows no estimate and sends no field for a row under 2,000 m', async () => {
    const uploadActivity = uploaded();
    const activityFields = fields();
    render(Harness, {
      session: session({ distance: 1999 }),
      onDone: vi.fn(),
      uploadActivity,
      activityFields,
      rowingFtp: rowingFtp(),
    });
    expect(screen.queryByTestId('session-summary-ftp')).toBeNull();
    await waitFor(() => expect(uploadActivity).toHaveBeenCalled());
    expect(uploadActivity.mock.calls[0]![3]).toEqual([]);
  });
});

describe('GuestSessionSummary FTP estimate (#1762 AC7)', () => {
  it('shows the estimate with no save prompt and no network', async () => {
    const { default: GuestSessionSummary } = await import('../lib/ui/GuestSessionSummary.svelte');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(GuestSessionSummary, { session: session({ isGuest: true }), onRowAgain: vi.fn(), onExit: vi.fn() });
    expect(screen.getByTestId('session-summary-ftp').textContent).toMatch(/228\s*W/);
    expect(screen.queryByTestId('session-summary-ftp-prompt')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
