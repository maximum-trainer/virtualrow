<!--
  DeviceStatusChip — #1627 FR3 (D3). What the Row screen keeps of the old
  device sidebar: one compact button saying how the rower (and the heart-rate
  strap, if the athlete uses one) stand, in the #1522 words "Connected /
  Simulated / Not connected". Pressing it opens the devices pop-up.
-->
<script lang="ts">
  import type { DeviceStatus } from './startButtonState';

  interface Props {
    rowerLabel: string;
    rowerStatus: DeviceStatus;
    /** Null when the athlete rows without a strap. */
    hrStatus: DeviceStatus | null;
    onOpen: () => void;
  }

  let { rowerLabel, rowerStatus, hrStatus, onOpen }: Props = $props();
</script>

<button type="button" class="device-status-chip" data-testid="device-status-chip" onclick={onOpen} aria-haspopup="dialog">
  <span class="device-status-chip__item {rowerStatus.tone}" data-testid="device-status-chip-rower">
    <span class="device-status-chip__dot" aria-hidden="true"></span>
    {rowerLabel}: {rowerStatus.label}
  </span>
  {#if hrStatus}
    <span class="device-status-chip__item {hrStatus.tone}" data-testid="device-status-chip-hr">
      <span class="device-status-chip__dot" aria-hidden="true"></span>
      HR: {hrStatus.label}
    </span>
  {/if}
  <span class="device-status-chip__action">Devices</span>
</button>

<style>
  .device-status-chip {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2xs) var(--space-sm);
    min-height: 44px;
    padding: var(--space-2xs) var(--space-md);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-control);
    background: var(--color-bg-card);
    color: var(--color-text-primary);
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
    text-align: left;
  }

  .device-status-chip__item {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2xs);
    white-space: nowrap;
  }

  .device-status-chip__dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-status-provisional-text);
  }

  .device-status-chip__item.connected .device-status-chip__dot {
    background: var(--color-status-established-text);
  }

  .device-status-chip__action {
    color: var(--color-brand);
    font-weight: 600;
    text-decoration: underline;
  }
</style>
