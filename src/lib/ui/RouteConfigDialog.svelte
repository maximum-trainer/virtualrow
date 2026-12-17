<!--
  Route config dialog (#955). Modal overlay on `/search`: committing a route
  for the next row happens here, not on an inline pane. Holds every pre-row
  choice — length, direction, ghost rowers — then navigates to `/`.

  Supersedes #821's inline RouteDetailsPane (D1): a dedicated commit step
  rather than an ambient panel.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { WaterRoute } from '../types/index';
  import type { GhostChoice } from './ghostChoice';
  import type { RideSessionStore } from './rideSession.svelte';
  import {
    externalDistanceNote,
    formatRouteDistanceKm,
    geometryProvenanceBadge,
  } from '../utils/geometryProvenance';
  import { OUTLINE_ONLY_TAG } from '../adapters/routeService';
  import GhostPicker from './GhostPicker.svelte';
  import LoopConfigPanel from './LoopConfigPanel.svelte';
  import RouteThumbnail from './RouteThumbnail.svelte';
  import ConditionsPicker from './ConditionsPicker.svelte';
  import SeasonPicker from './SeasonPicker.svelte';
  import WaterStatePicker from './WaterStatePicker.svelte';
  import SpeedModePicker from './SpeedModePicker.svelte';
  import type { SpeedMode } from '../domain/onWaterMode';
  import type { WaterState } from './waterStateStore.svelte';
  import SoundPicker from './SoundPicker.svelte';
  import type { Season, SeasonChoice } from './seasonChoiceStore.svelte';
  import type { ConditionsChoice } from './useConditions.svelte';
  import type { Conditions } from '../scene/conditions';
  import { persistDirection, type RouteDirection } from './routeDirectionStore';
  import { clampSlotCount, persistGhostSlots, MAX_GHOST_SLOTS } from './ghostSlotsStore';
  import {
    formatRouteTimeEstimate,
    routeTimeEstimate,
  } from '../domain/routeTimeEstimate';
  import type { RouteRosterRow } from '../adapters/presenceRosterService';
  import { formatPace } from '../utils/formatters';
  import { DEFAULT_TARGET_PACE } from '../utils/paceInput';
  import { primaryActionLabel, sceneryAndSoundLine } from './routeSetupSummary';
  import './RowerAppearancePicker.css';

  interface Props {
    route: WaterRoute | null;
    ride: RideSessionStore;
    /** Slot 0 — drives the engine's ghost today. */
    ghostChoice: GhostChoice;
    onGhostChange: (choice: GhostChoice) => void;
    /** Best known row on this route (for slot 0's "Race my best"). */
    hasBest: boolean;
    bestPace: number | null;
    /** The current direction for this route, read from the per-route store. */
    direction: RouteDirection;
    onDirectionChange: (d: RouteDirection) => void;
    /** The current slot count (0..MAX_GHOST_SLOTS). */
    slotCount: number;
    onSlotCountChange: (n: number) => void;
    /** Conditions picker: the mood control the row uses (#1006 item 3). */
    conditionsChoice: ConditionsChoice;
    conditionsResolved: Conditions;
    onConditionsChange: (choice: ConditionsChoice) => void;
    /** #1185 FR5 — season picker (Auto resolves from date and route lat). */
    seasonChoice: SeasonChoice;
    seasonResolved: Season;
    onSeasonChange: (choice: SeasonChoice) => void;
    /**
     * #1146 FR5 — water state picker (Flat / Light chop / Headwind chop).
     * Optional so older callers keep compiling; omitted shows Flat.
     */
    waterStateChoice?: WaterState;
    onWaterStateChange?: (choice: WaterState) => void;
    /** #1145 FR2 — Erg / On-water boat speed. Omitted hides the picker. */
    speedMode?: SpeedMode;
    classFactor?: number;
    onSpeedModeChange?: (mode: SpeedMode) => void;
    onClassFactorChange?: (factor: number) => void;
    /** Sound picker: on/off + volume for the row (#1006 item 3). */
    soundEnabled: boolean;
    soundVolume: number;
    onSoundToggle: (enabled: boolean) => void;
    onSoundVolume: (volume: number) => void;
    /** Guest pane still pulls backdrop off for RouteThumbnail (#822 NFR3). */
    showBackdrop?: boolean;
    /**
     * #1193 FR2 — the rower's recent median 500 m pace, when known. Null =
     * fall back to the 2:00–2:30 default range on the time estimate badge.
     */
    personalPaceSPer500?: number | null;
    /**
     * #1425 (RR-27) FR1 — the rowers on this route now (signed in, setting
     * on). Empty hides the list.
     */
    liveRowers?: readonly RouteRosterRow[];
    /** #1425 FR5 — a rower chosen by a `?with=` link: "Row this route" starts alongside them. */
    alongsideWith?: string | null;
    /**
     * #1523 (UX-15) FR3 — set while "Row with others" is off: the dialog says
     * so where "Rowing here now" would be, with a way to turn it on (or sign in).
     */
    presenceOff?: { signedIn: boolean; onTurnOn: () => void; onSignIn: () => void } | null;
    /**
     * #1517 (UX-09) FR1 — a rowing machine is connected, so the primary
     * button starts the row ("▶ Start row") rather than only picking the
     * route ("Use this route").
     */
    machineConnected?: boolean;
    /** Commit all choices; `start` asks the Row screen to start the row (FR1). */
    onCommit: (route: WaterRoute, start: boolean) => void;
    /** Cancel / close without mutating the ride session. */
    onClose: () => void;
  }

  let {
    route,
    ride,
    ghostChoice,
    onGhostChange,
    hasBest,
    bestPace,
    direction,
    onDirectionChange,
    slotCount,
    onSlotCountChange,
    conditionsChoice,
    conditionsResolved,
    onConditionsChange,
    seasonChoice,
    seasonResolved,
    onSeasonChange,
    waterStateChoice = 'flat',
    onWaterStateChange = () => {},
    speedMode,
    classFactor = 0.86,
    onSpeedModeChange = () => {},
    onClassFactorChange = () => {},
    soundEnabled,
    soundVolume,
    onSoundToggle,
    onSoundVolume,
    showBackdrop = true,
    personalPaceSPer500 = null,
    liveRowers = [],
    alongsideWith = null,
    presenceOff = null,
    machineConnected = false,
    onCommit,
    onClose,
  }: Props = $props();

  const timeEstimateText = $derived(
    route
      ? formatRouteTimeEstimate(
          routeTimeEstimate(route.distance * 1000, personalPaceSPer500),
        )
      : '—',
  );

  let dialogEl = $state<HTMLDivElement | undefined>(undefined);
  let previouslyFocused: HTMLElement | null = null;

  function routeGeometrySource(r: WaterRoute): WaterRoute['geometrySource'] {
    if (r.geometrySource) return r.geometrySource;
    return r.tags?.includes(OUTLINE_ONLY_TAG) ? 'gate-chain' : undefined;
  }

  const provenance = $derived(route ? geometryProvenanceBadge(routeGeometrySource(route)) : null);
  const extNote = $derived(route ? externalDistanceNote(route) : null);

  onMount(() => {
    previouslyFocused = (typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);
    // Lock page scroll while open.
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
    void tick().then(() => {
      dialogEl?.focus();
    });
    return () => {
      if (typeof document !== 'undefined') document.body.style.overflow = '';
      previouslyFocused?.focus?.();
    };
  });

  // #1511 UX-03 FR3 — Escape closes wherever focus is, not only inside the dialog.
  function handleWindowKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !route) return;
    event.preventDefault();
    onClose();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key !== 'Tab' || !dialogEl) return;
    const focusable = dialogEl.querySelectorAll<HTMLElement>(
      'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // #970 — a master on/off toggle for ghost rowers. When off, the row
  // commits no ghost slots even if a count was picked earlier in the
  // session. Defaults to the implied state of the committed slot count
  // (off when 0, on when ≥1) so an existing picker value isn't dropped.
  // The initial-value warning here is intentional — the effect below
  // keeps the toggle in sync with later prop changes.
  // #1517 (UX-09) FR3 — "Row alone" and a ticked "Race ghost rowers" never
  // show together: a ghost that rows nothing is no ghost.
  const ghostsOn = (count: number, choice: GhostChoice): boolean => count > 0 && choice.kind !== 'none';
  // svelte-ignore state_referenced_locally
  let ghostsEnabled = $state(ghostsOn(slotCount, ghostChoice));
  $effect(() => {
    // Keep the toggle in sync with an external slotCount change (e.g. the
    // dialog re-opening on a different route). Reading `slotCount` re-runs
    // this effect; the write is gated on a real divergence so the user's
    // tick isn't flipped back the next frame.
    const on = ghostsOn(slotCount, ghostChoice);
    if (on && !ghostsEnabled) ghostsEnabled = true;
    if (!on && ghostsEnabled) ghostsEnabled = false;
  });

  function onGhostsToggle(next: boolean) {
    ghostsEnabled = next;
    if (!next) {
      onSlotCountChange(0);
      return;
    }
    // FR3 — ticking "Race ghost rowers" picks the pace boat, so the row has
    // something to race (the rower's best, when there is one, stays a pick away).
    if (ghostChoice.kind === 'none') onGhostChange({ kind: 'pace', paceSPer500: bestPace ?? DEFAULT_TARGET_PACE });
    // Restore to one ghost when the user turns the row on from off.
    if (slotCount === 0) onSlotCountChange(1);
  }

  /** FR3 — "Row alone" in the picker turns the ghosts off. */
  function onPickGhost(choice: GhostChoice) {
    if (choice.kind === 'none') {
      onGhostsToggle(false);
      return;
    }
    onGhostChange(choice);
  }

  // #1517 (UX-09) FR4 — the closed "Scenery and sound" line.
  const sceneryLine = $derived(
    sceneryAndSoundLine({
      conditions: conditionsResolved,
      season: seasonResolved,
      water: waterStateChoice,
      sound: soundEnabled,
      speedMode,
    }),
  );
  const primaryLabel = $derived(
    primaryActionLabel({ machineConnected, alongside: chosenRower && canStartAlongside ? chosenRower.name : null }),
  );

  /** #1425 FR5 — the linked rower, while they are still on the route. */
  const chosenRower = $derived(alongsideWith === null ? null : (liveRowers.find((r) => r.playerId === alongsideWith) ?? null));
  // A challenge is scored on the whole course (FR3), so no part-way start then.
  const canStartAlongside = $derived(!ride.challengeInProgress);

  const rowerPlace = (r: RouteRosterRow): string =>
    `${(r.routeM / 1000).toFixed(1)} km along${r.dir === -1 ? ', heading back' : ''}`;
  const rowerPace = (r: RouteRosterRow): string =>
    `${r.speedMps > 0.2 ? formatPace(500 / r.speedMps) : '—'}${r.strokeRate === null ? '' : ` · ${Math.round(r.strokeRate)} spm`}`;

  /** #1425 FR2 — begin the row 30 m behind `rower`, facing their way. */
  function startAlongside(rower: RouteRosterRow) {
    if (!route) return;
    commit(rower);
  }

  function commit(alongside: RouteRosterRow | null = chosenRower) {
    if (!route) return;
    persistDirection(route.id, direction);
    // Slot 0 is `ghostChoice`; we persist a flat list of the active slots.
    // When ghosts are toggled off the count is already 0, so no slots are
    // committed and the engine falls back to a single boat on the water.
    const slots: GhostChoice[] = [];
    if (ghostsEnabled) {
      for (let i = 0; i < slotCount; i += 1) {
        slots.push(i === 0 ? ghostChoice : { kind: 'best' });
      }
    }
    persistGhostSlots(slots);
    ride.setDirection(direction);
    // #1425 FR2 — after the direction, which resets the start to the course start.
    if (alongside && canStartAlongside) ride.startAlongside(alongside, route.distance * 1000);
    ride.setGhostSlots(slots);
    onCommit(route, machineConnected);
  }

  function stepCount(delta: number) {
    onSlotCountChange(clampSlotCount(slotCount + delta));
  }
</script>

<svelte:window onkeydown={handleWindowKey} />

{#if route}
  <!-- Backdrop: a click outside the dialog closes it (FR6). -->
  <div
    class="route-config-dialog-backdrop"
    data-testid="route-config-dialog-backdrop"
    role="presentation"
    onclick={onClose}
  >
    <!-- The dialog itself. Click doesn't bubble to the backdrop. -->
    <div
      bind:this={dialogEl}
      class="route-config-dialog"
      data-testid="route-config-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="route-config-dialog-title"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={handleKey}
    >
      <header class="route-config-dialog__header">
        <div>
          <h2 id="route-config-dialog-title">{route.name}</h2>
          <p class="route-config-dialog__location">📍 {route.location}</p>
        </div>
        <button
          type="button"
          class="route-config-dialog__close"
          data-testid="route-config-dialog-close"
          aria-label="Close"
          onclick={onClose}
        >
          ×
        </button>
      </header>
      <!-- #1511 UX-03 FR2 — only the body scrolls: the title row and the footer stay in view. -->
      <div class="route-config-dialog__body" data-testid="route-config-dialog-body">

      <div class="route-config-dialog__meta">
        <span class="meta-badge">📏 {formatRouteDistanceKm(route.distance)}</span>
        {#if extNote}
          <span
            class="meta-badge meta-badge--external-distance"
            title="rownative measures a course as straight lines between its gates, so it reads short on a course that bends."
          >
            {extNote}
          </span>
        {/if}
        <span class="meta-badge">⏱️ {timeEstimateText}</span>
        <span class="meta-badge badge-{route.difficulty}">{route.difficulty}</span>
        {#if provenance}
          <span class="meta-badge meta-badge--{provenance.modifier}" title={provenance.title}>
            {provenance.label}
          </span>
        {/if}
      </div>

      {#if route.coordinates.length >= 2}
        <RouteThumbnail
          coordinates={route.coordinates}
          width={600}
          height={160}
          class="route-config-dialog__outline"
          {showBackdrop}
        />
      {/if}

      <section class="route-config-dialog__section">
        <LoopConfigPanel {ride} />
      </section>



      <section class="route-config-dialog__section" data-testid="route-config-direction">
        <fieldset class="route-config-dialog__fieldset">
          <legend>Direction</legend>
          <label>
            <input
              type="radio"
              name="direction"
              value="forward"
              checked={direction === 'forward'}
              onchange={() => onDirectionChange('forward')}
              data-testid="route-config-direction-forward"
            />
            Forward
          </label>
          <label>
            <input
              type="radio"
              name="direction"
              value="reverse"
              checked={direction === 'reverse'}
              onchange={() => onDirectionChange('reverse')}
              data-testid="route-config-direction-reverse"
            />
            Reverse
          </label>
        </fieldset>
      </section>

      <section class="route-config-dialog__section" data-testid="route-config-ghosts">
        <fieldset class="route-config-dialog__fieldset">
          <legend>Ghost rowers</legend>
          <label class="route-config-dialog__toggle">
            <input
              type="checkbox"
              checked={ghostsEnabled}
              data-testid="route-config-ghosts-toggle"
              onchange={(e) => onGhostsToggle((e.currentTarget as HTMLInputElement).checked)}
            />
            Race ghost rowers
          </label>
          {#if ghostsEnabled}
            <div class="route-config-dialog__counter">
              <button
                type="button"
                aria-label="Decrease ghost rowers"
                data-testid="route-config-ghosts-decrement"
                onclick={() => stepCount(-1)}
                disabled={slotCount <= 1}
              >
                −
              </button>
              <span data-testid="route-config-ghosts-count" aria-live="polite">{slotCount}</span>
              <button
                type="button"
                aria-label="Increase ghost rowers"
                data-testid="route-config-ghosts-increment"
                onclick={() => stepCount(1)}
                disabled={slotCount >= MAX_GHOST_SLOTS}
              >
                +
              </button>
            </div>
            <GhostPicker
              value={ghostChoice}
              onChange={onPickGhost}
              {hasBest}
              {bestPace}
            />
            {#if slotCount > 1}
              <p class="route-config-dialog__note" data-testid="route-config-ghosts-note">
                Each additional ghost rows your best on this route.
              </p>
            {/if}
            {#if slotCount >= MAX_GHOST_SLOTS}
              <p
                class="route-config-dialog__note route-config-dialog__note--cap"
                data-testid="route-config-ghosts-cap-hint"
              >
                Up to {MAX_GHOST_SLOTS} ghost rowers per row.
              </p>
            {/if}
          {:else}
            <p class="route-config-dialog__note">Row alone — no ghost rowers.</p>
          {/if}
        </fieldset>
      </section>

      {#if presenceOff && canStartAlongside}
        <!-- #1523 (UX-15) FR3 — the setting is off: say so, and offer it here. -->
        <section class="route-config-dialog__section" data-testid="route-config-presence-off">
          <p class="route-config-dialog__note">
            Row with others is off. Turn it on to see and be seen by rowers on this route.
          </p>
          <button
            type="button"
            class="btn btn-secondary"
            data-testid="route-config-presence-turn-on"
            onclick={presenceOff.signedIn ? presenceOff.onTurnOn : presenceOff.onSignIn}
          >
            {presenceOff.signedIn ? 'Turn on' : 'Sign in to row with others'}
          </button>
        </section>
      {/if}

      {#if liveRowers.length > 0 && canStartAlongside}
        <!-- #1425 (RR-27) FR1 / FR2 — who is rowing here now, and joining them. -->
        <section class="route-config-dialog__section" data-testid="route-config-live-rowers">
          <h3 class="route-config-dialog__subhead">Rowing here now</h3>
          <ul class="route-config-dialog__live">
            {#each liveRowers as rower (rower.playerId)}
              <li
                class="route-config-dialog__live-row"
                data-testid="route-config-live-rower"
                data-chosen={chosenRower?.playerId === rower.playerId ? 'true' : null}
              >
                <span class="route-config-dialog__live-name">{rower.name}</span>
                <span class="route-config-dialog__note">{rowerPlace(rower)} · {rowerPace(rower)}</span>
                <button
                  type="button"
                  class="btn btn-secondary"
                  data-testid="route-config-start-alongside"
                  onclick={() => startAlongside(rower)}
                >
                  Start alongside
                </button>
              </li>
            {/each}
          </ul>
          <p class="route-config-dialog__note">
            You start 30 m behind them, facing their way. A row begun part-way is saved and uploaded as usual,
            but does not count for route records, ghosts, challenges or rankings.
          </p>
        </section>
      {/if}

      <!-- #1517 (UX-09) FR4 — the look and sound of the row, folded away with what is chosen showing. -->
      <details class="rower-appearance route-config-dialog__more" data-testid="route-config-scenery">
        <summary class="rower-appearance-summary">
          Scenery and sound
          <span class="route-config-dialog__note" data-testid="route-config-scenery-line">{sceneryLine}</span>
        </summary>
        <div class="rower-appearance-rows">
        <section class="route-config-dialog__section">
          <ConditionsPicker
            choice={conditionsChoice}
            resolved={conditionsResolved}
            onChange={onConditionsChange}
          />
        </section>

        <section class="route-config-dialog__section">
          <SeasonPicker
            choice={seasonChoice}
            resolved={seasonResolved}
            onChange={onSeasonChange}
          />
        </section>

        <section class="route-config-dialog__section">
          <WaterStatePicker choice={waterStateChoice} onChange={onWaterStateChange} />
        </section>

        {#if speedMode}
          <section class="route-config-dialog__section">
            <SpeedModePicker mode={speedMode} {classFactor} onModeChange={onSpeedModeChange} onFactorChange={onClassFactorChange} />
          </section>
        {/if}

        <section class="route-config-dialog__section">
          <SoundPicker
            enabled={soundEnabled}
            volume={soundVolume}
            onToggle={onSoundToggle}
            onVolume={onSoundVolume}
          />
        </section>
        </div>
      </details>


      </div>

      <footer class="route-config-dialog__footer">
        <button
          type="button"
          class="btn btn-secondary"
          data-testid="route-config-dialog-cancel"
          onclick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn btn-start-workout"
          data-testid="route-config-dialog-start"
          onclick={() => commit()}
        >
          {primaryLabel}
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .route-config-dialog-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: var(--layer-modal);
    padding: 1rem;
  }

  .route-config-dialog {
    position: relative;
    background: var(--color-bg-card, #1a1d21);
    color: var(--text-primary, #fff);
    border-radius: var(--radius-control, 8px);
    max-width: 640px;
    width: 100%;
    max-height: calc(100dvh - 32px);
    overflow: hidden;
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .route-config-dialog__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .route-config-dialog__header {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 0.5rem;
  }

  .route-config-dialog__header h2 {
    margin: 0;
    font-size: 1.25rem;
  }

  .route-config-dialog__location {
    margin: 0.1rem 0 0;
    color: var(--color-text-secondary, #a7adb3);
    font-size: 0.9rem;
  }

  .route-config-dialog__close {
    background: transparent;
    border: none;
    color: inherit;
    font-size: 1.5rem;
    line-height: 1;
    padding: 0.25rem 0.5rem;
    cursor: pointer;
  }

  .route-config-dialog__meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  :global(.route-config-dialog__outline) {
    display: block;
    width: 100%;
    height: 160px;
    background: var(--surface-2, var(--color-bg-card, #0f1114));
    border-radius: var(--radius-control, 6px);
  }

  .route-config-dialog__section {
    margin: 0;
  }

  .route-config-dialog__fieldset {
    border: 1px solid var(--border-color, #2a2f36);
    border-radius: var(--radius-control, 6px);
    padding: 0.75rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .route-config-dialog__fieldset legend {
    padding: 0 0.4rem;
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-secondary, #a7adb3);
  }

  .route-config-dialog__fieldset label {
    display: inline-flex;
    gap: 0.4rem;
    align-items: center;
    margin-right: 1rem;
  }

  .route-config-dialog__toggle {
    display: inline-flex;
    gap: 0.5rem;
    align-items: center;
    cursor: pointer;
  }

  .route-config-dialog__counter {
    display: inline-flex;
    gap: 0.5rem;
    align-items: center;
    font-variant-numeric: tabular-nums;
  }

  .route-config-dialog__counter button {
    min-width: 2.5rem;
    min-height: 2.25rem;
    border-radius: var(--radius-control, 6px);
    border: 1px solid var(--border-color, #2a2f36);
    background: var(--color-bg-card, #0f1114);
    color: inherit;
    cursor: pointer;
    font-size: 1rem;
  }

  .route-config-dialog__counter button[disabled] {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .route-config-dialog__counter span {
    min-width: 1.5rem;
    text-align: center;
    font-weight: 600;
  }

  .route-config-dialog__subhead {
    margin: 0 0 0.4rem;
    font-size: 0.95rem;
  }

  .route-config-dialog__live {
    list-style: none;
    margin: 0 0 0.4rem;
    padding: 0;
    display: grid;
    gap: 0.35rem;
  }

  .route-config-dialog__live-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.1rem 0.6rem;
    align-items: center;
  }

  .route-config-dialog__live-row[data-chosen='true'] {
    outline: 2px solid var(--color-accent, #38bdf8);
    border-radius: 0.4rem;
    padding: 0.2rem;
  }

  .route-config-dialog__live-row .btn {
    grid-row: 1 / 3;
    grid-column: 2;
  }

  .route-config-dialog__live-name {
    font-weight: 600;
  }

  .route-config-dialog__note {
    margin: 0;
    font-size: 0.85rem;
    color: var(--color-text-secondary, #a7adb3);
  }

  /* #1517 (UX-09) FR4 — the closed group's line of current choices, under its title. */
  .route-config-dialog__more .route-config-dialog__note {
    display: block;
    margin: 0.15rem 0 0 1.2rem;
    font-weight: 400;
  }

  .route-config-dialog__header,
  .route-config-dialog__footer {
    flex-shrink: 0;
  }

  .route-config-dialog__footer {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
    margin-top: 0.5rem;
  }

  @media (max-width: 540px) {
    .route-config-dialog {
      padding: 1rem;
    }

    .route-config-dialog__footer {
      flex-direction: column-reverse;
    }

    .route-config-dialog__footer .btn {
      width: 100%;
    }
  }
</style>
