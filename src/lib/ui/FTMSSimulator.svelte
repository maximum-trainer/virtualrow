<!--
  FTMSSimulator — Debug-panel counterpart to PM5Simulator for FTMS rowers.
  Drives the shared `ftmsSimulator` service, which emits through the same
  `connected` / `data` / `disconnected` events the real `ftmsBluetoothService`
  uses so the rest of the app (session store, FTMSDevice, workout pipeline)
  sees the simulator as a real FTMS rowing machine. DOM, class names and copy
  follow PM5Simulator so the shared `PM5Simulator.css` keeps styling it.
-->
<script lang="ts">
  import { ftmsSimulator } from '../adapters/ftmsSimulatorService';
  import type { FTMSSimulatorSettings } from '../adapters/ftmsSimulatorService';
  import './PM5Simulator.css';

  interface Props {
    onConnected?: (deviceName: string) => void;
    onDisconnected?: () => void;
  }

  let { onConnected, onDisconnected }: Props = $props();

  let isActive = $state(false);
  let isExpanded = $state(false);
  let settings = $state<FTMSSimulatorSettings>({
    pace: 120,
    cadence: 24,
    heartRate: 130,
    power: 150,
    isRowing: false,
  });

  // Do NOT stop the simulator on unmount: the debug panel mounts this
  // component inside `{#if isOpen}`, so closing the panel mid-row would
  // tear the simulator down and freeze HUD distance (the HUD keeps ticking
  // pace/cadence/power from the last payload while `pm5Data.distance`
  // stops growing). The simulator stops only on an explicit Stop click.
  // (PM5Simulator.svelte already behaves this way.)

  function handleStart() {
    const next = { ...settings, isRowing: true };
    ftmsSimulator.updateSettings(next);
    ftmsSimulator.start();
    settings = next;
    isActive = true;
    onConnected?.('FTMS Simulator');
  }

  function handleStop() {
    ftmsSimulator.stop();
    isActive = false;
    onDisconnected?.();
  }

  function handleToggleRowing() {
    const next = !settings.isRowing;
    settings = { ...settings, isRowing: next };
    ftmsSimulator.updateSettings({ isRowing: next });
  }

  function handleSettingChange(key: keyof FTMSSimulatorSettings, value: number) {
    settings = { ...settings, [key]: value };
    if (isActive) {
      ftmsSimulator.updateSettings({ [key]: value });
    }
  }

  function handleReset() {
    ftmsSimulator.reset();
  }

  const formatPace = (paceSeconds: number): string => {
    const mins = Math.floor(paceSeconds / 60);
    const secs = paceSeconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };
</script>

<div class="pm5-simulator-container ftms-simulator-container">
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="simulator-header" onclick={() => (isExpanded = !isExpanded)}>
    <div class="simulator-title">
      <span class="simulator-icon">🚣</span>
      <span>FTMS Simulator</span>
      {#if isActive}<span class="status-badge active">ACTIVE</span>{/if}
    </div>
    <button class="expand-btn">
      {isExpanded ? '▼' : '▶'}
    </button>
  </div>

  {#if isExpanded}
    <div class="simulator-content">
      {#if !isActive}
        <button class="btn btn-start" onclick={handleStart}>
          ▶ Start Simulator
        </button>
      {:else}
        <div class="rowing-toggle">
          <button
            class="btn btn-rowing {settings.isRowing ? 'rowing' : 'stopped'}"
            onclick={handleToggleRowing}
          >
            {settings.isRowing ? '🚣 Rowing...' : '⏸ Start Rowing'}
          </button>
        </div>

        <div class="settings-grid">
          <div class="setting-item">
            <!-- svelte-ignore a11y_label_has_associated_control -->
            <label>Pace</label>
            <div class="setting-control">
              <input
                type="range"
                min="80"
                max="180"
                value={settings.pace}
                oninput={(e) => handleSettingChange('pace', Number(e.currentTarget.value))}
              />
              <span class="setting-value">{formatPace(settings.pace)}/500m</span>
            </div>
          </div>

          <div class="setting-item">
            <!-- svelte-ignore a11y_label_has_associated_control -->
            <label>Stroke Rate</label>
            <div class="setting-control">
              <input
                type="range"
                min="16"
                max="40"
                value={settings.cadence}
                oninput={(e) => handleSettingChange('cadence', Number(e.currentTarget.value))}
              />
              <span class="setting-value">{settings.cadence} spm</span>
            </div>
          </div>

          <div class="setting-item">
            <!-- svelte-ignore a11y_label_has_associated_control -->
            <label>Heart Rate</label>
            <div class="setting-control">
              <input
                type="range"
                min="60"
                max="200"
                value={settings.heartRate}
                oninput={(e) => handleSettingChange('heartRate', Number(e.currentTarget.value))}
              />
              <span class="setting-value">{settings.heartRate} bpm</span>
            </div>
          </div>

          <div class="setting-item">
            <!-- svelte-ignore a11y_label_has_associated_control -->
            <label>Power</label>
            <div class="setting-control">
              <input
                type="range"
                min="50"
                max="400"
                value={settings.power}
                oninput={(e) => handleSettingChange('power', Number(e.currentTarget.value))}
              />
              <span class="setting-value">{settings.power} W</span>
            </div>
          </div>
        </div>

        <div class="simulator-actions">
          <button class="btn btn-reset" onclick={handleReset}>
            ↺ Reset
          </button>
          <button class="btn btn-stop" onclick={handleStop}>
            ⏹ Stop
          </button>
        </div>
      {/if}

      <p class="simulator-hint">
        💡 Pretends to be an FTMS rower (WaterRower, RowErg, Sunny, NordicTrack) so
        you can debug the FTMS pipeline without a real machine
      </p>
    </div>
  {/if}
</div>
