<!--
  SessionSummary (issue #221, R4, ported to Svelte for #542 P1). The
  end-of-session summary for a signed-in athlete: the row is here, and the
  athlete decides whether it goes to their training log.

  A guest still gets GuestSessionSummary, whose copy is about what signing in
  would have kept; this is the other path. Neither a guest row nor a demo row
  can reach the upload (R5): the demo runs on simulated data and must never
  enter a real training log, so a signed-in demo keeps the download and loses
  the Save button.

  DOM, class names, data-testids and copy kept verbatim vs the pre-#542 component
  so the Playwright session-summary selectors keep resolving. Auth and services
  come from context (the auth and services contexts).
-->
<script lang="ts">
  import type { GeometrySource, WorkoutSession } from '../types/index';
  import { Effect, Either } from 'effect';
  import { runEither } from '../entry/runEffect';
  import { getAuth } from './authContext';
  import { getServices } from './servicesContext';
  import { activityFileName, triggerBlobDownload } from '../utils/exporters';
  import { formatPaceTenths } from '../utils/formatters';
  import ProgressToasts from './ProgressToasts.svelte';
  import type { RowProgress } from '../adapters/progressStore';
  import { computeWorkAverages } from '../domain/workoutWorkAverages';
  import RowBreakdown from './RowBreakdown.svelte';
  import RaceSummaryBlock from './RaceSummaryBlock.svelte';
  import type { RaceRowRecord } from './raceRowSummary';
  import GhostVerdict from './GhostVerdict.svelte';
  import type { PartnerPushPreference } from '../adapters/partnerLinkStore';
  import { C2PushService, type C2PushResult } from '../adapters/c2PushService';
  import type { C2AuthService } from '../adapters/c2AuthService';
  import { sharedC2Auth, sharedC2PushPreference } from './sharedC2';
  import { readApiBaseUrl } from '../adapters/apiBaseUrl';
  import {
    onSaveFailure as defaultOnSaveFailure,
    saveCompletedSession as defaultSaveCompletedSession,
    type WorkoutStoreSaveFailure,
  } from '../adapters/localStorageWorkoutStore';
  import { crashReporterService } from '../adapters/crashReporterService';
  import { onDestroy, onMount } from 'svelte';
  import type { StravaPushAuth, StravaPushed, StravaPushError, StravaPushOptions } from '../adapters/stravaPushService';
  import { stravaDescription, type SessionMediaClient } from '../adapters/sessionMediaClient';
  import { rowScreenshotFor } from './rowScreenshot';
  import { roundedMean } from '../domain/rowSoFar';
  import {
    sharedSessionMedia,
    sharedStravaAuth,
    sharedStravaPush,
    sharedStravaPushPreference,
    syncSharedStravaPushPreference,
  } from './sharedStrava';
  import RouteOfTheWeekPost from './RouteOfTheWeekPost.svelte';
  import FtpSummary from './FtpSummary.svelte';
  import { estimateSessionFtp } from '../domain/ftpEstimate';
  import { heartRateProfileStore } from '../adapters/heartRateProfileStore';
  import { effectiveMaxHr } from '../domain/heartRateZones';
  import {
    intervalsIcuActivityFieldsService,
    type IntervalsIcuActivityFieldsService,
  } from '../adapters/intervalsIcuActivityFieldsService';
  import type { IntervalsIcuRowingFtpService } from '../adapters/intervalsIcuRowingFtpService';
  import { summaryEstimates } from './summaryEstimates';
  import Vo2maxStat from './Vo2maxStat.svelte';
  import { loadRowVo2max } from './vo2maxLoader';
  import type { RowVo2max } from '../domain/rowVo2max';
  import { RouteOfTheWeekService } from '../adapters/routeOfTheWeekService';
  import './SessionSummary.css';

  interface Props {
    session: WorkoutSession;
    /** Dismiss the summary and return to the Row screen. */
    onDone: () => void;
    /** Called with the intervals.icu activity id once the row is saved. */
    onSaved?: (activityId: string) => void;
    /** True when the row ran on simulated devices. */
    isDemo?: boolean;
    /**
     * The athlete's best average split on this route before this row, null on
     * a first row (#337). Left out, the comparison is not shown.
     */
    personalBest?: number | null;
    /** #1144 — PBs and Thames stages this row set; null until computed. */
    progress?: RowProgress | null;
    /**
     * The boat this row was raced against (#338): how long it took to the same
     * distance, and what it was. Left out, no race is reported.
     */
    ghost?: { seconds: number | null; label: string } | null;
    /**
     * How the rowed route's polyline came to be (#466, D2(a)). When the source
     * is `gate-chain`, the GPS trace saved to the FIT file is a straight line
     * between the start and finish gates — surface a persistent chip saying so.
     */
    routeGeometrySource?: GeometrySource;
    /**
     * The "would have been Nth of M on this leaderboard" line for a row
     * against a rownative challenge (#415 Phase 4 / AC5.1). Pre-formatted
     * so this component is read-only and does not reach for the challenge
     * leaderboard itself. `null`/omitted → no line is rendered (AC5.3/AC5.4).
     */
    challengeStandingLine?: string | null;
    /**
     * Laps completed on a looped row (#647 FR4 / D7 tail), or `null` for a
     * non-looped row where the stat tile is hidden.
     */
    laps?: number | null;
    /** #1514 UX-06 FR3 — the race this row was; its Race block opens the summary. */
    race?: RaceRowRecord | null;
    /** #1514 UX-06 FR3 — "Full results": open the race's results table. */
    onFullResults?: ((raceId: string) => void) | undefined;
    /**
     * #1654 — the rownative course id of the route rowed (null otherwise), so a
     * row on this week's Route of the week can be posted to its leaderboard.
     */
    routeOfTheWeekCourseId?: string | null;
    /** #1654 FR5 — the graphics tier the row ran at, stored with the entry. */
    graphicsTier?: string | null;
    /** #1654 — the Worker client; tests pass a stub. */
    routeOfTheWeek?: Pick<RouteOfTheWeekService, 'available' | 'current' | 'post'>;
    /** Injected in tests to stub the Concept2 preference. */
    c2Preference?: Pick<PartnerPushPreference, 'isEnabled'>;
    /** Injected in tests to stub the Concept2 auth service. */
    c2Auth?: C2AuthService;
    /** Injected in tests to stub the Concept2 push. */
    c2Push?: { push: (session: WorkoutSession, accessToken: string | null) => Promise<C2PushResult> };
    /** #417 — the yes/no "post my rows to Strava" setting. Tests pass a fresh store. */
    stravaPreference?: Pick<PartnerPushPreference, 'isEnabled'>;
    /** #417 — pull the setting from the athlete's other devices before deciding. */
    syncStravaPreference?: () => Promise<void>;
    /** #417 — the Strava link the upload authenticates with. */
    stravaAuth?: StravaPushAuth;
    /** #417 — the upload itself. Tests pass a stub. */
    stravaPush?: {
      push: (
        session: WorkoutSession,
        bytes: Uint8Array,
        auth: StravaPushAuth,
        options?: StravaPushOptions,
      ) => Effect.Effect<StravaPushed, StravaPushError>;
    };
    /** #1578 — the end-of-row screenshot for this row, if one was grabbed. */
    screenshotFor?: (sessionId: string) => Promise<Blob | null>;
    /** #1578 — keeps the screenshot and answers its public link. */
    sessionMedia?: SessionMediaClient;
    /**
     * #1170 FR1 — subscribe to persistence failures emitted by the local
     * workout store. Defaults to the module singleton; tests swap in a
     * controllable source.
     */
    subscribeSaveFailures?: typeof defaultOnSaveFailure;
    /**
     * #1170 FR3 — retry the persistence call. Defaults to the module's
     * `saveCompletedSession`; tests pass a spy.
     */
    retrySave?: typeof defaultSaveCompletedSession;
    /**
     * #1170 FR4 — report the failure through the crash reporter. Defaults
     * to the module singleton; tests pass a spy.
     */
    reportCrash?: (input: { kind: 'storage.save.failed' }) => void;
    /** #1762 FR5 — writes the estimates' custom fields after the upload. Tests pass a stub. */
    activityFields?: Pick<IntervalsIcuActivityFieldsService, 'writeEstimates'>;
    /** #1762 FR7 — reads and saves the rowing FTP. Tests pass a stub. */
    rowingFtp?: Pick<IntervalsIcuRowingFtpService, 'fetchRowingFtp' | 'saveRowingFtp'>;
    /** #1762 — the rower's max heart rate for the easy-effort check. */
    maxHr?: number | null;
    /** #1761 — resolves once any async estimate input (VO2max's weight) is in, before the upload reads `estimates`. */
    estimatesReady?: () => Promise<void>;
    /** #1761 — the row's VO2max (profile + intervals.icu weight). Tests pass a stub. */
    vo2maxFor?: (session: WorkoutSession) => Promise<RowVo2max>;
  }

  let {
    session,
    onDone,
    onSaved,
    isDemo,
    personalBest,
    progress = null,
    ghost,
    routeGeometrySource,
    challengeStandingLine,
    laps = null,
    race = null,
    onFullResults,
    routeOfTheWeekCourseId = null,
    graphicsTier = null,
    routeOfTheWeek,
    c2Preference = sharedC2PushPreference,
    c2Auth = sharedC2Auth(),
    c2Push = new C2PushService({ apiBaseUrl: readApiBaseUrl() }),
    stravaPreference = sharedStravaPushPreference,
    syncStravaPreference = syncSharedStravaPushPreference,
    stravaAuth = sharedStravaAuth(),
    stravaPush = sharedStravaPush(),
    screenshotFor = rowScreenshotFor,
    sessionMedia = sharedSessionMedia(),
    subscribeSaveFailures = defaultOnSaveFailure,
    retrySave = defaultSaveCompletedSession,
    reportCrash = (input) => {
      void crashReporterService.reportCrash(input);
    },
    activityFields = intervalsIcuActivityFieldsService,
    rowingFtp,
    maxHr = effectiveMaxHr(heartRateProfileStore.get()),
    estimatesReady = () => Promise.resolve(),
    vo2maxFor = (s) => loadRowVo2max(s),
  }: Props = $props();

  /** Where the save has got to. */
  type SaveState =
    | { phase: 'idle' }
    | { phase: 'saving' }
    | { phase: 'saved'; activityUrl: string; wasAlreadySaved: boolean }
    | { phase: 'error'; message: string };

  const auth = getAuth();
  const { intervalsIcuActivityService, authService } = getServices();
  let save = $state<SaveState>({ phase: 'idle' });
  // Phase 5 push state. Remembered beside save so the saved-line can show
  // both outcomes together: intervals.icu saved + Logbook pushed.
  let c2Status = $state<
    | { phase: 'off' }
    | { phase: 'pushing' }
    | { phase: 'pushed'; url: string; wasDuplicate: boolean }
    | { phase: 'error'; message: string }
    | { phase: 'reconnect' }
  >({ phase: 'off' });

  function formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  /** The FIT bytes for this row. Encoder is dynamically imported so it stays out of the main chunk. */
  async function encode(s: WorkoutSession): Promise<Uint8Array> {
    const { encodeSession } = await import('../adapters/fitEncoderService');
    return encodeSession(s);
  }

  const canUpload = $derived(auth.isAuthenticated && !isDemo && !session.isGuest);
  // svelte-ignore state_referenced_locally
  const rotwService = routeOfTheWeek ?? new RouteOfTheWeekService({ getAccessToken: () => authService.getAccessToken() });
  const hasSamples = $derived(session.samples.length > 0);
  // #1608 AC1 — the pause card reads the same helper.
  const averagePower = $derived(roundedMean(session.samples, (s) => s.power));
  // #1139 FR4 — a structured workout with rests reports work averages over
  // the active laps only, and the rest apart from them.
  const hasRest = $derived((session.intervalBoundaries ?? []).some((b) => b.intensity === 'rest'));
  const work = $derived(hasRest ? computeWorkAverages(session) : null);
  const isSaved = $derived(save.phase === 'saved');
  // #1762 — the FTP estimate (and, with #1761, VO2max) for rows of 2 km of work or more.
  const ftpResult = $derived(estimateSessionFtp(session, maxHr));
  // #1761 — VO2max waits for the profile and intervals.icu's weight (D3);
  // the upload waits for it so both description lines go up together.
  let vo2max = $state<RowVo2max>({ kind: 'ineligible' });
  // svelte-ignore state_referenced_locally
  const vo2maxReady: Promise<void> = vo2maxFor(session)
    .catch((): RowVo2max => ({ kind: 'ineligible' }))
    .then((loaded) => {
      vo2max = loaded;
    });
  const estimates = $derived(summaryEstimates({ ftp: ftpResult, vo2max }));

  /** #1762 FR5 — define any missing fields, then one PUT of every value; a failure never touches the upload. */
  function writeEstimateFields(activityId: string): void {
    void runEither(activityFields.writeEstimates(activityId, estimates, authService)).then((outcome) => {
      if (Either.isLeft(outcome)) console.warn('[estimates] intervals.icu fields not written:', outcome.left.message);
    });
  }

  // The user's request (2026-12-30): a finished signed-in row goes to intervals.icu,
  // the Concept2 Logbook and Strava on its own, as soon as the summary shows,
  // with no Save button. Each push runs on its own: one failing never stops
  // another, and closing the summary (Done, Escape, backdrop) does not cancel
  // them, since they are plain promises that outlive the component.
  async function handleSave() {
    if (!canUpload || !hasSamples || save.phase === 'saving') return;
    save = { phase: 'saving' };

    // Rebuilt from the session on every attempt, so a retry after a network
    // failure can never resend a partial body (AC3.6).
    const bytes = await encode(session);
    await estimatesReady();
    await vo2maxReady;
    const outcome = await runEither(
      intervalsIcuActivityService.uploadActivity(session, bytes, authService, estimates),
    );

    if (Either.isLeft(outcome)) {
      save = { phase: 'error', message: outcome.left.message };
      return;
    }
    const uploaded = outcome.right;
    save = {
      phase: 'saved',
      activityUrl: uploaded.activityUrl,
      wasAlreadySaved: uploaded.status === 'already-uploaded',
    };
    onSaved?.(uploaded.activityId);
    writeEstimateFields(uploaded.activityId);
  }

  /**
   * The Logbook push, when the athlete has opted in and the Concept2 account
   * is linked (#999 D5(a)). No longer waits on the intervals.icu save. A new
   * tab has no link in sessionStorage yet: recover it from D1 first.
   */
  async function maybePushToC2(): Promise<void> {
    if (!c2Preference.isEnabled()) return;
    if (c2Auth.isLinked || (await c2Auth.hydrateFromStore().catch(() => null)) !== null) {
      await pushToC2();
    }
  }

  async function pushToC2(): Promise<void> {
    c2Status = { phase: 'pushing' };
    // 01-01: a fresh token first (Concept2's last 7 days), and a refresh for
    // the push to use if the Logbook still answers 401.
    const token = await c2Auth.freshAccessToken().catch(() => null);
    const result = await c2Push.push(session, token, () => c2Auth.refreshAccessToken());
    if (result.status === 'ok') {
      c2Status = { phase: 'pushed', url: result.resultUrl, wasDuplicate: false };
    } else if (result.status === 'duplicate') {
      c2Status = { phase: 'pushed', url: result.resultUrl, wasDuplicate: true };
    } else if (result.status === 'not-linked') {
      c2Status = { phase: 'off' };
    } else if (result.status === 'reconnect') {
      c2Status = { phase: 'reconnect' };
    } else {
      c2Status = { phase: 'error', message: result.message };
    }
  }

  // #417 — Strava is a profile setting, not a button: when the athlete has
  // said yes, every finished signed-in row goes up as soon as the summary
  // shows, whether or not it is saved to intervals.icu. Demo and guest rows
  // never reach it (`canUpload`). Strava's external_id makes a repeat a no-op.
  let stravaStatus = $state<
    | { phase: 'off' }
    | { phase: 'pushing' }
    | { phase: 'pushed'; url: string; result: StravaPushed['status'] }
    | { phase: 'error'; message: string }
  >({ phase: 'off' });

  async function pushToStrava(): Promise<void> {
    stravaStatus = { phase: 'pushing' };
    const bytes = await encode(session);
    // #1578 — Strava's API takes no photos, so the finish screenshot goes
    // up to VirtualRow and the description links it. No screenshot, no link.
    const shot = await screenshotFor(session.id).catch(() => null);
    const shotUrl = shot ? await Effect.runPromise(sessionMedia.upload(session.id, shot)) : null;
    const outcome = await runEither(stravaPush.push(session, bytes, stravaAuth, { description: stravaDescription(shotUrl) }));
    if (Either.isRight(outcome)) {
      stravaStatus = { phase: 'pushed', url: outcome.right.activityUrl, result: outcome.right.status };
    } else if (outcome.left._tag === 'StravaNotLinked') {
      // Setting on but no link on this device or in D1: say nothing rather
      // than nag on every row; the profile page shows the state.
      stravaStatus = { phase: 'off' };
    } else {
      stravaStatus = { phase: 'error', message: outcome.left.message };
    }
  }

  // The user (2026-12-30): no linked account, no upload. Check the link before
  // encoding or sending the finish screenshot anywhere.
  async function maybePushToStrava(): Promise<void> {
    if (!stravaPreference.isEnabled()) return;
    const token = await Effect.runPromise(stravaAuth.getFreshAccessToken()).catch(() => null);
    if (token === null) return;
    await pushToStrava();
  }

  onMount(() => {
    if (!canUpload || !hasSamples) return;
    void handleSave();
    void maybePushToC2();
    void syncStravaPreference()
      .catch(() => undefined)
      .then(() => maybePushToStrava());
  });

  async function handleDownload() {
    // #1574 D4-b — a demo row's activity name says it is simulated.
    const named = isDemo ? { ...session, routeName: `Simulated demo - ${session.routeName}` } : session;
    const bytes = await encode(named);
    triggerBlobDownload(bytes as BlobPart, 'application/octet-stream', activityFileName(session));
  }

  // #1170 FR1/FR4: watch for storage failures for this session and light the
  // banner. The listener forwards one crash telemetry per failure (FR4 /
  // "exactly once per failure") and ignores failures for other sessions —
  // the store is a module singleton shared across the app.
  let storageFailure = $state<WorkoutStoreSaveFailure | null>(null);
  // svelte-ignore state_referenced_locally
  const unsubscribeSaveFailures = subscribeSaveFailures((failure) => {
    if (failure.sessionId !== session.id) return;
    storageFailure = failure;
    reportCrash({ kind: 'storage.save.failed' });
  });
  onDestroy(() => {
    unsubscribeSaveFailures();
  });

  function handleRetrySave(): void {
    if (!storageFailure) return;
    const failure = storageFailure;
    storageFailure = null;
    retrySave(failure.userId, session, { isDemo: isDemo ?? false });
  }
</script>

<!-- #1511 UX-03 FR3 — Escape and a click on the backdrop close it, as Done does. -->
<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onDone(); }} />
<div
  class="session-summary-backdrop"
  role="dialog"
  aria-modal="true"
  aria-labelledby="session-summary-title"
  tabindex="-1"
  onclick={(e) => { if (e.target === e.currentTarget) onDone(); }}
  onkeydown={() => undefined}
