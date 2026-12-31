<!--
  DeviceSetup — #1627. The athlete's devices, in one place: the rowing machine
  type, whether they row with a heart-rate strap, and a pair / test panel for
  each device they use (one live value per device, D4; the drag factor hint
  for a PM5). The profile's Devices section (FR1) and the pre-row pop-up (FR2)
  both render it, so the two never disagree. A remembered PM5 or FTMS can be
  switched in the pop-up with a compact toggle in the machine card's header.

  The machine type and the strap choice persist in this browser (D2) through
  {@link DevicePreferencesStore}; the session store follows the machine type so
  Start reads the right rower. The pop-up shows the machine choice only to a
  visitor who has not made one yet (FR4); the profile always does.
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

  interface Props {
    prefs: DevicePreferencesStore;
    session: SessionStore;
    /** 'profile' shows every choice; 'popup' only the devices the athlete uses. */
    variant: 'profile' | 'popup';
    gender?: 'male' | 'female' | undefined;
    lastDragFactor?: number | null;
  }

  let { prefs, session, variant, gender, lastDragFactor = null }: Props = $props();

  const ROWER_TYPES: readonly { type: RowerType; label: string }[] = [
    { type: 'pm5', label: 'PM5' },
    { type: 'ftms', label: 'FTMS' },
    { type: 'smartrow', label: 'SmartRow' },
  ];
  // The pop-up's compact toggle: PM5 or FTMS, in the machine card's own header
  // row so the pop-up grows no taller.
  const TOGGLE_TYPES = ROWER_TYPES.filter((option) => option.type !== 'smartrow');

  // A visitor with no choice yet keeps the choice in view while the pop-up is
  // open, so a wrong pick can be undone there.
  // svelte-ignore state_referenced_locally
  const chosenOnOpen = prefs.prefs.chosen;
  const showTypeChoice = $derived(variant === 'profile' || !chosenOnOpen);
  // A remembered PM5 or FTMS can still be switched from the pop-up.
  const showToggle = $derived(!showTypeChoice && session.activeRowerType !== 'smartrow');
  const showHrChoice = $derived(variant === 'profile');
  const showHr = $derived(prefs.prefs.usesHr);
  const rowerStatus = $derived(
    deviceStatus({ connected: session.selectedRowerConnected, simulated: session.rowerSimulated }),
  );
  const hrStatus = $derived(deviceStatus({ connected: session.hrConnected, simulated: session.hrSimulated }));
  // A real machine's panel starts from the shared state; the demo's stand-in is not one.
  const pm5Live = $derived(session.pm5Connected && !session.rowerSimulated);

  function chooseRower(type: RowerType): void {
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
    {#if showTypeChoice}
      <div class="device-selector-tabs" role="radiogroup" aria-label="Rowing machine type">
        {#each ROWER_TYPES as option (option.type)}
          <button
            type="button"
            role="radio"
            aria-checked={session.activeRowerType === option.type}
            class="device-selector-tab {session.activeRowerType === option.type ? 'active' : ''}"
            data-testid="device-type-{option.type}"
            disabled={session.sessionActive}
            onclick={() => chooseRower(option.type)}
          >
            {option.label}
          </button>
        {/each}
      </div>
    {/if}
    {#snippet rowerToggle()}
      <div class="device-setup__toggle" role="radiogroup" aria-label="Rowing machine type" data-testid="rower-type-toggle">
        {#each TOGGLE_TYPES as option (option.type)}
          <button
            type="button"
            role="radio"
            aria-checked={session.activeRowerType === option.type}
            class:active={session.activeRowerType === option.type}
            data-testid="device-type-{option.type}"
            disabled={session.sessionActive}
            onclick={() => chooseRower(option.type)}
          >
            {option.label}
          </button>
        {/each}
      </div>
    {/snippet}
    {#if session.activeRowerType === 'pm5'}
      <BluetoothDevice
        {gender}
        {lastDragFactor}
        initiallyConnected={pm5Live}
        headerExtra={showToggle ? rowerToggle : undefined}
      />
    {:else if session.activeRowerType === 'smartrow'}
      <SmartRowDevice pulleyState={session.smartRow} sessionActive={session.sessionActive} />
    {:else}
      <FTMSDevice
        initiallyConnected={session.ftmsConnected && !session.rowerSimulated}
        headerExtra={showToggle ? rowerToggle : undefined}
      />
    {/if}
  </section>

  {#if showHrChoice}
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

  /* A segmented switch no taller than the card's icon + name block. Each half
     keeps the 44px touch floor (#195): 42px plus the 1px border each side, so
     the row is no taller than the name + status beside it. */
  .device-setup__toggle {
    flex-shrink: 0;
    display: inline-flex;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-control);
    overflow: hidden;
  }

  .device-setup__toggle button {
    min-width: 52px;
    min-height: 42px;
    padding: 0 var(--space-sm);
    border: none;
    background: var(--color-bg-card);
    color: var(--color-text-secondary);
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
  }

  .device-setup__toggle button + button {
    border-left: 1px solid var(--color-border);
  }

  .device-setup__toggle button.active {
    background: var(--color-brand);
    color: var(--color-brand-contrast);
    font-weight: 600;
  }

  .device-setup__toggle button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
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
