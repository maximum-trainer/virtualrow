<!--
  DevicesDialog — #1627 FR2/FR7/FR8. The pre-row devices pop-up.

  Start (the Row screen, "▶ Start row" in the route dialog, and a race's ride
  button) opens it unless every device the athlete uses is connected. It lists
  only those devices (from the profile, D2), each with Connect and its status,
  the drag factor hint for a PM5, and "Start row" — pressable once the rower is
  connected; heart rate stays optional (#1509), so "Row without HR" is offered
  when a strap is expected but missing. The Row screen's status chip opens the
  same pop-up to manage devices ("Done" instead of the start buttons).

  FR5 — on opening, each expected device that is not connected is asked for
  again without the picker, where the browser can (`getDevices()`); otherwise
  one Connect press opens the picker. The picker never opens without a press.

  On a phone it is a full-height sheet (FR8).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { RowerType } from '../types/index';
  import type { DevicePreferencesStore } from './devicePreferences.svelte';
  import type { SessionStore } from './sessionStore.svelte';
  import { offerRowWithoutHr, popupCanStart } from '../domain/devicePreferences';
  import { NO_HR_NOTE } from './startButtonState';
  import { bluetoothService } from '../adapters/bluetoothService';
  import { ftmsBluetoothService } from '../adapters/ftmsBluetoothService';
  import { heartRateBluetoothService } from '../adapters/heartRateBluetoothService';
  import DeviceSetup from './DeviceSetup.svelte';
  import './DevicesDialog.css';

  type ReconnectRole = Exclude<RowerType, 'smartrow'> | 'hr';

  interface Props {
    prefs: DevicePreferencesStore;
    session: SessionStore;
    /** 'start' came from a Start press; 'manage' from the status chip. */
    mode: 'start' | 'manage';
    onClose: () => void;
    /** Start the row (both "Start row" and "Row without HR"). */
    onStart?: (() => void) | undefined;
    /** What Start leads to: a race's start line or a row. */
    startLabel?: string;
    gender?: 'male' | 'female' | undefined;
    lastDragFactor?: number | null;
    /** FR5 — test seam; defaults to the adapters' no-picker reconnect. */
    reconnectKnown?: (role: ReconnectRole) => Promise<boolean>;
  }

  let {
    prefs,
    session,
    mode,
    onClose,
    onStart,
    startLabel = '▶ Start row',
    gender,
    lastDragFactor = null,
    reconnectKnown = (role: ReconnectRole) =>
      role === 'pm5'
        ? bluetoothService.connectKnown()
        : role === 'ftms'
          ? ftmsBluetoothService.connectKnown()
          : heartRateBluetoothService.connectKnown(),
  }: Props = $props();

  const rowerConnected = $derived(session.selectedRowerConnected);
  const canStart = $derived(popupCanStart(rowerConnected));
  const withoutHr = $derived(offerRowWithoutHr({ prefs: prefs.prefs, hrConnected: session.hrConnected }));

  let dialogEl: HTMLDivElement | undefined = $state();

  onMount(() => {
    dialogEl?.focus();
    // FR5 — silent, picker-free reconnects of the remembered devices.
    const type = session.activeRowerType;
    if (!session.selectedRowerConnected && type !== 'smartrow') void reconnectKnown(type);
    if (prefs.prefs.usesHr && !session.hrConnected) void reconnectKnown('hr');
  });

  function handleKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  }

  function start(): void {
    if (!canStart) return;
    onStart?.();
  }
</script>

<div class="devices-dialog-backdrop" data-testid="devices-dialog-backdrop" role="presentation" onclick={onClose}>
  <div
    bind:this={dialogEl}
    class="devices-dialog"
    data-testid="devices-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="devices-dialog-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={handleKey}
  >
    <header class="devices-dialog__header">
      <h2 id="devices-dialog-title">{mode === 'start' ? 'Ready to row?' : 'Your devices'}</h2>
      <button type="button" class="devices-dialog__close" data-testid="devices-dialog-close" aria-label="Close" onclick={onClose}>
        ×
      </button>
    </header>

    <div class="devices-dialog__body">
      <DeviceSetup {prefs} {session} variant="popup" {gender} {lastDragFactor} />
      {#if mode === 'start' && withoutHr}
        <p class="device-note devices-dialog__hr-note" data-testid="hr-optional-note">{NO_HR_NOTE}</p>
      {/if}
    </div>

    <footer class="devices-dialog__footer">
      {#if mode === 'start'}
        {#if withoutHr}
          <button
            type="button"
            class="btn btn-secondary devices-dialog__without-hr"
            data-testid="devices-dialog-row-without-hr"
            disabled={!canStart}
            onclick={start}
          >
            Row without HR
          </button>
        {/if}
        <button
          type="button"
          class="btn btn-primary devices-dialog__start"
          data-testid="devices-dialog-start"
          disabled={!canStart}
          onclick={start}
        >
          {startLabel}
        </button>
      {:else}
        <button type="button" class="btn btn-primary devices-dialog__done" data-testid="devices-dialog-done" onclick={onClose}>
          Done
        </button>
      {/if}
    </footer>
  </div>
</div>