>
  <div class="session-summary-modal">
    <div class="session-summary-header">
      {#if isDemo}<span class="session-summary-badge">Demo Row</span>{/if}
      <h2 id="session-summary-title">Workout complete</h2>
      <p class="session-summary-route">{session.routeName}</p>
      {#if routeGeometrySource === 'gate-chain'}
        <p class="session-summary-gate-chain-chip" role="note" aria-label="GPS trace note">
          GPS trace is a schematic line between start and finish — this route only knows its gates.
        </p>
      {/if}
    </div>

    {#if race}
      <RaceSummaryBlock {race} {onFullResults} />
    {/if}

    <div class="session-summary-stats">
      <div class="session-stat">
        <span class="session-stat-label">Distance</span>
        <span class="session-stat-value">{(session.distance / 1000).toFixed(2)} km</span>
      </div>
      <div class="session-stat">
        <span class="session-stat-label">Time</span>
        <span class="session-stat-value">{formatDuration(session.duration)}</span>
      </div>
      <div class="session-stat">
        <span class="session-stat-label">Avg Pace</span>
        <span class="session-stat-value">{formatPaceTenths(session.averagePace)}</span>
      </div>
      {#if session.heartRateAvg !== undefined}
        <div class="session-stat">
          <span class="session-stat-label">Avg HR</span>
          <span class="session-stat-value">{session.heartRateAvg}<span class="session-stat-unit">bpm</span></span>
        </div>
      {/if}
      {#if session.heartRateMax !== undefined}
        <div class="session-stat">
          <span class="session-stat-label">Max HR</span>
          <span class="session-stat-value">{session.heartRateMax}<span class="session-stat-unit">bpm</span></span>
        </div>
      {/if}
      {#if averagePower !== null}
        <div class="session-stat">
          <span class="session-stat-label">Avg Power</span>
          <span class="session-stat-value">{averagePower}<span class="session-stat-unit">W</span></span>
        </div>
      {/if}
      {#if work}
        <div class="session-stat" data-testid="session-summary-work-pace">
          <span class="session-stat-label">Work Pace</span>
          <span class="session-stat-value">{formatPaceTenths(work.averagePace ?? null)}</span>
        </div>
        <div class="session-stat" data-testid="session-summary-work-distance">
          <span class="session-stat-label">Work Distance</span>
          <span class="session-stat-value">{(work.distance / 1000).toFixed(2)} km</span>
        </div>
        <div class="session-stat" data-testid="session-summary-rest">
          <span class="session-stat-label">Rest</span>
          <span class="session-stat-value">{formatDuration(work.restDuration)} · {Math.round(work.restDistance)} m</span>
        </div>
      {/if}
      {#if laps !== null && laps >= 1}
        <div class="session-stat" data-testid="session-summary-laps">
          <span class="session-stat-label">Laps</span>
          <span class="session-stat-value">{laps}</span>
        </div>
      {/if}
    </div>

    <FtpSummary
      result={ftpResult}
      canSave={canUpload}
      athleteId={auth.user?.id ?? null}
      {...rowingFtp ? { service: rowingFtp } : {}}
    />

    <Vo2maxStat {vo2max} />

    <ProgressToasts {progress} />

    <!-- The race first: it is the question the row was rowed to (#338). -->
    {#if ghost}
      <GhostVerdict rowSeconds={session.duration} ghostSeconds={ghost.seconds} label={ghost.label} />
    {/if}

    {#if challengeStandingLine}
      <!--
        #415 AC5.2 — a comparison, not a placing. The row is not on the
        leaderboard; this line is only what rank it would have taken.
      -->
      <p
        class="session-summary-challenge-standing"
        data-testid="session-summary-challenge-standing"
      >
        {challengeStandingLine}
      </p>
    {/if}

    <RouteOfTheWeekPost
      service={rotwService}
      {session}
      courseId={routeOfTheWeekCourseId}
      isDemo={isDemo ?? false}
      signedIn={auth.isAuthenticated && !session.isGuest}
      defaultName={auth.user?.name ?? ''}
      tier={graphicsTier}
    />

    <RowBreakdown {session} {personalBest} />

    {#if storageFailure}
      <!--
        #1170 FR1 — non-dismissable banner shown when the row did not reach
        local storage. Download FIT falls back to the in-memory session, and
        Retry replays the save through the store (FR2 / FR3).
      -->
      <div
        class="session-summary-storage-failure"
        role="alert"
        data-testid="session-summary-storage-failure"
      >
        <p class="session-summary-storage-failure-message">This row wasn't saved.</p>
        <div class="session-summary-storage-failure-actions">
          <button
            class="btn btn-session-download"
            onclick={handleDownload}
            type="button"
            data-testid="session-summary-storage-failure-download"
          >
            Download FIT
          </button>
          <button
            class="btn btn-session-retry"
            onclick={handleRetrySave}
            type="button"
            data-testid="session-summary-storage-failure-retry"
          >
            Retry
          </button>
        </div>
      </div>
    {/if}

    {#if save.phase === 'saving'}
      <p class="session-summary-saved" data-testid="session-summary-intervals-saving">Saving to intervals.icu…</p>
    {:else if save.phase === 'error'}
      <p class="session-summary-error" role="alert">
        {save.message}
        <button type="button" class="btn-session-retry" data-testid="session-summary-intervals-retry" onclick={handleSave}>Retry</button>
      </p>
    {/if}

    {#if isSaved && save.phase === 'saved'}
      <p class="session-summary-saved">
        {save.wasAlreadySaved ? 'This row was already saved to intervals.icu.' : 'Saved to intervals.icu.'}
        <a href={save.activityUrl} target="_blank" rel="noreferrer">View on intervals.icu</a>
      </p>
    {/if}

    {#if c2Status.phase === 'pushing'}
      <p class="session-summary-saved" data-testid="session-summary-c2-pushing">
        Pushing to Concept2 Logbook…
      </p>
    {:else if c2Status.phase === 'pushed'}
      <p class="session-summary-saved" data-testid="session-summary-c2-pushed">
        {c2Status.wasDuplicate
          ? 'This row was already in your Concept2 Logbook.'
          : 'Pushed to your Concept2 Logbook.'}
        <a href={c2Status.url} target="_blank" rel="noreferrer">View on Concept2</a>
      </p>
    {:else if c2Status.phase === 'error'}
      <p class="session-summary-error" role="alert" data-testid="session-summary-c2-error">
        Concept2 Logbook push failed: {c2Status.message}
      </p>
    {:else if c2Status.phase === 'reconnect'}
      <p class="session-summary-error" role="alert" data-testid="session-summary-c2-reconnect">
        Concept2 no longer accepts this link. Reconnect Concept2 on your profile page, and later rows will upload again.
      </p>
    {/if}

    {#if stravaStatus.phase === 'pushing'}
      <p class="session-summary-saved" data-testid="session-summary-strava-pushing">Posting to Strava…</p>
    {:else if stravaStatus.phase === 'pushed'}
      <p class="session-summary-saved" data-testid="session-summary-strava-pushed">
        {stravaStatus.result === 'already-uploaded'
          ? 'This row is already on Strava.'
          : stravaStatus.result === 'processing'
            ? 'Sent to Strava. It will appear there in a moment.'
            : 'Posted to Strava.'}
        <a href={stravaStatus.url} target="_blank" rel="noreferrer">View on Strava</a>
      </p>
    {:else if stravaStatus.phase === 'error'}
      <p class="session-summary-error" role="alert" data-testid="session-summary-strava-error">
        Strava upload failed: {stravaStatus.message}
        <button type="button" class="btn-session-retry" data-testid="session-summary-strava-retry" onclick={pushToStrava}>Retry</button>
      </p>
    {/if}

    <div class="session-summary-actions">
      <div class="session-summary-secondary">
        <button class="btn btn-session-download" onclick={handleDownload} type="button">
          ⤓ Download .fit
        </button>
        <button class="btn btn-session-done" onclick={onDone} type="button">
          Done
        </button>
      </div>
    </div>
  </div>
</div>
