import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/svelte';

// Chart.js needs a real 2D context jsdom lacks; stub it like the pre-#542 suite
// stubbed the old Chart.js wrapper's Line, so the test exercises the summary's markup.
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
import { StravaNotLinked, StravaUploadRejected } from '../lib/adapters/stravaPushService';
import { Effect } from 'effect';
import {
  UploadAuthExpired,
  UploadRejected,
  type ActivityUploadError,
  type ActivityUploaded,
} from '../lib/adapters/intervalsIcuActivityService';
import type { ActivitySample, AuthUser, GeometrySource, WorkoutSession } from '../lib/types/index';

/**
 * The signed-in end-of-session summary (issue #221, R4) and the rule that a
 * guest or demo row never reaches the upload (R5). Ported to Svelte for #542
 * P1. Auth + services come through the harness fixture, mirroring the pre-#542
 * suite's AuthContext.Provider + ServicesProvider.
 */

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
    routeName: 'Charles River - DeWolfe to Soldiers Field Rev F',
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
    samples: makeSamples(30),
    ...overrides,
  };
}

const ATHLETE: AuthUser = { id: 'i123', name: 'Alex', email: 'alex@example.com' };

type UploadArgs = [WorkoutSession, Uint8Array, unknown];

type UploadEffect = Effect.Effect<ActivityUploaded, ActivityUploadError>;

/** A stubbed uploadActivity (#892 Phase 2: it returns an Effect), defaulting to a clean success. */
function uploadMock(
  impl: (...args: UploadArgs) => UploadEffect = () =>
    Effect.succeed({
      status: 'uploaded',
      activityId: 'i9090',
      activityUrl: 'https://intervals.icu/activities/i9090',
    }),
) {
  return vi.fn(impl as (...args: unknown[]) => UploadEffect);
}

function renderSummary(
  props: Partial<{
    session: WorkoutSession;
    onDone: () => void;
    onSaved: (id: string) => void;
    isDemo: boolean;
    personalBest: number | null;
    ghost: { seconds: number | null; label: string } | null;
    routeGeometrySource: GeometrySource;
    challengeStandingLine: string | null;
    race: import('../lib/ui/raceRowSummary').RaceRowRecord | null;
    onFullResults: (raceId: string) => void;
    authUser: AuthUser | null;
  }> = {},
  options: {
    uploadActivity?: ReturnType<typeof uploadMock>;
    c2Preference?: { isEnabled: () => boolean; setEnabled: (v: boolean) => void; subscribe: (fn: (v: boolean) => void) => () => void };
    c2Auth?: { isLinked: boolean; freshAccessToken: () => Promise<string | null>; refreshAccessToken?: () => Promise<string | null>; hydrateFromStore?: () => Promise<unknown> };
    c2Push?: { push: ReturnType<typeof vi.fn> };
  } = {},
) {
  const uploadActivity = options.uploadActivity ?? uploadMock();
  const c2Preference = options.c2Preference ?? { isEnabled: () => false, setEnabled: () => {}, subscribe: () => () => {} };
  const c2Auth = options.c2Auth ?? { isLinked: false, freshAccessToken: async () => null, hydrateFromStore: async () => null };
  const c2Push = options.c2Push ?? { push: vi.fn(async () => ({ status: 'not-linked' as const })) };
  render(Harness, {
    session: makeSession(),
    onDone: vi.fn(),
    authUser: ATHLETE,
    uploadActivity,
    c2Preference,
    c2Auth,
    c2Push,
    ...props,
  });
  return { uploadActivity, c2Preference, c2Auth, c2Push };
}

