<!--
  FTMSDevice — BLE connection panel for FTMS-compatible rowing machines
  (WaterRower, Concept2 RowErg, Sunny, NordicTrack RW900, etc.) (#542 P1, port
  of FTMSDevice.tsx). Mirrors BluetoothDevice but uses `ftmsBluetoothService`.
  Same DOM, class names and copy so the device specs keep passing; CSS stays
  global. Like the PM5 panel it owns only its own display — the shell session
  store subscribes to `ftmsBluetoothService` for the workout pipeline.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BluetoothDeviceState, PM5Data } from '../types/index';
  import { ftmsBluetoothService } from '../adapters/ftmsBluetoothService';
  import { formatSplit } from '../utils/formatters';
  import './BluetoothDevice.css';

  interface Props {
    /** #1627 — mounted in the profile and the pop-up, often after connecting elsewhere. */
    initiallyConnected?: boolean;
    /** Drawn at the end of the header row: the pop-up's PM5 / FTMS toggle. */
    headerExtra?: Snippet | undefined;
  }

  let { initiallyConnected = false, headerExtra }: Props = $props();

  // svelte-ignore state_referenced_locally
  let deviceState = $state<BluetoothDeviceState>(
    // #1738 — the one rower button connects before this panel mounts: take the name from the adapter.
    initiallyConnected ? withName(ftmsBluetoothService.getDeviceName()) : { isConnected: false },
  );

  function withName(name: string | null): BluetoothDeviceState {
    return name === null ? { isConnected: true } : { isConnected: true, deviceName: name };
  }
  let isConnecting = $state(false);
  let rowerData = $state<PM5Data | null>(null);

  // RAF-based throttle for local FTMS display — avoids renders from inside the WS/CDP stack.
  let latestRowerData: PM5Data | null = null;
  let ftmsRafScheduled = false;

  $effect(() => {
    const handleConnected = (data: unknown) => {
      const d = data as { deviceName?: string };
      const deviceName = d.deviceName ?? 'Rowing machine (FTMS)';
      requestAnimationFrame(() => {
        deviceState = { ...deviceState, isConnected: true, deviceName };
        isConnecting = false;
      });
    };

    const handleDisconnectedEvent = () => {
      requestAnimationFrame(() => {
        deviceState = { isConnected: false };
        rowerData = null;
      });
    };

    const handleData = (data: unknown) => {
      latestRowerData = data as PM5Data;
      if (!ftmsRafScheduled) {
        ftmsRafScheduled = true;
        requestAnimationFrame(() => {
          ftmsRafScheduled = false;
          if (latestRowerData) rowerData = latestRowerData;
        });
      }
    };

    const handleError = (error: unknown) => {
      const e = error as { message?: string };
      const msg = e.message ?? 'Unknown error';
      requestAnimationFrame(() => {
        deviceState = { ...deviceState, error: msg };
        isConnecting = false;
      });
    };

    ftmsBluetoothService.on('connected', handleConnected);
    ftmsBluetoothService.on('disconnected', handleDisconnectedEvent);
    ftmsBluetoothService.on('data', handleData);
    ftmsBluetoothService.on('error', handleError);

    return () => {
      ftmsBluetoothService.off('connected', handleConnected);
      ftmsBluetoothService.off('disconnected', handleDisconnectedEvent);
      ftmsBluetoothService.off('data', handleData);
      ftmsBluetoothService.off('error', handleError);
    };
  });

  async function handleConnect() {
    isConnecting = true;
    const success = await ftmsBluetoothService.connect();
    if (!success) isConnecting = false;
  }

  async function handleDisconnect() {
    await ftmsBluetoothService.disconnect();
  }
</script>

<div class="bluetooth-device-container">
  <div class="device-header">
    <div class="device-icon-container">
      <svg
        class="device-icon {deviceState.isConnected ? 'connected' : 'disconnected'}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
      >
        <path d="M6 9l6 6 6-6" />
        <path d="M9 6l3 3 3-3" />
      </svg>
    </div>
    <div class="device-info">
      <h3 class="device-name">{deviceState.deviceName ?? 'Rowing machine (FTMS)'}</h3>
      <p class="device-status {deviceState.isConnected ? 'connected' : 'disconnected'}">
        {deviceState.isConnected ? '● Connected' : '● Disconnected'}
      </p>
    </div>
    {@render headerExtra?.()}
  </div>

  <!-- #1627 D4 — one live value, to test the machine; the row HUD has the rest. -->
  {#if rowerData}
    <div class="metrics-grid">
      <div class="metric" data-testid="device-test-readout">
        <span class="metric-label">Pace</span>
        <span class="metric-value">{formatSplit(rowerData.pace ?? null)}</span>
        <span class="metric-unit">/500m</span>
      </div>
    </div>
  {/if}

  {#if deviceState.error}
    <div class="error-message">
      <span class="error-icon">⚠</span>
      <span>{deviceState.error}</span>
    </div>
  {/if}

  <div class="device-actions">
    {#if !deviceState.isConnected}
      <button class="btn btn-connect" onclick={handleConnect} disabled={isConnecting}>
        {isConnecting ? 'Connecting...' : 'Connect FTMS Rower'}
      </button>
    {:else}
      <button class="btn btn-disconnect" onclick={handleDisconnect}>Disconnect</button>
    {/if}
  </div>

  <p class="device-note">
    Connect any FTMS-compatible rowing machine (WaterRower, Concept2 RowErg, etc.)
  </p>
</div>
