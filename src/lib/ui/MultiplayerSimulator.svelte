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
  }

  let { getWindow = () => (typeof window !== 'undefined' ? window : undefined) }: Props = $props();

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
    </div>
  {/if}
</div>