describe('SessionSummary (issue #221, R4)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:stub'), revokeObjectURL: vi.fn() }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the row a signed-in athlete just finished (AC4.1)', () => {
    renderSummary();

    expect(screen.getByRole('heading', { name: /workout complete/i })).toBeTruthy();
    expect(screen.getByText('Charles River - DeWolfe to Soldiers Field Rev F')).toBeTruthy();
    const totals = within(document.querySelector('.session-summary-stats') as HTMLElement);
    expect(totals.getByText('5.00 km')).toBeTruthy();
    expect(totals.getByText('21:14')).toBeTruthy();
    expect(totals.getByText(/2:07/)).toBeTruthy();
    expect(totals.getByText('132')).toBeTruthy();
    expect(totals.getByText('147')).toBeTruthy();
    expect(totals.getByText('149')).toBeTruthy();
  });

  it('#1509 UX-01 FR3 — a row without heart rate shows no bpm, and no 0', () => {
    renderSummary({
      session: makeSession({
        heartRateAvg: undefined,
        heartRateMax: undefined,
        samples: makeSamples(30).map(({ heartRate: _hr, ...rest }) => rest),
      }),
    });
    const stats = document.querySelector('.session-summary-stats') as HTMLElement;
    expect(stats.textContent).not.toMatch(/bpm/);
    expect(within(stats).queryByText('0')).toBeNull();
  });

  // #1511 UX-03 FR3 — Escape and a click on the backdrop close it, as Done does.
  it('closes on Escape and on a backdrop click, not on a click inside', async () => {
    const onDone = vi.fn();
    renderSummary({ onDone });
    await fireEvent.click(document.querySelector('.session-summary-modal') as HTMLElement);
    expect(onDone).not.toHaveBeenCalled();
    await fireEvent.click(document.querySelector('.session-summary-backdrop') as HTMLElement);
    expect(onDone).toHaveBeenCalledTimes(1);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  // The user's request (2026-12-30): no Save button; a finished row is saved on its own.
  it('saves a signed-in row to intervals.icu without a click, and offers no Save button', async () => {
    const { uploadActivity } = renderSummary();
    expect(screen.queryByRole('button', { name: /save to intervals\.icu/i })).toBeNull();
    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(1));
  });

  it('uploads nothing for a row that recorded nothing (AC1.7)', async () => {
    const { uploadActivity } = renderSummary({ session: makeSession({ samples: [] }) });
    await Promise.resolve();
    expect(uploadActivity).not.toHaveBeenCalled();
  });

  it('uploads nothing when signed out (AC4.2)', async () => {
    const { uploadActivity } = renderSummary({ authUser: null });
    await Promise.resolve();
    expect(uploadActivity).not.toHaveBeenCalled();
  });

  it('keeps every push going when the summary is closed straight away', async () => {
    let release: (result: ActivityUploaded) => void = () => {};
    const uploadActivity = uploadMock(() =>
      Effect.promise(() => new Promise<ActivityUploaded>((resolve) => { release = resolve; })),
    );
    const onSaved = vi.fn();
    const c2 = vi.fn(async () => ({ status: 'ok' as const, resultId: 1, resultUrl: 'https://log.concept2.com/profile/me/log/1' }));
    const strava = vi.fn(() => Effect.succeed({ status: 'uploaded' as const, activityUrl: 'https://www.strava.com/activities/1' }));
    const onDone = vi.fn();
    const { unmount } = render(Harness, {
      session: makeSession(),
      onDone,
      onSaved,
      authUser: ATHLETE,
      uploadActivity,
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'c2-access' },
      c2Push: { push: c2 },
      stravaPreference: { isEnabled: () => true },
      syncStravaPreference: async () => undefined,
      stravaAuth: { getFreshAccessToken: () => Effect.succeed<string | null>('strava-access') },
      stravaPush: { push: strava },
      screenshotFor: async () => null,
    });
    await fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(onDone).toHaveBeenCalledOnce();
    unmount();
    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(c2).toHaveBeenCalledOnce());
    await waitFor(() => expect(strava).toHaveBeenCalledOnce());
    release({ status: 'uploaded', activityId: 'i1', activityUrl: 'https://intervals.icu/activities/i1' });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('i1'));
  });

  it('shows the save in progress, then a link (AC4.3)', async () => {
    let release: (result: ActivityUploaded) => void = () => {};
    const uploadActivity = uploadMock(() =>
      Effect.promise(() => new Promise<ActivityUploaded>((resolve) => { release = resolve; })),
    );
    renderSummary({}, { uploadActivity });

    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('session-summary-intervals-saving')).toBeTruthy();

    release({ status: 'uploaded', activityId: 'i9090', activityUrl: 'https://intervals.icu/activities/i9090' });

    const link = await screen.findByRole('link', { name: /view on intervals\.icu/i });
    expect(link.getAttribute('href')).toBe('https://intervals.icu/activities/i9090');
  });

  it('uploads the encoded FIT bytes for the session (AC4.4)', async () => {
    const { uploadActivity } = renderSummary();

    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(1));
    const [session, bytes] = uploadActivity.mock.calls[0] as UploadArgs;
    expect(session).toMatchObject({ id: 's-1' });
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('.FIT');
  });

  it('downloads the same bytes under a route-and-date name (AC4.4)', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderSummary();

    await fireEvent.click(screen.getByRole('button', { name: /download \.fit/i }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    const anchor = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(anchor.download).toBe('charles-river-dewolfe-to-soldiers-field-rev-f-2026-03-14-0800.fit');
  });

  it('dismisses with Done whether or not the row was saved (AC4.5)', async () => {
    const onDone = vi.fn();
    renderSummary({ onDone });

    await fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('no longer warns that closing loses the row: it is already on its way (AC4.6)', async () => {
    renderSummary();
    expect(screen.queryByText(/not been saved to intervals\.icu/i)).toBeNull();
    await screen.findByRole('link', { name: /view on intervals\.icu/i });
  });

  it('surfaces an upload failure and stays retryable (AC3.5, AC3.6)', async () => {
    const uploadActivity = uploadMock(() =>
      Effect.fail(
        new UploadRejected({
          httpStatus: 502,
          message: 'intervals.icu rejected the upload (502): Bad Gateway',
        }),
      ),
    );
    renderSummary({}, { uploadActivity });

    expect((await screen.findByRole('alert')).textContent).toContain('502');
    await fireEvent.click(screen.getByTestId('session-summary-intervals-retry'));
    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(2));
  });

  it('reports a session that was already saved (AC3.3)', async () => {
    const uploadActivity = uploadMock(() =>
      Effect.succeed({
        status: 'already-uploaded',
        activityId: 'i5',
        activityUrl: 'https://intervals.icu/activities/i5',
      }),
    );
    renderSummary({}, { uploadActivity });

    expect(await screen.findByText(/already saved/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: /view on intervals\.icu/i })).toBeTruthy();
  });

  it('tells the athlete to sign in again when the session expired (AC3.4)', async () => {
    const uploadActivity = uploadMock(() =>
      Effect.fail(
        new UploadAuthExpired({ message: 'Your intervals.icu session expired — sign in again.' }),
      ),
    );
    renderSummary({}, { uploadActivity });

    expect((await screen.findByRole('alert')).textContent).toMatch(/sign in again/i);
  });

  it('hands the activity id back so the row can be recorded as saved (AC6.2)', async () => {
    const onSaved = vi.fn();
    renderSummary({ onSaved });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('i9090'));
  });

  it('shows the gate-chain GPS chip only for gate-chain routes (issue #466, AC6)', () => {
    const PATTERN = /schematic line between start and finish/i;

    const { unmount } = render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      routeGeometrySource: 'gate-chain',
    });
    expect(screen.getByText(PATTERN)).toBeTruthy();
    unmount();

    for (const source of ['track', 'polygon-path', 'osm-derived', undefined] as const) {
      const { unmount: close } = render(Harness, {
        session: makeSession(),
        onDone: vi.fn(),
        authUser: ATHLETE,
        uploadActivity: uploadMock(),
        routeGeometrySource: source,
      });
      expect(screen.queryByText(PATTERN)).toBeNull();
      close();
    }
  });

  it('uploads the same bytes it offers for download (issue #466, AC7)', async () => {
    const trigger = vi.spyOn(exporters, 'triggerBlobDownload').mockImplementation(() => {});

    const { uploadActivity } = renderSummary();

    await waitFor(() => expect(uploadActivity).toHaveBeenCalledTimes(1));
    const uploadedBytes = (uploadActivity.mock.calls[0] as UploadArgs)[1];

    await fireEvent.click(screen.getByRole('button', { name: /download \.fit/i }));
    await waitFor(() => expect(trigger).toHaveBeenCalledTimes(1));
    const downloadedBytes = trigger.mock.calls[0]![0] as Uint8Array;

    expect(downloadedBytes).toBeInstanceOf(Uint8Array);
    expect(downloadedBytes.byteLength).toBe(uploadedBytes.byteLength);
    expect(Array.from(downloadedBytes)).toEqual(Array.from(uploadedBytes));
  });
});

