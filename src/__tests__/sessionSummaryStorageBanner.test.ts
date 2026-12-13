/**
 * #1170 FR1-FR4 — SessionSummary shows a storage-save-failure banner.
 *
 * Simulates the save failure by driving the `onSaveFailure` listener the
 * component subscribes to, then asserts: banner copy, Download FIT invokes
 * the exporter, Retry re-invokes the save path, and `reportCrash` fires
 * exactly once per failure for the matching session id.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';

// Chart.js needs a real 2D context jsdom lacks; mirror sessionSummary.svelte.test.ts.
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

import * as exporters from '../lib/utils/exporters';
import Harness from './fixtures/SessionSummaryHarness.svelte';
import type { ActivitySample, WorkoutSession } from '../lib/types/index';
import type { WorkoutStoreSaveFailure } from '../lib/adapters/localStorageWorkoutStore';

function makeSamples(count: number): ActivitySample[] {
  return Array.from({ length: count }, (_, t) => ({
    t,
    distance: t * 4,
    pace: 127,
    power: 149,
    cadence: 24,
    heartRate: 132,
    lat: 51.5,
    lng: -0.9 + t * 0.0001,
  }));
}

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: 's-1',
    routeId: 'r1',
    routeName: 'Willowbrook River',
    startTime: new Date('2026-03-14T08:00:00Z'),
    endTime: new Date('2026-03-14T08:21:14Z'),
    duration: 1274,
    distance: 5000,
    averagePace: 127,
    calories: 240,
    splits: [],
    isActive: false,
    heartRateAvg: 132,
    heartRateMax: 147,
    samples: makeSamples(10),
    ...overrides,
  };
}

interface FailureBus {
  subscribeSaveFailures: (listener: (f: WorkoutStoreSaveFailure) => void) => () => void;
  emit: (failure: WorkoutStoreSaveFailure) => void;
}

function makeFailureBus(): FailureBus {
  const listeners = new Set<(f: WorkoutStoreSaveFailure) => void>();
  return {
    subscribeSaveFailures: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (failure) => {
      for (const l of listeners) l(failure);
    },
  };
}

function failure(overrides: Partial<WorkoutStoreSaveFailure> = {}): WorkoutStoreSaveFailure {
  return {
    kind: 'quota-exceeded',
    message: 'QuotaExceededError',
    sessionId: 's-1',
    userId: 'u-1',
    ...overrides,
  };
}

describe('SessionSummary — #1170 storage-save-failed banner', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the banner with Download FIT and Retry when onSaveFailure fires for this row', async () => {
    const bus = makeFailureBus();
    const retrySave = vi.fn();
    const reportCrash = vi.fn();

    render(Harness, {
      props: {
        session: makeSession(),
        onDone: () => {},
        subscribeSaveFailures: bus.subscribeSaveFailures,
        retrySave,
        reportCrash,
      },
    });

    expect(screen.queryByTestId('session-summary-storage-failure')).toBeNull();

    bus.emit(failure());

    const banner = await screen.findByTestId('session-summary-storage-failure');
    expect(banner.textContent).toContain("This row wasn't saved");
    expect(screen.getByTestId('session-summary-storage-failure-download')).not.toBeNull();
    expect(screen.getByTestId('session-summary-storage-failure-retry')).not.toBeNull();
    expect(reportCrash).toHaveBeenCalledTimes(1);
    expect(reportCrash).toHaveBeenCalledWith({ kind: 'storage.save.failed' });
  });

  it('ignores failures for a different session id', async () => {
    const bus = makeFailureBus();
    const reportCrash = vi.fn();

    render(Harness, {
      props: {
        session: makeSession({ id: 's-current' }),
        onDone: () => {},
        subscribeSaveFailures: bus.subscribeSaveFailures,
        retrySave: vi.fn(),
        reportCrash,
      },
    });

    bus.emit(failure({ sessionId: 's-other' }));

    await Promise.resolve();
    expect(screen.queryByTestId('session-summary-storage-failure')).toBeNull();
    expect(reportCrash).not.toHaveBeenCalled();
  });

  it('Download FIT runs the FIT exporter against the in-memory session', async () => {
    const bus = makeFailureBus();
    const triggerSpy = vi
      .spyOn(exporters, 'triggerBlobDownload')
      .mockImplementation(() => {});

    render(Harness, {
      props: {
        session: makeSession(),
        onDone: () => {},
        subscribeSaveFailures: bus.subscribeSaveFailures,
        retrySave: vi.fn(),
        reportCrash: vi.fn(),
      },
    });

    bus.emit(failure());

    const downloadBtn = await screen.findByTestId('session-summary-storage-failure-download');
    await fireEvent.click(downloadBtn);

    await waitFor(() => expect(triggerSpy).toHaveBeenCalledTimes(1));
    const [bytes, mime] = triggerSpy.mock.calls[0]!;
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect((bytes as Uint8Array).byteLength).toBeGreaterThan(0);
    expect(mime).toBe('application/octet-stream');
  });

  it('Retry calls saveCompletedSession again and clears the banner', async () => {
    const bus = makeFailureBus();
    const retrySave = vi.fn();

    render(Harness, {
      props: {
        session: makeSession(),
        onDone: () => {},
        isDemo: false,
        subscribeSaveFailures: bus.subscribeSaveFailures,
        retrySave,
        reportCrash: vi.fn(),
      },
    });

    bus.emit(failure({ userId: 'u-1' }));

    const retryBtn = await screen.findByTestId('session-summary-storage-failure-retry');
    await fireEvent.click(retryBtn);

    expect(retrySave).toHaveBeenCalledTimes(1);
    const [userId, sess, opts] = retrySave.mock.calls[0]!;
    expect(userId).toBe('u-1');
    expect((sess as WorkoutSession).id).toBe('s-1');
    expect(opts).toEqual({ isDemo: false });

    await waitFor(() =>
      expect(screen.queryByTestId('session-summary-storage-failure')).toBeNull(),
    );
  });

  it('emits storage.save.failed exactly once per failure event', async () => {
    const bus = makeFailureBus();
    const reportCrash = vi.fn();

    render(Harness, {
      props: {
        session: makeSession(),
        onDone: () => {},
        subscribeSaveFailures: bus.subscribeSaveFailures,
        retrySave: vi.fn(),
        reportCrash,
      },
    });

    bus.emit(failure());
    bus.emit(failure({ kind: 'streams-write' }));

    await screen.findByTestId('session-summary-storage-failure');
    expect(reportCrash).toHaveBeenCalledTimes(2);
    expect(reportCrash.mock.calls.every((c) => c[0].kind === 'storage.save.failed')).toBe(true);
  });
});
