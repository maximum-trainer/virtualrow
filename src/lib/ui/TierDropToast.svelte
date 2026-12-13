<script lang="ts">
  // #1149 FR5 — "drops a tier ... and says so in a toast". The governor
  // (GPU or CPU, #1187 / #1149) decided this row was too heavy: the next row
  // on `auto` starts one tier lower. Never shown for a raise: tiers only drop.
  import { onDestroy } from 'svelte';
  import { onRowTierDropDue } from '../renderer/rowPerformance';
  import { TIER_ORDER } from '../renderer/plan/autoTierDowngrade';

  const SHOW_MS = 6_000;
  const LABELS: Record<string, string> = {
    basic: 'Basic',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    'extra-high': 'Extra high',
  };

  let message = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  const off = onRowTierDropDue((tier) => {
    const next = TIER_ORDER[Math.max(0, TIER_ORDER.indexOf(tier) - 1)] ?? 'basic';
    message = `This device is working hard. Graphics will start at ${LABELS[next] ?? next} from your next row.`;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      message = null;
      timer = null;
    }, SHOW_MS);
  });

  onDestroy(() => {
    off();
    if (timer) clearTimeout(timer);
  });
</script>

{#if message}
  <div class="tier-drop-toast" role="status" aria-live="polite">{message}</div>
{/if}

<style>
  .tier-drop-toast {
    position: fixed;
    top: 1rem;
    left: 50%;
    transform: translateX(-50%);
    z-index: 50;
    max-width: min(32rem, calc(100vw - 2rem));
    padding: 0.6rem 1rem;
    border-radius: 0.5rem;
    background: rgba(10, 14, 20, 0.85);
    color: #f5f7fa;
    font-size: 0.9rem;
    line-height: 1.35;
    pointer-events: none;
  }
</style>
