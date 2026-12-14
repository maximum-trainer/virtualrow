<!--
  MultiplayerSimulator — Debug-panel control for injecting fake live rowers
  into the scene without the WS + auth stack. Reuses the same
  `window.__TEST_REMOTE_ROWERS` seam `rideScene` already reads for marketing
  shots; the Debug version flips `__DEBUG_REMOTE_ROWERS_ENABLED` so the seam
  admits the roster at runtime too, not just under Playwright. DOM, class
  names and copy follow PM5Simulator so `PM5Simulator.css` keeps styling it.
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import './PM5Simulator.css';
  import type { SimulatedRaceSettings } from '../adapters/localRaceRoom';

  interface RowerSeed {
    readonly playerId: string;
    readonly displayName: string;
    readonly routeId: string;
    readonly distanceOffsetM: number;
    readonly speedMps: number;
    readonly strokeRate?: number;
  }

  interface Props {
    /** Overridable for tests. */
    getWindow?: () => (Window & typeof globalThis) | undefined;
    /** #1414 (RR-17) — play a race on the local simulator (no server or sign-in). */
    onSimulateRace?: ((settings: SimulatedRaceSettings) => void) | undefined;
    onEndRace?: (() => void) | undefined;
    /** A simulated race is in hand. */
    raceSimulated?: boolean;
  }

  let {
    getWindow = () => (typeof window !== 'undefined' ? window : undefined),
    onSimulateRace,
    onEndRace,
    raceSimulated = false,
  }: Props = $props();

  // #1414 FR2 — "Simulate a race".
  let raceKind = $state<'regatta' | 'head'>('regatta');
  let raceDistanceM = $state(500);
  let raceCrews = $state(6);
  let racePaceMps = $state(4.5);
  let raceSpm = $state(30);
  let raceVariability = $state(5);
  let raceFalseStart = $state(false);
  let raceStop = $state(false);
  let raceStopAtM = $state(250);
  let raceDisconnect = $state(false);
  let raceDisconnectForS = $state(10);
  let raceSprint = $state(true);

  function simulateRace() {
    onSimulateRace?.({
      kind: raceKind,
      distanceM: raceDistanceM,
      crews: raceCrews,
      paceMps: racePaceMps,
      spm: raceSpm,
      variability: raceVariability / 100,
      falseStart: raceFalseStart,
      stopAtM: raceStop ? raceStopAtM : null,
      disconnectForS: raceDisconnect ? raceDisconnectForS : null,
      sprintFinish: raceSprint,
    });
  }

  let isActive = $state(false);
  let isExpanded = $state(false);
  let count = $state(3);
  let distanceSpreadM = $state(20);
  let speedMps = $state(4.2);
  let strokeRate = $state(30);
  let rowers = $state<readonly RowerSeed[]>([]);

  function writeRoster(next: readonly RowerSeed[]) {
    const w = getWindow();
    if (!w) return;
    const wa = w as unknown as {
      __TEST_REMOTE_ROWERS?: readonly RowerSeed[];
      __DEBUG_REMOTE_ROWERS_ENABLED?: boolean;
    };
    wa.__TEST_REMOTE_ROWERS = next;
    wa.__DEBUG_REMOTE_ROWERS_ENABLED = next.length > 0;
    rowers = next;
  }

  function buildSeeds(n: number): RowerSeed[] {
    const seeds: RowerSeed[] = [];
    for (let i = 0; i < n; i += 1) {
      // Half of the spread ahead of the local boat, half behind, so the rower
      // sees the fleet on both sides of them as the row progresses.
      const offset = distanceSpreadM * (i / Math.max(1, n - 1) - 0.5) * 2;
      seeds.push({
        playerId: `debug:${i + 1}`,
        displayName: `Debug Rower ${i + 1}`,
        routeId: '',
        distanceOffsetM: Number.isFinite(offset) ? offset : 0,
        speedMps,
        strokeRate,
      });
    }
    return seeds;
  }

  function handleStart() {
    writeRoster(buildSeeds(count));
    isActive = true;
  }

  function handleStop() {
    writeRoster([]);
    isActive = false;
  }

  function handleAddOne() {
    const next = [...rowers, ...buildSeeds(1).map((s, i) => ({ ...s, playerId: `debug:${rowers.length + i + 1}`, displayName: `Debug Rower ${rowers.length + i + 1}` }))];
    writeRoster(next);
    isActive = next.length > 0;
  }

  function handleCount(next: number) {
    count = next;
    if (isActive) writeRoster(buildSeeds(next));
  }

  function handleSpeed(next: number) {
    speedMps = next;
    if (isActive) writeRoster(buildSeeds(count));
  }

  function handleStrokeRate(next: number) {
    strokeRate = next;
    if (isActive) writeRoster(buildSeeds(count));
  }

  function handleSpread(next: number) {
    distanceSpreadM = next;
    if (isActive) writeRoster(buildSeeds(count));
  }

  onDestroy(() => {
    if (isActive) writeRoster([]);
  });
</script>

