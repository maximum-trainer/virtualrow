<script lang="ts">
  import { getServices } from './servicesContext';
  import type { SessionStore } from './sessionStore.svelte';
  import { runEither } from '../entry/runEffect';
  import './BluetoothDevice.css';

  const { smartRowBluetoothService: pulley } = getServices();
  let { pulleyState, sessionActive }: { pulleyState: SessionStore['smartRow']; sessionActive: boolean } = $props();
  const reading = $derived(pulleyState.reading);
  const busy = $derived(pulleyState.status === 'connecting' || pulleyState.status === 'resetting');
  let actionError = $state('');

  function perform(action: 'connect' | 'disconnect' | 'reset') {
    actionError = '';
    void runEither(pulley[action]()).then((result) => {
      if (result._tag === 'Left') actionError = result.left.message;
    });
  }
</script>

<div class="bluetooth-device-container">
  {#if pulleyState.status === 'connected' || pulleyState.status === 'resetting'}
    {#if reading}
      <span class="values">{reading.power ?? '–'} W · {reading.cadence ?? '–'} spm · {reading.distance} m</span>
    {:else}
      <span class="hint" role="status">{busy ? 'Resetting counters…' : 'Take a few strokes. No readings? Reset the pulley’s current workout counters.'}</span>
    {/if}
    <div class="device-actions">
      {#if !sessionActive}
        <button type="button" class="btn btn-connect" title="Zero the current workout counters on the pulley" disabled={busy} onclick={() => perform('reset')}>Reset counters</button>
      {/if}
      <button type="button" class="btn btn-disconnect" disabled={busy} onclick={() => perform('disconnect')}>Disconnect</button>
    </div>
  {:else}
    <span class="hint">Close the SmartRow app and pull the handle to wake the pulley.</span>
    <div class="device-actions">
      <button type="button" class="btn btn-connect" disabled={busy} onclick={() => perform('connect')}>
        {busy ? 'Connecting…' : 'Connect SmartRow'}
      </button>
    </div>
  {/if}
  {#if pulleyState.error || actionError}
    <span role="alert" class="error-message">{pulleyState.error || actionError}</span>
  {/if}
</div>

<style>
  .hint, .values { font-size: 0.8rem; font-variant-numeric: tabular-nums; }
  .hint { color: var(--color-text-secondary); flex: 1 1 180px; }
  .device-actions { flex-wrap: wrap; }
</style>