describe('SessionSummary — guest and demo rows are never uploaded (issue #221, R5)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:stub'), revokeObjectURL: vi.fn() }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uploads nothing for a guest session (AC5.1)', async () => {
    const { uploadActivity } = renderSummary({ session: makeSession({ isGuest: true }) });
    await Promise.resolve();
    expect(uploadActivity).not.toHaveBeenCalled();
  });

  it('uploads nothing for a demo row, even signed in (AC5.2)', async () => {
    const { uploadActivity } = renderSummary({ isDemo: true });
    await Promise.resolve();
    expect(uploadActivity).not.toHaveBeenCalled();
  });

  it('still shows a signed-in demo row with its badge and a download (AC5.3)', () => {
    renderSummary({ isDemo: true });
    expect(screen.getByText(/demo row/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /download \.fit/i })).toBeTruthy();
    expect(screen.getByText('5.00 km')).toBeTruthy();
  });

  it('names a signed-in demo row\'s FIT file like any row (#1574)', async () => {
    const trigger = vi.spyOn(exporters, 'triggerBlobDownload').mockImplementation(() => {});
    renderSummary({ isDemo: true });
    await fireEvent.click(screen.getByRole('button', { name: /download \.fit/i }));
    await waitFor(() => expect(trigger).toHaveBeenCalledTimes(1));
    expect(trigger.mock.calls[0]![2]).toMatch(/-\d{4}-\d{2}-\d{2}-\d{4}\.fit$/);
    trigger.mockRestore();
  });

  it('never calls uploadActivity for a guest or a demo row (AC5.4)', async () => {
    const uploadActivity = uploadMock();

    const { unmount } = render(Harness, {
      session: makeSession({ isGuest: true }),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity,
    });
    await fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    unmount();

    render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity,
      isDemo: true,
    });
    await fireEvent.click(screen.getByRole('button', { name: /^done$/i }));

    expect(uploadActivity).not.toHaveBeenCalled();
  });
});

