<!--
  DebugPanel (ported to Svelte for #542 P1). The developer debug window App.tsx
  rendered globally behind the 🐛 toggle: Session override, Graphics tier, the
  PM5 and Heart-Rate simulators, scene Overlays, the render-stats table, the
  scene-telemetry log and the live PM5 / Route / App-state read-outs. DOM, class
  names, ids and copy are kept verbatim vs the pre-#542 block so the Playwright
  selectors keep resolving (AC2).

  The render-stats table reads the shell↔engine `renderStats` seam. The new
  WebGPU engine does not publish through it yet, so the table shows its real
  "the 3D scene has not drawn a frame" branch until the engine wires it in — the
  same seam pattern as `getFrame`. The scene Overlay toggles persist their
  preference; their effect on the scene is likewise the engine's to consume.
-->
<script lang="ts">
  import type { PM5Data, HeartRateSample } from '../types/index';
  import type { PerformanceMode } from '../scene/constants';
  import { debugPreferencesStore } from '../adapters/debugPreferencesStore';
  import {
    pm5WorkoutProgrammingEnabled,
    setPm5WorkoutProgrammingEnabled,
  } from '../adapters/pm5WorkoutProgrammingFlag';
  import { readTelemetry, telemetryAsText, clearTelemetry } from '../utils/sceneTelemetryLog';
  import { RENDER_BUDGET, overBudget } from '../renderer/renderBudget';
  import { RenderStatsReadingStore } from './renderStatsReading.svelte';
  import {
    GRAPHICS_FEATURES,
    GRAPHICS_FEATURE_IDS,
    readStoredGraphicsFeatureSpec,
    writeStoredGraphicsFeatures,
    type GraphicsFeature,
  } from '../scene/graphicsFeatures';
  import { readGraphicsFeatures } from '../adapters/graphicsFeatureSource';
  import { getServices } from './servicesContext';
  import type { GraphicsQualityStore } from './graphicsQuality.svelte';
  import GraphicsQualityPicker from './GraphicsQualityPicker.svelte';
  import PM5Simulator from './PM5Simulator.svelte';
  import HeartRateSimulator from './HeartRateSimulator.svelte';
  import FTMSSimulator from './FTMSSimulator.svelte';
  import MultiplayerSimulator from './MultiplayerSimulator.svelte';
  import type { SimulatedRaceSettings } from '../adapters/localRaceRoom';
  import './DebugPanel.css';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
    /** The graphics-quality preference store (the picker reads/writes it). */
    graphics: GraphicsQualityStore;
    /** A simulated PM5 frame is fed to the same ride intake the demo uses. */
    onPm5Data?: (data: PM5Data) => void;
    /** #1627 FR6 — the PM5 simulator started/stopped: the device chip reads "Simulated". */
    onPm5SimulatorChange?: ((running: boolean) => void) | undefined;
    /** #1414 (RR-17) — play a race on the local simulator. */
    onSimulateRace?: ((settings: SimulatedRaceSettings) => void) | undefined;
    onEndRace?: (() => void) | undefined;
    raceSimulated?: boolean;
    // Live read-outs, from the shell's stores.
    pm5Data: PM5Data | null;
    pm5Connected: boolean;
    heartRateSamples: HeartRateSample[];
    selectedRoute: { name?: string; distance?: number } | null;
    currentView: string;
    isWorkoutActive: boolean;
  }

  let {
    isOpen,
    onClose,
    graphics,
    onPm5Data,
    onPm5SimulatorChange,
    onSimulateRace,
    onEndRace,
    raceSimulated = false,
    pm5Data,
    pm5Connected,
    heartRateSamples,
    selectedRoute,
    currentView,
    isWorkoutActive,
  }: Props = $props();

  // Session-flow override (#453 FR6), persisted per browser.
  let showDemoCtaOverride = $state(debugPreferencesStore.getShowDemoCtaOverride());
  // The river guides (#268) and GLB scenery kit (#270) are scene overlays; their
  // switches live here and the engine consumes them (deferred seam).
  let showRiverGuides = $state(true);
  let sceneryEnabled = $state(
    typeof window !== 'undefined' &&
      typeof (window as { __VIRTUALROW_SCENERY_MODELS?: boolean }).__VIRTUALROW_SCENERY_MODELS ===
        'boolean'
      ? (window as { __VIRTUALROW_SCENERY_MODELS?: boolean }).__VIRTUALROW_SCENERY_MODELS!
      : true,
  );
  // Lake outlines (#493 NFR7), persisted like the demo override.
  let lakeOutlines = $state(debugPreferencesStore.getLakeOutlines());
  // #1315 FR1 — off by default until checked on a real PM5.
  let pm5ProgramWorkout = $state(pm5WorkoutProgrammingEnabled());
  // Water-detection diagnostics overlay (#493 FR22 / AC23). The engine reads
  // `__VIRTUALROW_WATER_DEBUG`; the preference mirrors it on reload.
  let waterDebug = $state(debugPreferencesStore.getWaterDebug());
  $effect(() => {
    // Mirror the restored preference onto the window flag at mount so the
    // overlay turns on without a toggle, same contract as the setter.
    if (typeof window !== 'undefined') {
      (window as unknown as { __VIRTUALROW_WATER_DEBUG?: boolean }).__VIRTUALROW_WATER_DEBUG =
        waterDebug;
    }
  });

  // Graphics-overhaul flags (docs/graphics-roadmap.md). Unpinned, they follow
  // the quality tier; a toggle pins the whole set in this browser. The engine
  // reads them when it builds a scene, so a change applies from the next row.
  const gfxHost = typeof window === 'undefined' ? undefined : window;
  const gfxResolved = () => readGraphicsFeatures(gfxHost, graphics.performanceMode).flags;
  let gfxFlags = $state(gfxResolved());
  let gfxPinned = $state(readStoredGraphicsFeatureSpec(gfxHost) !== null);
  function setGfxFeature(id: GraphicsFeature, on: boolean) {
    gfxFlags = { ...gfxFlags, [id]: on };
    writeStoredGraphicsFeatures(gfxHost, gfxFlags);
    gfxPinned = true;
  }
  function followTierGfx() {
    writeStoredGraphicsFeatures(gfxHost, null);
    gfxPinned = false;
    gfxFlags = gfxResolved();
  }

  // Only polled while the panel is open (#232).
  const renderStore = new RenderStatsReadingStore();
  const { smartRowBluetoothService } = getServices();
  const smartRowLog = $derived.by(() => {
    void renderStore.reading;
    return isOpen ? smartRowBluetoothService.diagnostics() : '';
  });
  let copyStatus = $state('');
  function copySmartRowLog() {
    const fallback = 'Select the log and copy it manually.';
    if (!navigator.clipboard) {
      copyStatus = fallback;
      return;
    }
    copyStatus = '';
    navigator.clipboard.writeText(smartRowLog).then(
      () => { copyStatus = 'Copied'; },
      () => { copyStatus = fallback; },
    );
  }

  $effect(() => {
    renderStore.setEnabled(isOpen);
    if (!isOpen) copyStatus = '';
    return () => renderStore.stop();
  });

  // The telemetry log is read the same way: only while someone is looking, on
  // the render-stats tick (a good enough clock), plus a bump after Clear.
  let telemetryTick = $state(0);
  const telemetryEvents = $derived.by<ReturnType<typeof readTelemetry>>(() => {
    void renderStore.reading;
    void telemetryTick;
    return isOpen ? readTelemetry() : [];
  });
  const telemetryCount = $derived(telemetryEvents.length);
  const recentTelemetry = $derived(
    telemetryEvents
      .slice(-12)
      .map((e) => {
        const seconds = (e.at / 1000).toFixed(1).padStart(7, ' ');
        return `${seconds}s  ${e.kind}${e.detail ? ` ${JSON.stringify(e.detail)}` : ''}`;
      })
      .join(String.fromCharCode(10)),
  );

  function copyTelemetry() {
    const text = telemetryAsText();
    navigator.clipboard?.writeText(text).catch(() => {
      // Clipboard refused. The download below still works.
    });
  }

  function downloadTelemetry() {
    const blob = new Blob([telemetryAsText()], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `virtualrow-telemetry-${new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[:T]/g, '-')}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }
</script>

{#if isOpen}
  <div class="debug-info-panel">
    <div class="debug-panel-header">
      <h4>🔧 Debug Mode</h4>
      <button class="debug-close-btn" onclick={onClose}>✕</button>
    </div>

    {#if smartRowLog}
      <div class="debug-section">
        <h5>SmartRow Bluetooth</h5>
        <pre class="debug-telemetry-log" data-testid="smartrow-diagnostics">{smartRowLog}</pre>
        <div class="debug-telemetry-actions">
          <button type="button" class="btn btn-debug-action" onclick={copySmartRowLog}>Copy SmartRow log</button>
          <p role="status">{copyStatus}</p>
        </div>
      </div>
    {/if}

    <div class="debug-section">
      <h5>Session</h5>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          checked={showDemoCtaOverride}
          onchange={(e) => {
            const next = e.currentTarget.checked;
            showDemoCtaOverride = next;
            debugPreferencesStore.setShowDemoCtaOverride(next);
          }}
        />
        <span>Show demo-row control on the main screen (signed in)</span>
      </label>
    </div>

    <div class="debug-section">
      <h5>Graphics quality</h5>
      <GraphicsQualityPicker quality={graphics.quality} onChange={graphics.setQuality} />
    </div>

    <div class="debug-section">
      <h5>View distance</h5>
      <GraphicsQualityPicker quality={graphics.distance} onChange={graphics.setDistance} />
    </div>

    <div class="debug-section" data-testid="debug-gfx-features">
      <h5>Graphics features (roadmap)</h5>
      <p class="debug-gfx-note">
        {gfxPinned ? 'Pinned in this browser.' : 'Following the quality tier.'} Applies from the next row;
        <code>?gfx=</code> overrides both.
      </p>
      {#each GRAPHICS_FEATURE_IDS as id (id)}
        <label class="debug-toggle-row" title={GRAPHICS_FEATURES[id].summary}>
          <input
            type="checkbox"
            data-testid="debug-gfx-{id}"
            checked={gfxFlags[id]}
            onchange={(e) => setGfxFeature(id, e.currentTarget.checked)}
          />
          <span>{id} <small>· P{GRAPHICS_FEATURES[id].phase} · {GRAPHICS_FEATURES[id].status}</small></span>
        </label>
      {/each}
      {#if gfxPinned}
        <button type="button" class="btn btn-debug-action" onclick={followTierGfx}>Follow the quality tier</button>
      {/if}
    </div>

    <div class="debug-section debug-simulator-section">
      <h5>PM5 Simulator</h5>
      <PM5Simulator
        onDataReceived={onPm5Data}
        onConnected={() => onPm5SimulatorChange?.(true)}
        onDisconnected={() => onPm5SimulatorChange?.(false)}
      />
    </div>

    <div class="debug-section debug-simulator-section">
      <h5>Heart Rate Simulator</h5>
      <HeartRateSimulator />
    </div>

    <div class="debug-section debug-simulator-section">
      <h5>FTMS Simulator</h5>
      <FTMSSimulator />
    </div>

    <div class="debug-section debug-simulator-section">
      <h5>Multiplayer Simulator</h5>
      <MultiplayerSimulator {onSimulateRace} {onEndRace} {raceSimulated} />
    </div>

    <div class="debug-section">
      <h5>Overlays</h5>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          checked={showRiverGuides}
          onchange={(e) => (showRiverGuides = e.currentTarget.checked)}
        />
        <span>River guides</span>
      </label>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          checked={sceneryEnabled}
          onchange={(e) => (sceneryEnabled = e.currentTarget.checked)}
        />
        <span>GLB scenery kit</span>
      </label>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          checked={lakeOutlines}
          onchange={(e) => {
            const next = e.currentTarget.checked;
            lakeOutlines = next;
            debugPreferencesStore.setLakeOutlines(next);
          }}
        />
        <span>Lake outlines</span>
      </label>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          data-testid="debug-pm5-program-workout"
          checked={pm5ProgramWorkout}
          onchange={(e) => {
            const next = e.currentTarget.checked;
            pm5ProgramWorkout = next;
            setPm5WorkoutProgrammingEnabled(next);
          }}
        />
        <span>Program the PM5 with the loaded workout (#1315)</span>
      </label>
      <label class="debug-toggle-row">
        <input
          type="checkbox"
          checked={waterDebug}
          onchange={(e) => {
            const next = e.currentTarget.checked;
            waterDebug = next;
            debugPreferencesStore.setWaterDebug(next);
          }}
        />
        <span>Water detection overlay (#493 FR22)</span>
      </label>
    </div>

    <div class="debug-section">
      <h5>Scene</h5>
      <table class="debug-table">
        <tbody>
          {#if renderStore.reading.stats}
            {@const stats = renderStore.reading.stats}
            <tr
              class={overBudget(stats.performanceMode as PerformanceMode, {
                drawCalls: stats.drawCalls,
              }).length
                ? 'debug-over-budget'
                : undefined}
            >
              <td>Draw calls:</td>
              <td
                >{stats.drawCalls} / {RENDER_BUDGET[stats.performanceMode as PerformanceMode]
                  ?.drawCalls ?? '—'}</td
              >
            </tr>
            {#if stats.shadowDrawCalls !== undefined}
              <tr
                class={overBudget(stats.performanceMode as PerformanceMode, {
                  shadowDrawCalls: stats.shadowDrawCalls,
                }).length
                  ? 'debug-over-budget'
                  : undefined}
              >
                <td>of which shadows:</td>
                <td data-testid="debug-shadow-draws"
                  >{stats.shadowDrawCalls} / {RENDER_BUDGET[stats.performanceMode as PerformanceMode]
                    ?.shadowDrawCalls ?? '—'}</td
                >
              </tr>
            {/if}
            <tr
              class={overBudget(stats.performanceMode as PerformanceMode, {
                triangles: stats.triangles,
              }).length
                ? 'debug-over-budget'
                : undefined}
            >
              <td>Triangles:</td>
              <td
                >{stats.triangles.toLocaleString()} / {RENDER_BUDGET[
                  stats.performanceMode as PerformanceMode
                ]?.triangles.toLocaleString() ?? '—'}</td
              >
            </tr>
            <tr><td>FPS:</td><td>{stats.fps?.toFixed(1) ?? 'N/A'}</td></tr>
            <tr
              class={overBudget(stats.performanceMode as PerformanceMode, { p95Ms: stats.p95Ms })
                .length
                ? 'debug-over-budget'
                : undefined}
            >
              <td>Frame p95 (ms):</td>
              <td
                >{stats.p95Ms?.toFixed(1) ?? 'N/A'} / {RENDER_BUDGET[
                  stats.performanceMode as PerformanceMode
                ]?.p95Ms ?? '—'}</td
              >
            </tr>
            <tr
              class={overBudget(stats.performanceMode as PerformanceMode, { gpuMs: stats.gpuMs })
                .length
                ? 'debug-over-budget'
                : undefined}
            >
              <td>GPU median (ms):</td>
              <td data-testid="debug-gpu-ms"
                >{stats.gpuMs?.toFixed(1) ?? 'N/A'} / {RENDER_BUDGET[
                  stats.performanceMode as PerformanceMode
                ]?.gpuMs ?? '—'}</td
              >
            </tr>
            <tr><td>Drawing with:</td><td>{stats.drawing}</td></tr>
            <tr><td>Backend detected:</td><td>{stats.backend}</td></tr>
            <tr><td>Quality:</td><td>{stats.performanceMode}</td></tr>
            <tr>
              <td>Drawing:</td>
              <td>{renderStore.reading.stalled ? '⚠️ stalled — no recent frame' : '✅ yes'}</td>
            </tr>
          {:else}
            <tr><td>Drawing:</td><td>❌ the 3D scene has not drawn a frame</td></tr>
          {/if}
          {#if renderStore.reading.surface}
            {@const surface = renderStore.reading.surface}
            <tr>
              <td>Canvas:</td>
              <td data-testid="debug-surface"
                >{surface.cssWidth}×{surface.cssHeight} CSS → {surface.width}×{surface.height} px (×{surface.scale.toFixed(2)},
                DPR {surface.devicePixelRatio})</td
              >
            </tr>
            <tr><td>Anti-aliasing:</td><td>{surface.antialias === 'none' ? 'off' : surface.antialias.toUpperCase()}</td></tr>
          {/if}
          {#if renderStore.reading.context}
            {@const context = renderStore.reading.context}
            <tr><td>GPU adapter:</td><td>{context.powerPreference}</td></tr>
            <tr><td>Antialias:</td><td>{context.antialias ? 'on' : 'off'}</td></tr>
            <tr>
              <td>Context:</td>
              <td>
                {context.lost
                  ? `⚠️ lost${context.lostReason ? ` — ${context.lostReason}` : ''}`
                  : `✅ live${context.losses > 0 ? ` (recovered ${context.losses}×)` : ''}`}
              </td>
            </tr>
            {#if context.fallbackReason}
              <tr><td>Fell back because:</td><td>{context.fallbackReason}</td></tr>
            {/if}
          {/if}
        </tbody>
      </table>
    </div>

    <div class="debug-section">
      <h5>Scene telemetry</h5>
      <p>
        {telemetryCount} event{telemetryCount === 1 ? '' : 's'} recorded this tab. Kept in session
        storage; cleared when the tab closes.
      </p>
      <div class="debug-telemetry-actions">
        <button type="button" class="btn btn-debug-action" onclick={copyTelemetry}>Copy</button>
        <button type="button" class="btn btn-debug-action" onclick={downloadTelemetry}>
          Download
        </button>
        <button
          type="button"
          class="btn btn-debug-action"
          onclick={() => {
            clearTelemetry();
            telemetryTick += 1;
          }}
        >
          Clear
        </button>
      </div>
      <pre class="debug-telemetry-log">{recentTelemetry}</pre>
    </div>

    <div class="debug-section">
      <h5>PM5 Data (Live)</h5>
      <table class="debug-table">
        <tbody>
          <tr><td>Connected:</td><td>{pm5Connected ? '✅ Yes' : '❌ No'}</td></tr>
          <tr><td>Pace (s/500m):</td><td>{pm5Data?.pace ?? 'N/A'}</td></tr>
          <tr
            ><td>Speed (m/s):</td><td>{pm5Data?.pace ? (500 / pm5Data.pace).toFixed(2) : 'N/A'}</td
            ></tr
          >
          <tr><td>Distance (m):</td><td>{pm5Data?.distance?.toFixed(1) ?? 'N/A'}</td></tr>
          <tr><td>Elapsed (s):</td><td>{pm5Data?.elapsedTime ?? 'N/A'}</td></tr>
          <tr><td>Cadence (spm):</td><td>{pm5Data?.cadence ?? 'N/A'}</td></tr>
          <tr><td>Power (W):</td><td>{pm5Data?.power ?? 'N/A'}</td></tr>
          <tr><td>Heart Rate:</td><td>{pm5Data?.heartRate ?? 'N/A'}</td></tr>
        </tbody>
      </table>
    </div>

    {#if currentView === 'workout'}
      <div class="debug-section">
        <h5>Route Visualization (3D View)</h5>
        <p>🔴 Red lines = Water edges (left/right bank)</p>
        <p>🟡 Yellow line = Route centerline</p>
      </div>
    {/if}

    <div class="debug-section">
      <h5>Route Info</h5>
      <table class="debug-table">
        <tbody>
          <tr><td>Route:</td><td>{selectedRoute?.name ?? 'None'}</td></tr>
          <tr><td>Distance (km):</td><td>{selectedRoute?.distance ?? 'N/A'}</td></tr>
          <tr
            ><td>Progress (%):</td><td
              >{pm5Data && selectedRoute?.distance
                ? ((pm5Data.distance / 1000 / selectedRoute.distance) * 100).toFixed(1)
                : '0.0'}</td
            ></tr
          >
        </tbody>
      </table>
    </div>

    <div class="debug-section">
      <h5>App State</h5>
      <table class="debug-table">
        <tbody>
          <tr><td>Current View:</td><td>{currentView}</td></tr>
          <tr><td>Workout Active:</td><td>{isWorkoutActive ? 'Yes' : 'No'}</td></tr>
          <tr><td>HR Samples:</td><td>{heartRateSamples.length}</td></tr>
        </tbody>
      </table>
    </div>
  </div>
{/if}
