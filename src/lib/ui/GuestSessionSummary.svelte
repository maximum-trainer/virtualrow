<!--
  GuestSessionSummary (issue #221, ported to Svelte for #542 P1). The
  end-of-session summary for a guest (or a signed-out demo): the copy is about
  what signing in would have kept. No upload — a guest has nothing to save to.
  #1574 FR4–FR6: the row is only kept by downloading it, so the summary offers
  Download FIT, says so, and asks before the page is left un-downloaded. A demo
  row's FIT activity name says it is simulated (D4-b).
  DOM, class names and copy kept verbatim vs the pre-#542 component so the
  Playwright guest-summary selectors keep resolving.
-->
<script lang="ts">
  import type { WorkoutSession } from '../types/index';
  import { formatSplitTenths } from '../utils/formatters';
  import RowBreakdown from './RowBreakdown.svelte';
  import FtpSummary from './FtpSummary.svelte';
  import { estimateSessionFtp } from '../domain/ftpEstimate';
  import Vo2maxStat from './Vo2maxStat.svelte';
  import { loadRowVo2max } from './vo2maxLoader';
  import type { RowVo2max } from '../domain/rowVo2max';
  import RaceSummaryBlock from './RaceSummaryBlock.svelte';
  import type { RaceRowRecord } from './raceRowSummary';
  import { activityFileName, triggerBlobDownload } from '../utils/exporters';
  import './GuestSessionSummary.css';

  interface Props {
    session: WorkoutSession;
    onRowAgain: () => void;
    onExit: () => void;
    /** Sign in from the summary. Omitted when there is nothing to sign in to. */
    onSignIn?: () => void;
    /** True when the session ran on simulated devices, so it is never read as a real row. */
    isDemo?: boolean;
    /** #1514 UX-06 FR3 — the race this row was; its Race block opens the summary. */
    race?: RaceRowRecord | null;
    /** #1514 UX-06 FR3 — "Full results": open the race's results table. */
    onFullResults?: ((raceId: string) => void) | undefined;
    /** The FIT bytes for a row. Defaults to the lazy-loaded encoder; tests pass a stub. */
    encode?: ((session: WorkoutSession) => Promise<Uint8Array>) | undefined;
    /** Saves the bytes as a file. Defaults to a browser download; tests pass a spy. */
    download?: ((bytes: Uint8Array, filename: string) => void) | undefined;
    /** #1761 D4 — a guest's VO2max from the local profile only, never intervals.icu. Tests pass a stub. */
    vo2maxFor?: ((session: WorkoutSession) => Promise<RowVo2max>) | undefined;
  }

  /** The encoder is dynamically imported so it stays out of the main chunk. */
  async function encodeFit(s: WorkoutSession): Promise<Uint8Array> {
    const { encodeSession } = await import('../adapters/fitEncoderService');
    return encodeSession(s);
  }

  function saveFile(bytes: Uint8Array, filename: string): void {
    triggerBlobDownload(bytes as BlobPart, 'application/octet-stream', filename);
  }

  let {
    session,
    onRowAgain,
    onExit,
    onSignIn,
    isDemo,
    race = null,
    onFullResults,
    encode = encodeFit,
    download = saveFile,
    vo2maxFor = (s) => loadRowVo2max(s, { latestWeight: () => Promise.resolve(null) }),
  }: Props = $props();

  let vo2max = $state<RowVo2max>({ kind: 'ineligible' });
  // svelte-ignore state_referenced_locally
  void vo2maxFor(session)
    .catch((): RowVo2max => ({ kind: 'ineligible' }))
    .then((loaded) => {
      vo2max = loaded;
    });

  const hasSamples = $derived(session.samples.length > 0);
  let downloaded = $state(false);
  let downloading = $state(false);
  let downloadError = $state<string | null>(null);

  async function handleDownload(): Promise<void> {
    if (!hasSamples || downloading) return;
    downloading = true;
    downloadError = null;
    try {
      // D4-b — the activity name inside the file says it is simulated too.
      const named = isDemo ? { ...session, routeName: `Simulated demo - ${session.routeName}` } : session;
      const bytes = await encode(named);
      download(bytes, activityFileName(session));
      downloaded = true;
    } catch (err) {
      downloadError = err instanceof Error ? err.message : 'The FIT file could not be made.';
    } finally {
      downloading = false;
    }
  }

  /** FR6 — the row cannot be recovered once the page goes, so ask first. */
  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (downloaded || !hasSamples) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  const distanceKm = $derived((session.distance / 1000).toFixed(2));
  const avgHR = $derived(
    session.heartRateAvg ??
      (session.heartRateSamples && session.heartRateSamples.length > 0
        ? Math.round(session.heartRateSamples.reduce((s, h) => s + h.bpm, 0) / session.heartRateSamples.length)
        : null),
  );
  const maxHR = $derived(
    session.heartRateMax ??
      (session.heartRateSamples && session.heartRateSamples.length > 0
        ? session.heartRateSamples.reduce((m, h) => Math.max(m, h.bpm), 0)
        : null),
  );

  // Name exactly the stats this summary is showing, so the offer matches what
  // the visitor can actually see they are about to lose.
  const preservedList = $derived.by(() => {
    const preserved = [
      'distance',
      'time',
      'average pace',
      'calories',
      ...(avgHR !== null || maxHR !== null ? ['heart rate'] : []),
    ];
    return `${preserved.slice(0, -1).join(', ')} and ${preserved[preserved.length - 1]}`;
  });
</script>

<!-- #1511 UX-03 FR3 — Escape and a click on the backdrop leave it, as Exit does. -->
<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onExit(); }} onbeforeunload={onBeforeUnload} />
<div
  class="guest-summary-backdrop"
  role="dialog"
  aria-modal="true"
  aria-labelledby="guest-summary-title"
  tabindex="-1"
  onclick={(e) => { if (e.target === e.currentTarget) onExit(); }}
  onkeydown={() => undefined}