describe('SessionSummary — the row itself (#337)', () => {
  const twoKm: ActivitySample[] = Array.from({ length: 501 }, (_, t) => ({
    t,
    distance: t * 4,
    pace: 125,
    power: 170,
    cadence: 26,
    heartRate: 141,
  }));

  it('lists a split per 500 m and draws the row', () => {
    renderSummary({ session: makeSession({ distance: 2000, samples: twoKm }) });

    const rows = within(screen.getByRole('table', { name: 'Splits' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(screen.getByTestId('row-chart')).toBeTruthy();
  });

  it('compares the row with the best on this route', () => {
    renderSummary({ session: makeSession({ averagePace: 127 }), personalBest: 125 });
    expect(screen.getByTestId('row-pb').textContent).toContain('Personal best 2:05.0/500m · +0:02 today');
  });

  it('calls a first row on the route a first row', () => {
    renderSummary({ personalBest: null });
    expect(screen.getByTestId('row-pb').textContent).toContain('First row on this route');
  });
});

/**
 * Issue #338 — the race, settled on the summary. ghostVerdict covers what the
 * verdict says; these are about it reaching the screen at all.
 */
describe('SessionSummary, after a race (#338)', () => {
  it('says how the race came out', () => {
    renderSummary({ ghost: { seconds: 1290, label: 'your best' } });
    expect(screen.getByRole('status').textContent).toMatch(/beat your best/i);
  });

  it('says nothing about a race for a row that raced nothing', () => {
    renderSummary();
    expect(screen.queryByText(/beat your best/i)).toBeNull();
  });
});

// #415 Phase 4 — would-have-placed line on a row against a challenge.
describe('SessionSummary — challenge standing (#415 Phase 4)', () => {
  it('renders the standing line when one is passed (AC5.1/AC5.2)', () => {
    renderSummary({
      challengeStandingLine: 'Your 4:37 would have been 3rd of 12 on Enschede',
    });
    const line = screen.getByTestId('session-summary-challenge-standing');
    expect(line.textContent).toBe('Your 4:37 would have been 3rd of 12 on Enschede');
  });

  it('renders nothing for a non-challenge row (AC5.4)', () => {
    renderSummary();
    expect(screen.queryByTestId('session-summary-challenge-standing')).toBeNull();
  });

  it('renders nothing when the line is null (AC5.3 — short row refused upstream)', () => {
    renderSummary({ challengeStandingLine: null });
    expect(screen.queryByTestId('session-summary-challenge-standing')).toBeNull();
  });
});

// #999 Phase 5 — Concept2 Logbook push, on its own when the summary shows (2026-12-30).
describe('SessionSummary — Concept2 Logbook push (#999 Phase 5)', () => {
  it('skips the push when the preference is off (D5(a) default)', async () => {
    const push = vi.fn(async () => ({ status: 'ok' as const, resultId: 1, resultUrl: 'https://log.concept2.com/profile/me/log/1' }));
    renderSummary({}, {
      c2Preference: { isEnabled: () => false, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'c2-access' },
      c2Push: { push },
    });
    await screen.findByRole('link', { name: /view on intervals\.icu/i });
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByTestId('session-summary-c2-pushed')).toBeNull();
  });

  it('skips the push when the Concept2 account is not linked', async () => {
    const push = vi.fn(async () => ({ status: 'ok' as const, resultId: 1, resultUrl: 'u' }));
    renderSummary({}, {
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: false, freshAccessToken: async () => null, hydrateFromStore: async () => null },
      c2Push: { push },
    });
    await screen.findByRole('link', { name: /view on intervals\.icu/i });
    expect(push).not.toHaveBeenCalled();
  });

  it('recovers a link made in an earlier session from D1 before pushing (maintainer 12-18)', async () => {
    // A new tab starts with no Logbook link in sessionStorage; without the
    // recovery the push was skipped unless the profile page was opened first.
    const push = vi.fn(async () => ({ status: 'ok' as const, resultId: 7, resultUrl: 'https://log.concept2.com/profile/me/log/7' }));
    const c2Auth = {
      isLinked: false,
      freshAccessToken: async () => (c2Auth.isLinked ? 'c2-access' : null),
      hydrateFromStore: vi.fn(async () => {
        c2Auth.isLinked = true;
        return { id: '1', username: 'dan' };
      }),
    };
    renderSummary({}, {
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth,
      c2Push: { push },
    });
    await screen.findByTestId('session-summary-c2-pushed');
    expect(c2Auth.hydrateFromStore).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledWith(expect.anything(), 'c2-access', expect.any(Function));
  });

  it('pushes to the Logbook and shows the link when preference is on and the account is linked', async () => {
    const push = vi.fn(async () => ({
      status: 'ok' as const,
      resultId: 42,
      resultUrl: 'https://log.concept2.com/profile/me/log/42',
    }));
    renderSummary({}, {
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'c2-access' },
      c2Push: { push },
    });
    const pushed = await screen.findByTestId('session-summary-c2-pushed');
    expect(pushed.textContent).toContain('Pushed to your Concept2 Logbook');
    expect(push).toHaveBeenCalledOnce();
    const link = within(pushed).getByRole('link', { name: /view on concept2/i });
    expect(link.getAttribute('href')).toBe('https://log.concept2.com/profile/me/log/42');
  });

  it('surfaces a push failure separately from the save (which still succeeded)', async () => {
    const push = vi.fn(async () => ({ status: 'error' as const, message: 'Logbook rejected it.' }));
    renderSummary({}, {
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'c2-access' },
      c2Push: { push },
    });
    const err = await screen.findByTestId('session-summary-c2-error');
    expect(err.textContent).toContain('Logbook rejected it.');
    // The intervals.icu save is its own push and still succeeds.
    expect(await screen.findByText(/Saved to intervals\.icu/i)).toBeTruthy();
  });

  // 01-01 on main: a token Concept2 no longer took showed as "push failed:
  // Invalid OAuth access token". The push now refreshes first, and when no
  // refresh helps the rower is told to reconnect, not shown the raw error.
  it('sends a fresh token, hands the push a refresh, and asks to reconnect when none helps', async () => {
    const refreshAccessToken = vi.fn(async () => null);
    const push = vi.fn(async (_s: unknown, _t: unknown, refresh?: () => Promise<string | null>) => {
      await refresh?.();
      return { status: 'reconnect' as const };
    });
    renderSummary({}, {
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'fresh-access', refreshAccessToken },
      c2Push: { push },
    });
    const err = await screen.findByTestId('session-summary-c2-reconnect');
    expect(err.textContent).toMatch(/reconnect Concept2/i);
    expect(err.textContent).not.toMatch(/Invalid OAuth/i);
    expect(push).toHaveBeenCalledWith(expect.anything(), 'fresh-access', expect.any(Function));
    expect(refreshAccessToken).toHaveBeenCalledOnce();
  });

  it('pushes to the Logbook even when the intervals.icu save fails', async () => {
    const push = vi.fn(async () => ({ status: 'ok' as const, resultId: 3, resultUrl: 'https://log.concept2.com/profile/me/log/3' }));
    renderSummary({}, {
      uploadActivity: uploadMock(() => Effect.fail(new UploadRejected({ httpStatus: 500, message: 'intervals.icu is down' }))),
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: true, freshAccessToken: async () => 'c2-access' },
      c2Push: { push },
    });
    expect(await screen.findByTestId('session-summary-c2-pushed')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('intervals.icu is down');
  });
});