<div class="pm5-simulator-container multiplayer-simulator-container">
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="simulator-header" onclick={() => (isExpanded = !isExpanded)}>
    <div class="simulator-title">
      <span class="simulator-icon">👥</span>
      <span>Multiplayer Simulator</span>
      {#if isActive}<span class="status-badge active">{rowers.length} LIVE</span>{/if}
    </div>
    <button class="expand-btn">
      {isExpanded ? '▼' : '▶'}
    </button>
  </div>

  {#if isExpanded}
    <div class="simulator-content">
      <div class="settings-grid">
        <div class="setting-item">
          <!-- svelte-ignore a11y_label_has_associated_control -->
          <label>Fake rowers</label>
          <div class="setting-control">
            <input
              type="range"
              min="1"
              max="19"
              value={count}
              oninput={(e) => handleCount(Number(e.currentTarget.value))}
            />
            <span class="setting-value">{count}</span>
          </div>
        </div>

        <div class="setting-item">
          <!-- svelte-ignore a11y_label_has_associated_control -->
          <label>Distance spread</label>
          <div class="setting-control">
            <input
              type="range"
              min="0"
              max="200"
              value={distanceSpreadM}
              oninput={(e) => handleSpread(Number(e.currentTarget.value))}
            />
            <span class="setting-value">±{distanceSpreadM} m</span>
          </div>
        </div>

        <div class="setting-item">
          <!-- svelte-ignore a11y_label_has_associated_control -->
          <label>Speed</label>
          <div class="setting-control">
            <input
              type="range"
              min="1"
              max="8"
              step="0.1"
              value={speedMps}
              oninput={(e) => handleSpeed(Number(e.currentTarget.value))}
            />
            <span class="setting-value">{speedMps.toFixed(1)} m/s</span>
          </div>
        </div>

        <div class="setting-item">
          <!-- svelte-ignore a11y_label_has_associated_control -->
          <label>Stroke rate</label>
          <div class="setting-control">
            <input
              type="range"
              min="16"
              max="40"
              value={strokeRate}
              oninput={(e) => handleStrokeRate(Number(e.currentTarget.value))}
            />
            <span class="setting-value">{strokeRate} spm</span>
          </div>
        </div>
      </div>

      <div class="simulator-actions">
        {#if !isActive}
          <button class="btn btn-start" onclick={handleStart}>▶ Seed {count} rowers</button>
        {:else}
          <button class="btn btn-reset" onclick={handleAddOne}>+ Add one</button>
          <button class="btn btn-stop" onclick={handleStop}>⏹ Clear</button>
        {/if}
      </div>

      <p class="simulator-hint">
        💡 Seeds live rowers around the local boat so you can debug the fleet
        pipeline without the WebSocket presence stack
      </p>

      {#if onSimulateRace}
        <form class="race-simulator" data-testid="race-simulator" onsubmit={(e) => (e.preventDefault(), simulateRace())}>
          <h4>Simulate a race</h4>
          <div class="settings-grid">
            <label class="setting-item">Format
              <select bind:value={raceKind} data-testid="race-sim-kind">
                <option value="regatta">Regatta (up to 6 lanes)</option>
                <option value="head">Head race (10 s apart)</option>
              </select>
            </label>
            <label class="setting-item">Distance (m)
              <input type="number" min="100" max="42195" step="100" bind:value={raceDistanceM} data-testid="race-sim-distance" />
            </label>
            <label class="setting-item">Crews, you included
              <input type="number" min="1" max="20" bind:value={raceCrews} data-testid="race-sim-crews" />
            </label>
            <label class="setting-item">Bot pace (m/s)
              <input type="number" min="1" max="7" step="0.1" bind:value={racePaceMps} data-testid="race-sim-pace" />
            </label>
            <label class="setting-item">Bot rate (spm)
              <input type="number" min="16" max="44" bind:value={raceSpm} data-testid="race-sim-rate" />
            </label>
            <label class="setting-item">Variability (%)
              <input type="number" min="0" max="50" bind:value={raceVariability} data-testid="race-sim-variability" />
            </label>
          </div>
          <fieldset class="race-simulator-events">
            <legend>Scripted events</legend>
            <label><input type="checkbox" bind:checked={raceFalseStart} data-testid="race-sim-false-start" /> Bot 1 false-starts</label>
            <label><input type="checkbox" bind:checked={raceStop} data-testid="race-sim-stop" /> Bot 2 stops at
              <input type="number" min="0" step="50" bind:value={raceStopAtM} /> m</label>
            <label><input type="checkbox" bind:checked={raceDisconnect} data-testid="race-sim-disconnect" /> Bot 3 disconnects for
              <input type="number" min="1" max="120" bind:value={raceDisconnectForS} /> s</label>
            <label><input type="checkbox" bind:checked={raceSprint} data-testid="race-sim-sprint" /> Sprint finish</label>
          </fieldset>
          <div class="simulator-actions">
            <button type="submit" class="btn btn-start" data-testid="race-sim-start">🏁 Simulate a race</button>
            {#if raceSimulated}
              <button type="button" class="btn btn-stop" onclick={() => onEndRace?.()} data-testid="race-sim-end">End simulated race</button>
            {/if}
          </div>
          <p class="simulator-hint">Runs the server's race rules in this tab with bot crews: no server or sign-in.</p>
        </form>
      {/if}
    </div>
  {/if}
</div>

<style>
  .race-simulator { margin-top: 0.75rem; border-top: 1px solid rgba(255, 255, 255, 0.15); padding-top: 0.5rem; }
  .race-simulator h4 { margin: 0 0 0.4rem; font-size: 0.85rem; }
  .race-simulator label { display: flex; gap: 0.3rem; align-items: center; font-size: 0.8rem; }
  .race-simulator input[type='number'] { width: 4.5rem; }
  .race-simulator-events { display: flex; flex-direction: column; gap: 0.2rem; border: none; padding: 0.3rem 0; margin: 0; }
</style>
