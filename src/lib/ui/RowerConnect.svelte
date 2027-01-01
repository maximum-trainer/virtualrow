<!--
  RowerConnect — #1738. The rowing machine card before a machine is connected:
  one "Connect rowing machine" button that opens a single Bluetooth chooser for
  every supported rower and works out the protocol behind the scenes
  (`rowerConnector`). Once connected, DeviceSetup swaps this card for the
  detected machine's own panel (live value, drag factor, Disconnect).

  Same `.bluetooth-device-container` markup as the machine panels, so the
  pop-up keeps its look and height.
-->
<script lang="ts">
  import type { Effect } from 'effect';
  import type { RowerType } from '../types/index';
  import { runEither } from '../entry/runEffect';
  import { appRowerConnector, type RowerConnectError } from '../adapters/rowerConnector';
  import { SUPPORTED_ROWERS_HINT, type RowerConnectionPreference } from '../domain/rowerDetection';
  import './BluetoothDevice.css';

  interface Props {
    /** Follows the detected kind: saves it (FR6/FR8) and points the session at it. */
    onDetected: (kind: RowerType) => void;
    /** Locked while a row is under way. */
    disabled?: boolean;
    /** D2 — the profile's "Connect as". */
    preference?: RowerConnectionPreference;
    /** Test seam; defaults to the real adapters. */
    connect?: (
      onDetected: (kind: RowerType) => void,
      preference: RowerConnectionPreference,
    ) => Effect.Effect<RowerType, RowerConnectError>;
  }

  let { onDetected, disabled = false, preference = 'auto', connect = appRowerConnector }: Props = $props();

  let connecting = $state(false);
  let error = $state('');

  function handleConnect(): void {
    connecting = true;
    error = '';
    void runEither(connect(onDetected, preference)).then(
      (result) => {
        connecting = false;
        if (result._tag === 'Left' && result.left.reason !== 'cancelled') error = result.left.message;
      },
      (defect: unknown) => {
        connecting = false;
        error = defect instanceof Error ? defect.message : 'Connection failed. Please try again.';
      },
    );
  }
</script>

<div class="bluetooth-device-container" data-testid="rower-connect">
  <div class="device-header">
    <div class="device-icon-container">
      <svg class="device-icon disconnected" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path d="M6 9l6 6 6-6" />
        <path d="M9 6l3 3 3-3" />
      </svg>
    </div>
    <div class="device-info">
      <h3 class="device-name">Rowing machine</h3>
      <p class="device-status disconnected">● Disconnected</p>
    </div>
  </div>

  {#if error}
    <div class="error-message" role="alert" data-testid="rower-connect-error">
      <span class="error-icon">⚠</span>
      <span>{error}</span>
    </div>
  {/if}

  <div class="device-actions">
    <button
      type="button"
      class="btn btn-connect"
      data-testid="connect-rower"
      disabled={connecting || disabled}
      onclick={handleConnect}
    >
      {connecting ? 'Connecting...' : 'Connect rowing machine'}
    </button>
  </div>

  <p class="device-note" data-testid="rower-connect-hint">{SUPPORTED_ROWERS_HINT}</p>
</div>