>
  <div class="guest-summary-modal">
    <div class="guest-summary-header">
      <span class="guest-badge">{isDemo ? 'Demo Row' : 'Guest Session'}</span>
      <h2 id="guest-summary-title">Session Complete</h2>
      <p class="guest-summary-route">{session.routeName}</p>
      <p class="guest-summary-unsaved">
        {isDemo
          ? 'This was a demo on simulated data, and nothing has been saved.'
          : 'This session has not been saved.'}
        Signing in with intervals.icu would have kept your {preservedList} for this row.
      </p>
    </div>

    {#if race}
      <RaceSummaryBlock {race} {onFullResults} variant="guest" />
    {/if}

    <div class="guest-summary-stats">
      <div class="guest-stat">
        <span class="guest-stat-label">Distance</span>
        <span class="guest-stat-value">{distanceKm} km</span>
      </div>
      <div class="guest-stat">
        <span class="guest-stat-label">Time</span>
        <span class="guest-stat-value">{formatDuration(session.duration)}</span>
      </div>
      <div class="guest-stat">
        <span class="guest-stat-label">Avg Pace</span>
        <span class="guest-stat-value">{formatSplitTenths(session.averagePace)}<span class="guest-stat-unit">/500m</span></span>
      </div>
      <div class="guest-stat">
        <span class="guest-stat-label">Calories</span>
        <span class="guest-stat-value">{session.calories} <span class="guest-stat-unit">kcal</span></span>
      </div>
      {#if avgHR !== null}
        <div class="guest-stat">
          <span class="guest-stat-label">Avg HR</span>
          <span class="guest-stat-value">{avgHR} <span class="guest-stat-unit">bpm</span></span>
        </div>
      {/if}
      {#if maxHR !== null}
        <div class="guest-stat">
          <span class="guest-stat-label">Max HR</span>
          <span class="guest-stat-value">{maxHR} <span class="guest-stat-unit">bpm</span></span>
        </div>
      {/if}
    </div>

    <!-- #1762 AC7 — a guest sees the FTP estimate; nothing is read from or sent to intervals.icu. -->
    <FtpSummary result={estimateSessionFtp(session)} canSave={false} athleteId={null} />
    <!-- #1761 D4 — a guest sees the VO2max estimate too, from the weight in Settings. -->
    <Vo2maxStat {vo2max} />

    <!-- #1574 FR4/FR5 — above the breakdown, so a phone shows it without scrolling. -->
    <div class="guest-summary-download">
      <p class="guest-summary-download-note" data-testid="guest-summary-download-note">
        This row won't be saved. Download the FIT file before you leave.
      </p>
      <button
        class="btn btn-guest-download"
        data-testid="guest-summary-download"
        onclick={() => void handleDownload()}
        disabled={!hasSamples || downloading}
        type="button"
      >
        {downloaded ? '✓ FIT downloaded' : isDemo ? '⤓ Download FIT (simulated demo)' : '⤓ Download FIT'}
      </button>
      {#if downloadError}
        <p class="guest-summary-download-error" role="alert">{downloadError}</p>
      {/if}
    </div>

    <!-- No comparison with a best: a guest has no history to keep one in. -->
    <RowBreakdown {session} />

    <div class="guest-summary-actions">
      {#if onSignIn}
        <button class="btn btn-guest-sign-in" onclick={onSignIn} type="button">
          🔑 Sign in to save future rows
        </button>
      {/if}
      <button class="btn btn-guest-row-again" onclick={onRowAgain} type="button">
        ▶ Row Again
      </button>
      <button class="btn btn-guest-exit" onclick={onExit} type="button">
        Done
      </button>
    </div>
  </div>
</div>