describe('SessionSummary — #1139 FR4 work averages exclude rest', () => {
  // 4 × 500 m at 1:50 with 1:00 rests; the PM5 counted 30 m in each rest.
  const boundaries = (() => {
    const out: { time: number; distance: number; intensity: 'active' | 'rest' }[] = [];
    let t = 0;
    let d = 0;
    for (let i = 0; i < 4; i++) {
      t += 110;
      d += 500;
      out.push({ time: t, distance: d, intensity: 'active' });
      if (i < 3) {
        t += 60;
        d += 30;
        out.push({ time: t, distance: d, intensity: 'rest' });
      }
    }
    return out;
  })();

  it('AC "Rest excluded": shows work pace from the 4 work pieces only, and rest separately', () => {
    renderSummary({
      session: makeSession({ distance: 2090, duration: 620, averagePace: 148.3, intervalBoundaries: boundaries }),
    });
    const work = screen.getByTestId('session-summary-work-pace');
    expect(work.textContent).toContain('1:50.0/500m');
    const workDistance = screen.getByTestId('session-summary-work-distance');
    expect(workDistance.textContent).toContain('2.00 km');
    const rest = screen.getByTestId('session-summary-rest');
    expect(rest.textContent).toContain('3:00');
    expect(rest.textContent).toContain('90 m');
  });

  it('shows no work/rest split for a row without rests', () => {
    renderSummary();
    expect(screen.queryByTestId('session-summary-work-pace')).toBeNull();
    expect(screen.queryByTestId('session-summary-rest')).toBeNull();
  });

  it('#1144 shows the PB toast for a row that set a PB', () => {
    render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      progress: {
        improved: [{ pieceId: '2k', seconds: 430, metres: 2000, sessionId: 's', achievedAt: 0, startSeconds: 0, previousSeconds: 432.4 }],
        unlocked: [],
      },
    });
    expect(screen.getByTestId('pb-toast-2k').textContent).toContain('7:10.0');
  });
});

