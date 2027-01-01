<!--
  BluetoothDevice — connect/disconnect panel for a Concept2 PM5 with a small live
  readout (#542 P1, port of BluetoothDevice.tsx). Same DOM, class names, copy and
  SVG markers so the device Playwright specs keep passing; the CSS is imported
  verbatim and stays global.

  Like the pre-#542 panel it owns nothing but its own display: the workout pipeline
  subscribes to `bluetoothService` from the shell session store (see the ported
  `useRowerServiceEvents`), where the subscription survives the switch to the
  workout view, so no data/connection callbacks are reintroduced here.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BluetoothDeviceState, PM5Data } from '../types/index';
  import { bluetoothService } from '../adapters/bluetoothService';
  import DragFactorHint from './DragFactorHint.svelte';
  import { formatSplit } from '../utils/formatters';
  import './BluetoothDevice.css';

  interface Props {
    /** #1147 FR2 — picks the recommended drag factor range. */
    gender?: 'male' | 'female' | undefined;
    /** #1147 FR2 — the last saved row's drag factor, shown until the PM5 answers. */
    lastDragFactor?: number | null;
    /**
     * #1627 — the panel now mounts in the profile and the pre-row pop-up,
     * often after the PM5 connected elsewhere: start from the shared state.
     */
    initiallyConnected?: boolean;
    /** Drawn at the end of the header row: the pop-up's PM5 / FTMS toggle. */
    headerExtra?: Snippet | undefined;
  }

  let { gender, lastDragFactor = null, initiallyConnected = false, headerExtra }: Props = $props();

  // svelte-ignore state_referenced_locally
  let deviceState = $state<BluetoothDeviceState>({ isConnected: initiallyConnected });
  let isConnecting = $state(false);
  let pm5Data = $state<PM5Data | null>(null);

  // RAF-based throttle for local PM5 display — avoids renders from inside the
  // WS/CDP stack (prevents "Maximum call stack size exceeded" under Playwright).
  let latestPM5Data: PM5Data | null = null;
  let pm5RafScheduled = false;

  $effect(() => {
    const handleConnected = (data: unknown) => {
      const connectionData = data as { deviceName?: string };
      const deviceName = connectionData.deviceName || 'Concept2 PM5';
      requestAnimationFrame(() => {
        deviceState = { ...deviceState, isConnected: true, deviceName };
        isConnecting = false;
      });
    };

    const handleDisconnectedEvent = () => {
      requestAnimationFrame(() => {
        deviceState = { isConnected: false };
        pm5Data = null;
      });
    };

    const handleData = (data: unknown) => {
      latestPM5Data = data as PM5Data;
      if (!pm5RafScheduled) {
        pm5RafScheduled = true;
        requestAnimationFrame(() => {
          pm5RafScheduled = false;
          if (latestPM5Data) pm5Data = latestPM5Data;
        });
      }
    };

    const handleError = (error: unknown) => {
      const errorData = error as { message?: string };
      const errorMsg = errorData.message || 'Unknown error occurred';
      requestAnimationFrame(() => {
        deviceState = { ...deviceState, error: errorMsg };
        isConnecting = false;
      });
    };

    bluetoothService.on('connected', handleConnected);
    bluetoothService.on('disconnected', handleDisconnectedEvent);
    bluetoothService.on('data', handleData);
    bluetoothService.on('error', handleError);

    // We intentionally do NOT disconnect the device here, to keep the connection.
    return () => {
      bluetoothService.off('connected', handleConnected);
      bluetoothService.off('disconnected', handleDisconnectedEvent);
      bluetoothService.off('data', handleData);
      bluetoothService.off('error', handleError);
    };
  });

  async function handleConnect() {
    isConnecting = true;
    const success = await bluetoothService.connect();
    if (!success) isConnecting = false;
  }

  async function handleDisconnect() {
    await bluetoothService.disconnect();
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
      <h3 class="device-name">{deviceState.deviceName || 'Concept2 PM5'}</h3>
      <p class="device-status {deviceState.isConnected ? 'connected' : 'disconnected'}">
        {deviceState.isConnected ? '● Connected' : '● Disconnected'}
      </p>
    </div>
    {@render headerExtra?.()}
  </div>

  <!-- #1627 D4 — one live value, to test the machine; the row HUD has the rest. -->
  {#if pm5Data}
    <div class="metrics-grid">
      <div class="metric" data-testid="device-test-readout">
        <span class="metric-label">Pace</span>
        <span class="metric-value">{formatSplit(pm5Data.pace ?? null)}</span>
        <span class="metric-unit">/500m</span>
      </div>
    </div>
  {/if}

  {#if deviceState.isConnected}
    <DragFactorHint {gender} {lastDragFactor} />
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
        {isConnecting ? 'Connecting...' : 'Connect PM5'}
      </button>
    {:else}
      <button class="btn btn-disconnect" onclick={handleDisconnect}>Disconnect</button>
    {/if}
  </div>

  <p class="device-note">Make sure your Concept2 PM5 is powered on and nearby</p>
</div>
