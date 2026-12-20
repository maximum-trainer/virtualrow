<!--
  The numbers, on the stage (#335). Svelte 5 port of RowHud.tsx (#542 P1).

  They used to live in a panel under the canvas. On a phone or a tablet propped
  against an erg that panel is below the fold, so the split a rower is rowing
  to was the one thing on the screen they could not see - and the 3D view they
  could see was a card with page chrome around it.

  Everything here sits over the stage: the strip along the bottom, the controls
  under it, and the fullscreen button in the corner. Which tiles appear is
  `metricTiles`, because it is a judgement about legibility rather than a list.

  DOM, class names and copy are kept verbatim vs the pre-#542 component so the
  Playwright selectors keep resolving (AC2).
-->
<script lang="ts">
  import OnWaterChip from './OnWaterChip.svelte';
  import { metricTiles, hudTileLabel, raceTiles, type HudLayout, type HudMetric, type HudTile } from './rowHudPlan';
  import { formatSplit, formatTime } from '../utils/formatters';
  import {
    averageSplitSecondsPer500,
    metresPerStroke as metresPerStrokeFn,
    projectedFinishMs,
  } from '../domain/projectedFinish';
  import { formatGap, formatGapWithTime } from '../scene/ghost';
  import type { FullscreenControl } from './fullscreenControl';
  import type { CameraView } from './cameraView.svelte';
  import ForceCurvePanel from './ForceCurvePanel.svelte';
  import { forceCurvePanelVisible } from '../adapters/forceCurvePanelPreferenceStore';
  import type { PresenceMark } from './presenceMark';
  import LiveRowersPanel from './LiveRowersPanel.svelte';
  import type { LiveRowerRow } from '../domain/liveRowerRows';
  import { END_ROW_QUESTION } from './rowLeaveGuard';
  import { createIdleFade } from './idleFade';
  import type { PaceTargetGap } from './paceTargetGap';
  import StrokePanel from './StrokePanel.svelte';
  import { strokePanelPreferenceStore } from '../adapters/strokePanelPreferenceStore';
  import type { StrokeLog } from '../domain/strokeLog';
  import PauseCard from './PauseCard.svelte';
  import type { RowSoFar } from '../domain/rowSoFar';
  import type { HeartRateZone } from '../domain/heartRateZones';
  import './RowHud.css';

  interface Props {
    /** Seconds per 500 m, or null before the first stroke. */
    paceSecondsPer500: number | null;
    strokeRate: number | null;
    power: number | null;
    heartRate: number | null;
    distanceMeters: number;
    elapsedMs: number;
    paused: boolean;
    onPause: () => void;
    onResume: () => void;
    onReset: () => void;
    onEnd: () => void;
    fullscreen: FullscreenControl;
    /**
     * The boat being chased (#338), or nothing when rowing alone. `gapMeters`
     * is null until the row starts, when two boats on the line have no gap
     * between them worth reading.
     */
    ghost?: { gapMeters: number | null; gapSeconds?: number | null; label: string } | null;
    /**
     * Lap tracking for a looped route (#647 FR4). `currentLap` is 1-indexed
     * and `completed` is the floor of distance ÷ route length. When
     * `completed` is 0 and the row is on its first lap, the badge is hidden
     * so the HUD stays uncluttered on a non-looped row.
     */
    lap?: { currentLap: number; completed: number } | null;
    /**
     * #815 — the camera view and how to move to the next one (the ride page
     * passes its `CameraViewStore`, the same one `V` cycles). Omitted, the
     * corner shows the fullscreen button alone.
     */
    camera?: {
      readonly view: CameraView;
      cycle: () => void;
      /** #1609 — nudge the current view; omitted, no nudge buttons. */
      readonly nudge?: { readonly distance: number; readonly orbitDeg: number };
      readonly canNudge?: boolean;
      readonly canOrbit?: boolean;
      closer?: () => void;
      further?: () => void;
      orbitLeft?: () => void;
      orbitRight?: () => void;
      resetNudge?: () => void;
    } | null;
    /**
     * #1138 — rower-configurable tile layout. When null or empty for a given
     * width the default list for that width is shown (FR4).
     */
    layout?: HudLayout | null;
    /**
     * #1138 — target the row is being measured against, for distance-remaining,
     * time-remaining and projected finish. Null on a free row.
     */
    target?:
      | { readonly kind: 'distance'; readonly metres: number }
      | { readonly kind: 'time'; readonly ms: number }
      | null;
    /** #1138 — stroke count since the start, for metres-per-stroke. */
    totalStrokes?: number | null;
    /**
     * Latest stroke for display (PM5 Newtons or relative SmartRow samples). Null on
     * FTMS and before the first curve; the panel then stays hidden.
     */
    forceCurve?: readonly number[] | null;
    /** #1137 FR2 — the rower opted in to the panel on a phone (Dan 12-12). */
    forceCurveOnPhones?: boolean;
    /** #1145 — the on-water share of erg speed, or null in Erg mode (no chip). */
    onWaterShare?: number | null;
    /** #1422 (RR-24) FR1 — whether other rowers can see me; null with the setting off. */
    presence?: PresenceMark | null;
    /** #1420 (RR-22) FR1 — who else is on the route, nearest first; empty hides the tile. */
    liveRowers?: readonly LiveRowerRow[];
    /** #1420 FR1 — each rower's boat colour, by player id. */
    liveRowerColours?: ReadonlyMap<string, string>;
    /** #1420 FR5 — a join or leave note. */
    liveRowerNote?: string | null;
    /** #1425 (RR-27) FR4 — the rower pinned with "Row with", and the pin control. */
    pinnedRowerId?: string | null;
    onPinRower?: ((playerId: string | null) => void) | undefined;
    /**
     * #1513 UX-05 FR2, FR3 — in a race: metres left to the line, and race
     * time from my own "Go" (null before it).
     */
    race?: { readonly toTheLineMetres: number; readonly raceElapsedMs: number | null } | null;
    /** #1513 FR4 — Pause and Reset are hidden from "Attention" until my crew is done. */
    controlsLocked?: boolean;
    /** #1513 FR4 — End Workout asks this first (leaving a race marks the crew DNF). */
    endConfirm?: string | null;
    /**
     * #1514 (UX-06) FR5 — a link would leave the row screen mid-row: ask
     * "End your row?" with Save, Discard and Keep rowing. Null, not asked.
     */
    leaveConfirm?: { onSave: () => void; onDiscard: () => void; onStay: () => void } | null;
    /**
     * #1605 — the Immersive row view: the tiles stand bare over the scene
     * and the buttons fade after a few idle seconds (FR3, FR4).
     */
    immersive?: boolean;
    /** #1606 — the gap to the current segment's pace band, under the split; null hides the line. */
    paceGap?: PaceTargetGap | null;
    /** #1607 — the ride's stroke log; omitted, there is no stroke panel. */
    strokeLog?: StrokeLog | null;
    /** #1607 — changes whenever the log does. */
    strokeVersion?: number;
    /** #1607 FR3 — the current segment's target split, for the trends' line. */
    splitTarget?: number | null;
    /** #1608 FR1 — the row so far, for the pause card; null, no card. */
    pauseSummary?: RowSoFar | null;
    /** #1608 FR1 — the pause card's Settings button. */
    onSettings?: (() => void) | null;
    /** #1610 FR2 — the live heart rate's training zone; null, no colour and no label. */
    hrZone?: HeartRateZone | null;
  }

  let {
    paceSecondsPer500,
    strokeRate,
    power,
    heartRate,
    distanceMeters,
    elapsedMs,
    paused,
    onPause,
    onResume,
    onReset,
    onEnd,
    fullscreen,
    ghost = null,
    lap = null,
    camera = null,
    layout = null,
    target = null,
    totalStrokes = null,
    forceCurve = null,
    forceCurveOnPhones = false,
    onWaterShare = null,
    presence = null,
    liveRowers = [],
    liveRowerColours = new Map(),
    liveRowerNote = null,
    pinnedRowerId = null,
    onPinRower,
    race = null,
    controlsLocked = false,
    endConfirm = null,
    leaveConfirm = null,
    immersive = false,
    paceGap = null,
    strokeLog = null,
    strokeVersion = 0,
    splitTarget = null,
    pauseSummary = null,
    onSettings = null,
    hrZone = null,
  }: Props = $props();

  /** #1610 — the zone on a five-step colour scale, whatever the number of zones. */
  const zoneBand = (z: HeartRateZone): number => (z.of <= 1 ? 5 : Math.round(((z.zone - 1) / (z.of - 1)) * 4) + 1);

  // #1607 FR4 — the stroke panel opens from a HUD button and remembers it (D1: closed by default).
  let strokePanelOpen = $state(strokePanelPreferenceStore.get().open);
  $effect(() => strokePanelPreferenceStore.subscribe((next) => (strokePanelOpen = next.open)));
  const toggleStrokePanel = () => strokePanelPreferenceStore.set({ open: !strokePanelOpen });

  let confirmingEnd = $state(false);
  const requestEnd = () => {
    if (endConfirm) confirmingEnd = true;
    else onEnd();
  };

  // #1605 FR4 — in Immersive the buttons and the camera chip fade when the
  // rower is idle; any pointer or key input, or focus on one, brings them
  // back, and an open confirm holds them up.
  let idle = $state(false);
  let hudEl = $state<HTMLDivElement | null>(null);
  const fade = createIdleFade((next) => (idle = next));
  $effect(() => {
    if (!immersive) {
      fade.hold(true);
      return;
    }
    fade.hold(false);
    const wake = () => fade.activity();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, wake, { passive: true });
    hudEl?.addEventListener('focusin', wake);
    // A finger on a faded button only wakes the controls: the tap that
    // follows is not a press of a button the rower could not see.
    let swallow = false;
    const onDown = (event: PointerEvent) => {
      swallow = idle && event.pointerType === 'touch' && event.target instanceof Element && !!event.target.closest('.activity-controls, .row-hud-actions');
    };
    const onClick = (event: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      event.preventDefault();
      event.stopPropagation();
    };
    hudEl?.addEventListener('pointerdown', onDown, true);
    hudEl?.addEventListener('click', onClick, true);
    return () => {
      for (const e of events) window.removeEventListener(e, wake);
      hudEl?.removeEventListener('focusin', wake);
      hudEl?.removeEventListener('pointerdown', onDown, true);
      hudEl?.removeEventListener('click', onClick, true);
    };
  });
  $effect(() => {
    if (immersive) fade.hold(!!leaveConfirm || confirmingEnd);
  });
  $effect(() => () => fade.dispose());

  // The page's PM5 frame may or may not repeat the curve between strokes;
  // the panel keeps the last one either way, so it never blinks out.
  let latestCurve = $state.raw<readonly number[] | null>(null);
  $effect(() => {
    if (forceCurve && forceCurve.length > 0) latestCurve = forceCurve;
  });

  const CAMERA_VIEW_LABEL: Record<CameraView, string> = {
    chase: 'Chase',
    side: 'Side',
    bow: 'Bow',
    stern: 'Stern',
    high: 'High',
    cockpit: 'Cockpit',
  };

  /**
   * How wide the window is, kept current.
   *
   * `metricTiles` is a pure function of the width, so something has to tell it
   * when the width changes - a phone turning landscape is the case that
   * matters, and it crosses the six-tile threshold in one event.
   */
  let width = $state(typeof window === 'undefined' ? 1280 : window.innerWidth);

  $effect(() => {
    const measure = () => {
      width = window.innerWidth;
    };
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    // Once on mount as well: the first value may have been read before the
    // browser settled on a width, and a rower who never resizes would keep
    // that guess.
    measure();
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  });

  /**
   * `F` for fullscreen, alongside the `V` that cycles the camera (#328; the
   * camera button in the corner does the same, #815).
   *
   * Ignored while the rower is typing, because the row screen is not the only
   * thing on the page: the debug panel and the workout builder both have
   * fields, and a shortcut that fires inside them types nothing and does
   * something startling instead.
   */
  $effect(() => {
    const toggle = fullscreen.toggle;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'f' && event.key !== 'F') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const valueFor = (tile: HudTile): string => {
    if (tile === 'toTheLine') return `${Math.max(0, Math.round(race?.toTheLineMetres ?? 0))}`;
    if (tile === 'time' && race) return formatTime(race.raceElapsedMs ?? 0);
    return metricValue(tile);
  };

  const metricValue = (metric: HudMetric): string => {
    // The number, and only the number. Its unit is in the label above it
    // (#344): at 32px `187 W` does not fit a tile on a 320px phone, and a
    // truncated reading is worse than a small one.
    switch (metric) {
      case 'split':
        return formatSplit(paceSecondsPer500);
      case 'avgSplit': {
        const avg = averageSplitSecondsPer500(elapsedMs, distanceMeters);
        return formatSplit(avg);
      }
      case 'spm':
        return `${strokeRate ?? '--'}`;
      case 'power':
        return `${power ?? '--'}`;
      case 'hr':
        return `${heartRate ?? '--'}`;
      case 'distance':
        return `${Math.round(distanceMeters)}`;
      case 'distanceRemaining': {
        if (!target || target.kind !== 'distance') return '--';
        return `${Math.max(0, Math.round(target.metres - distanceMeters))}`;
      }
      case 'time':
        return formatTime(elapsedMs);
      case 'timeRemaining': {
        if (!target || target.kind !== 'time') return '--';
        return formatTime(Math.max(0, target.ms - elapsedMs));
      }
      case 'projectedFinish': {
        if (!target || target.kind !== 'distance') return '--';
        const avg = averageSplitSecondsPer500(elapsedMs, distanceMeters);
        const projected = projectedFinishMs({
          elapsedMs,
          distanceMetres: distanceMeters,
          targetMetres: target.metres,
          averageSplitSecondsPer500: avg,
        });
        return projected === null ? '--' : formatTime(projected);
      }
      case 'metresPerStroke': {
        const mps = metresPerStrokeFn(distanceMeters, totalStrokes ?? 0);
        return mps === null ? '--' : mps.toFixed(1);
      }
    }
  };

  const ownTiles = $derived(metricTiles(width, layout ?? { wide: null, narrow: null }));
  const tiles = $derived<readonly HudTile[]>(race ? raceTiles(ownTiles) : ownTiles);

  // The open stroke panel draws the curve itself (#1607 FR2).
  const showForceCurve = $derived(
    !(strokeLog && strokePanelOpen) && forceCurvePanelVisible(latestCurve !== null, width, forceCurveOnPhones),
  );

  const gapLead = (gapMeters: number): 'level' | 'ahead' | 'behind' =>
    Math.abs(gapMeters) < 1 ? 'level' : gapMeters > 0 ? 'ahead' : 'behind';

  // #438 AC7 — the offline mark can be put away; it stays away while the
  // Worker is still out of reach and comes back once the rower was online.
  let presenceDismissed = $state(false);
  $effect(() => {
    if (!presence?.dismissible) presenceDismissed = false;
  });
  const shownPresence = $derived(presence && !(presence.dismissible && presenceDismissed) ? presence : null);
</script>

<div class="row-hud{immersive ? ' row-hud--immersive' : ''}{immersive && idle ? ' row-hud--idle' : ''}" bind:this={hudEl}>
  <div class="row-hud-actions">
    {#if camera}
      <button
        type="button"
        class="btn-hud-action btn-hud-camera"
        onclick={camera.cycle}
        title="Camera: {camera.view} (V)"
        aria-label="Camera: {camera.view} (press V to cycle)"
        data-view={camera.view}
      >
        <span class="btn-hud-camera-icon" aria-hidden="true">🎥</span>
        <span class="btn-hud-camera-label">{CAMERA_VIEW_LABEL[camera.view]}</span>
      </button>
      {#if camera.canNudge && camera.closer && camera.further}
        <!-- #1609 FR2 — nudge the view: closer, further, orbit, reset. -->
        <div class="row-hud-camera-nudges" role="group" aria-label="Move the camera" data-testid="camera-nudges">
          <button type="button" class="btn-hud-action btn-hud-nudge" aria-label="Camera closer (=)" title="Closer (=)" onclick={camera.closer}>＋</button>
          <button type="button" class="btn-hud-action btn-hud-nudge" aria-label="Camera further (-)" title="Further (-)" onclick={camera.further}>－</button>
          {#if camera.canOrbit && camera.orbitLeft && camera.orbitRight}
            <button type="button" class="btn-hud-action btn-hud-nudge" aria-label="Turn the camera left ([)" title="Turn left ([)" onclick={camera.orbitLeft}>⟲</button>
            <button type="button" class="btn-hud-action btn-hud-nudge" aria-label="Turn the camera right (])" title="Turn right (])" onclick={camera.orbitRight}>⟳</button>
          {/if}
          {#if camera.nudge && (camera.nudge.distance !== 1 || camera.nudge.orbitDeg !== 0) && camera.resetNudge}
            <button type="button" class="btn-hud-action btn-hud-nudge" data-testid="camera-nudge-reset" aria-label="Reset the camera view" title="Reset view" onclick={camera.resetNudge}>↺</button>
          {/if}
        </div>
      {/if}
    {/if}
    <button
      type="button"
      class="btn-hud-action btn-hud-fullscreen"
      onclick={fullscreen.toggle}
      aria-pressed={fullscreen.active}
      title="Fullscreen (F)"
      aria-label={fullscreen.active ? 'Leave fullscreen' : 'Fill the screen with the row'}
    >
      <span aria-hidden="true">{fullscreen.active ? '⤡' : '⛶'}</span>
    </button>
    {#if strokeLog}
      <button
        type="button"
        class="btn-hud-action btn-hud-strokes"
        data-testid="stroke-panel-toggle"
        onclick={toggleStrokePanel}
        aria-expanded={strokePanelOpen}
        aria-label="Strokes panel"
        title="Stroke panel"
      >
        <span aria-hidden="true">📊</span>
        <span class="btn-hud-strokes-label">Strokes</span>
      </button>
    {/if}
    <!-- #1145 — beside the corner actions, so nothing covers it. -->
    <OnWaterChip share={onWaterShare} />
  </div>

  {#if showForceCurve}
    <!-- The panel scales the samples without labelling an absolute force. -->
    <div class="row-hud-force-curve">
      <ForceCurvePanel curve={latestCurve} />
    </div>
  {/if}

  {#if strokeLog && strokePanelOpen}
    <!-- #1607 — over the scene but counted in the HUD insets, so the boat is framed clear of it. -->
    <div class="row-hud-stroke-panel">
      <StrokePanel log={strokeLog} version={strokeVersion} {splitTarget} onClose={toggleStrokePanel} />
    </div>
  {/if}

  {#if lap && lap.completed > 0}
    <!-- #647 FR4 — lap badge on a looped row. Hidden on a non-looped row so
         the HUD is unchanged for every row that doesn't opt in. -->
    <p class="row-hud-lap" data-testid="row-hud-lap">
      <span class="row-hud-lap-value">Lap {lap.currentLap}</span>{' '}
      <span class="row-hud-lap-label">({lap.completed} completed)</span>
    </p>
  {/if}

  <!-- The "Live" mark and the "On this route" tile share one row, so they
       never stack over each other or the workout bar (laptop run, 15 Dec 2026). -->
  <div class="row-hud-presence-row" data-testid="row-hud-presence-row">
    {#if shownPresence}
      <!-- #1422 (RR-24) FR1 — can the others on this route see me? -->
      <p class="row-hud-presence" data-testid="row-hud-presence" data-tone={shownPresence.tone} role="status">
        {shownPresence.text}
        {#if shownPresence.dismissible}
          <button
            type="button"
            class="row-hud-presence-dismiss"
            data-testid="row-hud-presence-dismiss"
            aria-label="Dismiss"
            onclick={() => (presenceDismissed = true)}
          >×</button>
        {/if}
      </p>
    {/if}

    <!-- #1420 (RR-22) — who else is on the route; FR7: inside the HUD, so it keeps its layout and insets. -->
    <LiveRowersPanel rows={liveRowers} colours={liveRowerColours} note={liveRowerNote} pinnedId={pinnedRowerId} onPin={onPinRower} />
  </div>

  {#if ghost && ghost.gapMeters !== null}
    <!-- The lead is in the sign as well as in the colour (#344): a rower who
         cannot tell the greens from the reds reads the same thing. -->
    <p class="row-hud-gap" data-lead={gapLead(ghost.gapMeters)}>
      <!-- #1191 FR5 — "+12 m · 2.9 s". Seconds collapse out when the rower
           is at a dead stop; `formatGap` is the compatible fallback the
           Playwright specs still match on. -->
      <span class="row-hud-gap-value">{
        ghost.gapSeconds != null
          ? formatGapWithTime(ghost.gapMeters, ghost.gapSeconds)
          : formatGap(ghost.gapMeters)
      }</span>{' '}
      <span class="row-hud-gap-label">on {ghost.label}</span>
    </p>
  {/if}

  {#if paused && !controlsLocked && pauseSummary && !leaveConfirm && !confirmingEnd}
    <PauseCard summary={pauseSummary} {onResume} onRestart={onReset} onEnd={requestEnd} {onSettings} />
  {/if}

  <div class="row-hud-strip">
    <!-- The class names are the ones the panel below the stage used. The
         tiles moved and were restyled; they are still the same six numbers,
         and everything that reads them - a rower's eye included - should not
         have to be retaught where they are. -->
    <div class="activity-stats-grid" data-count={tiles.length}>
      {#each tiles as metric (metric)}
        <div
          class="activity-stat-card"
          data-metric={metric}
          data-zone-band={metric === 'hr' && hrZone ? zoneBand(hrZone) : undefined}
        >
          <span class="activity-stat-label">{hudTileLabel(metric, width)}</span>
          <span class="activity-stat-value">{valueFor(metric)}{#if metric === 'hr' && hrZone}<span class="activity-stat-zone" data-testid="hr-zone" aria-label="zone {hrZone.zone}"> {hrZone.label}</span>{/if}</span>
          {#if metric === 'split' && paceGap}
            <!-- #1606 — the gap to the pace band; the words carry it, the colour repeats it (FR2). -->
            <span class="activity-stat-target" data-gap={paceGap.kind} data-testid="split-target-gap">
              <span aria-hidden="true">{paceGap.text}</span>
              <span class="sr-only">{paceGap.label}</span>
            </span>
          {/if}
        </div>
      {/each}
    </div>

    <div class="activity-controls">
      {#if leaveConfirm}
        <div class="activity-end-confirm" role="alertdialog" aria-label={END_ROW_QUESTION} data-testid="row-hud-leave-confirm">
          <span>{END_ROW_QUESTION}</span>
          <button class="btn btn-activity-control" type="button" onclick={leaveConfirm.onSave}>Save</button>
          <button class="btn btn-activity-control btn-activity-control--danger" type="button" onclick={leaveConfirm.onDiscard}>Discard</button>
          <button class="btn btn-activity-control btn-activity-control--subtle" type="button" onclick={leaveConfirm.onStay}>Keep rowing</button>
        </div>
      {:else if confirmingEnd && endConfirm}
        <!-- #1513 FR4 — leaving a race early marks the crew DNF: ask first. -->
        <div class="activity-end-confirm" role="alertdialog" aria-label={endConfirm} data-testid="row-hud-end-confirm">
          <span>{endConfirm}</span>
          <button class="btn btn-activity-control btn-activity-control--danger" type="button" onclick={() => { confirmingEnd = false; onEnd(); }}>Leave the race</button>
          <button class="btn btn-activity-control" type="button" onclick={() => (confirmingEnd = false)}>Keep racing</button>
        </div>
      {:else}
        {#if !controlsLocked}
          <button
            class="btn btn-activity-control"
            onclick={paused ? onResume : onPause}
            type="button"
          >
            {paused ? '▶ Resume' : '⏸ Pause'}
          </button>
          <!-- #1608 FR2 — no Reset here: one stray tap wiped the row's clock.
               It is "Restart row" on the pause card, and asks first. -->
        {/if}
        <button
          class="btn btn-activity-control btn-activity-control--danger btn-end-workout"
          onclick={requestEnd}
          type="button"
        >
          ⏹ End Workout
        </button>
      {/if}
    </div>
  </div>
</div>