describe('SessionSummary — a race row (#1514 UX-06 FR3)', () => {
  const race = { raceId: 'race-7', kind: 'regatta' as const, distanceM: 500, place: 3, of: 6, finishSeconds: 101.34, gapSeconds: 4.21 };

  it('opens with the Race block: format, distance, place of N, race time and gap', () => {
    renderSummary({ race });
    const block = screen.getByTestId('session-summary-race');
    expect(within(block).getByText('Regatta · 500 m')).toBeTruthy();
    expect(within(block).getByTestId('session-summary-race-place').textContent).toContain('3rd of 6');
    expect(within(block).getByTestId('session-summary-race-time').textContent).toContain('1:41.3');
    expect(within(block).getByTestId('session-summary-race-gap').textContent).toContain('+4.2 s');
    // At the top: before the row's own stats.
    const stats = document.querySelector('.session-summary-stats');
    expect(stats && block.compareDocumentPosition(stats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('"Full results" opens the race results', async () => {
    const onFullResults = vi.fn();
    renderSummary({ race, onFullResults });
    await fireEvent.click(screen.getByRole('button', { name: 'Full results' }));
    expect(onFullResults).toHaveBeenCalledWith('race-7');
  });

  it('shows no Race block for a free row', () => {
    renderSummary();
    expect(screen.queryByTestId('session-summary-race')).toBeNull();
  });
});

// #417 — Strava is a yes/no profile setting: a finished signed-in row goes up
// on its own when the summary shows, with no button and no intervals.icu save.
describe('SessionSummary — automatic Strava push (#417)', () => {
  const stravaAuth = { getFreshAccessToken: () => Effect.succeed<string | null>('strava-access') };

  function renderStrava(
    enabled: boolean,
    push: ReturnType<typeof vi.fn>,
    props: Partial<{ isDemo: boolean; authUser: AuthUser | null; session: WorkoutSession }> = {},
  ) {
    const sync = vi.fn(async () => undefined);
    render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      stravaPreference: { isEnabled: () => enabled },
      syncStravaPreference: sync,
      stravaAuth,
      stravaPush: { push },
      ...props,
    });
    return { sync };
  }

  it('posts the row without a click when the setting is on, and links the activity', async () => {
    const push = vi.fn(() =>
      Effect.succeed({ status: 'uploaded' as const, activityUrl: 'https://www.strava.com/activities/99' }),
    );
    const { sync } = renderStrava(true, push);
    const pushed = await screen.findByTestId('session-summary-strava-pushed');
    expect(pushed.textContent).toContain('Posted to Strava');
    expect(within(pushed).getByRole('link', { name: /view on strava/i }).getAttribute('href')).toBe(
      'https://www.strava.com/activities/99',
    );
    expect(sync).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledOnce();
    const [, bytes, auth] = push.mock.calls[0] as unknown as [WorkoutSession, Uint8Array, unknown];
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(auth).toBe(stravaAuth);
  });

  it('#1578 uploads the finish screenshot and links it in the description', async () => {
    const push = vi.fn(() => Effect.succeed({ status: 'uploaded' as const, activityUrl: 'https://www.strava.com/activities/1' }));
    const shot = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    const upload = vi.fn(() => Effect.succeed<string | null>('https://api.test/media/abc.jpg'));
    const session = makeSession();
    render(Harness, {
      session,
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      stravaPreference: { isEnabled: () => true },
      syncStravaPreference: async () => undefined,
      stravaAuth,
      stravaPush: { push },
      screenshotFor: async (id: string) => (id === session.id ? shot : null),
      sessionMedia: { upload },
    });
    await screen.findByTestId('session-summary-strava-pushed');
    expect(upload).toHaveBeenCalledWith(session.id, shot);
    const options = (push.mock.calls[0] as unknown as [unknown, unknown, unknown, { description: string }])[3];
    expect(options.description).toBe('Rowed on VirtualRow.\nScreenshot of the finish: https://api.test/media/abc.jpg');
  });

  it('#1578 still posts, without a link, when there is no screenshot', async () => {
    const push = vi.fn(() => Effect.succeed({ status: 'uploaded' as const, activityUrl: 'https://www.strava.com/activities/1' }));
    renderStrava(true, push);
    await screen.findByTestId('session-summary-strava-pushed');
    const options = (push.mock.calls[0] as unknown as [unknown, unknown, unknown, { description: string }])[3];
    expect(options.description).toBe('Rowed on VirtualRow.');
  });

  it('posts nothing when the setting is off', async () => {
    const push = vi.fn();
    const { sync } = renderStrava(false, push);
    await waitFor(() => expect(sync).toHaveBeenCalled());
    await Promise.resolve();
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByTestId('session-summary-strava-pushing')).toBeNull();
  });

  it('never posts a demo row or a signed-out row', async () => {
    const push = vi.fn();
    renderStrava(true, push, { isDemo: true });
    renderStrava(true, push, { authUser: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(push).not.toHaveBeenCalled();
  });

  it('says so when the row is already on Strava', async () => {
    const push = vi.fn(() =>
      Effect.succeed({ status: 'already-uploaded' as const, activityUrl: 'https://www.strava.com/activities/7' }),
    );
    renderStrava(true, push);
    expect((await screen.findByTestId('session-summary-strava-pushed')).textContent).toContain('already on Strava');
  });

  it('stays quiet when the setting is on but nothing is linked', async () => {
    const push = vi.fn(() => Effect.fail(new StravaNotLinked({ message: 'not linked' })));
    renderStrava(true, push);
    await waitFor(() => expect(push).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('session-summary-strava-error')).toBeNull();
  });

  // The user (2026-12-30): with no linked Strava account the upload is not activated at all.
  it('does nothing at all, not even the screenshot upload, when no Strava account is linked', async () => {
    const push = vi.fn();
    const upload = vi.fn(() => Effect.succeed<string | null>('https://api.test/media/x.jpg'));
    const screenshotFor = vi.fn(async () => new Blob([new Uint8Array([0xff])], { type: 'image/jpeg' }));
    const getFreshAccessToken = vi.fn(() => Effect.succeed<string | null>(null));
    render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      stravaPreference: { isEnabled: () => true },
      syncStravaPreference: async () => undefined,
      stravaAuth: { getFreshAccessToken },
      stravaPush: { push },
      screenshotFor,
      sessionMedia: { upload },
    });
    await waitFor(() => expect(getFreshAccessToken).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(push).not.toHaveBeenCalled();
    expect(screenshotFor).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(screen.queryByTestId('session-summary-strava-pushing')).toBeNull();
  });

  it('pushes nothing to the Logbook when no Concept2 account is linked, even with the setting on', async () => {
    const push = vi.fn();
    const hydrateFromStore = vi.fn(async () => null);
    render(Harness, {
      session: makeSession(),
      onDone: vi.fn(),
      authUser: ATHLETE,
      uploadActivity: uploadMock(),
      c2Preference: { isEnabled: () => true, setEnabled: () => {}, subscribe: () => () => {} },
      c2Auth: { isLinked: false, freshAccessToken: async () => null, hydrateFromStore },
      c2Push: { push },
    });
    await waitFor(() => expect(hydrateFromStore).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByTestId('session-summary-c2-pushing')).toBeNull();
  });

  it('shows a failure with a retry that posts again', async () => {
    const push = vi
      .fn()
      .mockReturnValueOnce(Effect.fail(new StravaUploadRejected({ httpStatus: 400, message: 'Bad file.' })))
      .mockReturnValueOnce(Effect.succeed({ status: 'uploaded' as const, activityUrl: 'https://www.strava.com/activities/5' }));
    renderStrava(true, push);
    const err = await screen.findByTestId('session-summary-strava-error');
    expect(err.textContent).toContain('Bad file.');
    await fireEvent.click(screen.getByTestId('session-summary-strava-retry'));
    await screen.findByTestId('session-summary-strava-pushed');
    expect(push).toHaveBeenCalledTimes(2);
  });
});
