<!--
  DeviceSetup — #1627. The athlete's devices, in one place: the rowing machine,
  whether they row with a heart-rate strap, and a pair / test panel for each
  device they use (one live value per device, D4; the drag factor hint for a
  PM5). The profile's Devices section (FR1) and the pre-row pop-up (FR2) both
  render it, so the two never disagree.

  #1738 — there is no machine-type choice any more. Until a machine is
  connected the card is one "Connect rowing machine" button
  ({@link RowerConnect}); the app detects the protocol and saves the detected
  kind in this browser (D2), which the pop-up reconnects by. Once connected,
  the detected machine's own panel takes the card's place.
-->
<script lang="ts">
  import type { RowerType } from '../types/index';
  import type { DevicePreferencesStore } from './devicePreferences.svelte';
  import type { SessionStore } from './sessionStore.svelte';
  import { deviceStatus } from './startButtonState';
  import BluetoothDevice from './BluetoothDevice.svelte';
  import FTMSDevice from './FTMSDevice.svelte';
  import SmartRowDevice from './SmartRowDevice.svelte';
  import HeartRateMonitor from './HeartRateMonitor.svelte';
  import RowerConnect from './RowerConnect.svelte';
  import {
    ROWER_CONNECTION_PREFERENCES,
    connectionPreferenceLabel,
    isRowerConnectionPreference,
  } from '../domain/rowerDetection';

  interface Props {
    prefs: DevicePreferencesStore;
    session: SessionStore;
    /** 'profile' also asks about a heart-rate strap; 'popup' only the devices the athlete uses. */
    variant: 'profile' | 'popup';
    gender?: 'male' | 'female' | undefined;
    lastDragFactor?: number | null;
  }

  let { prefs, session, variant, gender, lastDragFactor = null }: Props = $props();

  const showHrChoice = $derived(variant === 'profile');
  const showHr = $derived(prefs.prefs.usesHr);
  const rowerStatus = $derived(
    deviceStatus({ connected: session.selectedRowerConnected, simulated: session.rowerSimulated }),
  );
  const hrStatus = $derived(deviceStatus({ connected: session.hrConnected, simulated: session.hrSimulated }));
  // A real machine's panel starts from the shared state; the demo's stand-in is not one.
  const pm5Live = $derived(session.pm5Connected && !session.rowerSimulated);

  // A connected (or simulated) machine shows its own panel; otherwise the one
  // button. A SmartRow resetting its counters is still connected.
  const rowerLive = $derived(
    session.selectedRowerConnected || (session.activeRowerType === 'smartrow' && session.smartRow.status === 'resetting'),
  );

  function chooseConnectAs(value: string): void {
    if (isRowerConnectionPreference(value)) prefs.setConnectAs(value);
  }

  function detected(type: RowerType): void {
    prefs.setRowerType(type);
    session.setActiveRowerType(type);
  }
</script>

<div class="device-setup device-setup--{variant}" data-testid="device-setup">
  <section class="device-setup__device" aria-labelledby="device-setup-rower-{variant}">
    <div class="device-setup__heading">
      <h3 id="device-setup-rower-{variant}" class="panel-title">Rowing machine</h3>
      <span class="device-panel-status {rowerStatus.tone}" data-testid="rower-device-status">
        {rowerStatus.label}
      </span>
    </div>
    {#if !rowerLive}
      <RowerConnect onDetected={detected} disabled={session.sessionActive} preference={prefs.prefs.connectAs} />
    {:else if session.activeRowerType === 'pm5'}
      <BluetoothDevice {gender} {lastDragFactor} initiallyConnected={pm5Live} />
    {:else if session.activeRowerType === 'smartrow'}
      <SmartRowDevice pulleyState={session.smartRow} sessionActive={session.sessionActive} />
    {:else}
      <FTMSDevice initiallyConnected={session.ftmsConnected && !session.rowerSimulated} />
    {/if}
  </section>

  {#if showHrChoice}
    <!-- #1738 D2 (2027-01-01) — which protocol the one button connects through. -->
    <label class="device-setup__connect-as">
      <span>
        Connect as
        <span class="device-setup__hint">Automatic picks the best connection your machine offers.</span>
      </span>
      <select
        data-testid="rower-connect-as"
        value={prefs.prefs.connectAs}
        disabled={session.sessionActive}
        onchange={(e) => chooseConnectAs(e.currentTarget.value)}
      >
        {#each ROWER_CONNECTION_PREFERENCES as option (option)}
          <option value={option}>{connectionPreferenceLabel(option)}</option>
        {/each}
      </select>
    </label>

    <label class="device-setup__uses-hr" data-testid="device-uses-hr">
      <input
        type="checkbox"
        checked={prefs.prefs.usesHr}
        onchange={(e) => prefs.setUsesHr(e.currentTarget.checked)}
      />
      <span>
        I row with a heart-rate monitor
        <span class="device-setup__hint">Heart rate is optional: a row without it is recorded without heart rate.</span>
      </span>
    </label>
  {/if}

  {#if showHr}
    <section class="device-setup__device" aria-labelledby="device-setup-hr-{variant}">
      <div class="device-setup__heading">
        <h3 id="device-setup-hr-{variant}" class="panel-title">Heart rate</h3>
        <span class="device-panel-status {hrStatus.tone}" data-testid="hr-status">{hrStatus.label}</span>
      </div>
      <HeartRateMonitor initiallyConnected={session.hrConnected && !session.hrSimulated} />
    </section>
  {/if}
</div>

<style>
  .device-setup {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
  }

  .device-setup__device {
    display: flex;
    flex-direction: column;
    gap: var(--space-sm);
  }

  .device-setup__heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm);
  }

  .device-setup__heading :global(.panel-title) {
    margin: 0;
  }

  .device-setup__connect-as {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm);
    font-size: 0.9rem;
  }

  .device-setup__connect-as > span {
    flex: 1 1 220px;
  }

  .device-setup__connect-as select {
    min-height: 44px;
    flex-shrink: 0;
  }

  .device-setup__uses-hr {
    display: flex;
    align-items: flex-start;
    gap: var(--space-sm);
    font-size: 0.9rem;
  }

  .device-setup__uses-hr input {
    margin-top: 0.2rem;
    min-width: 20px;
    min-height: 20px;
  }

  .device-setup__hint {
    display: block;
    font-size: 0.8rem;
    color: var(--color-text-secondary);
  }
</style>
