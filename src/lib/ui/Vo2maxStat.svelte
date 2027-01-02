<!--
  #1761 FR4 — the row's VO2max estimate on the summary (D4: everyone sees it).
  Says it is an estimate and how it was worked out; when an input is missing
  it says which, and where to add it. Nothing for a row under 2 km.
-->
<script lang="ts">
  import type { RowVo2max } from '../domain/rowVo2max';
  import { VO2MAX_METHOD_LABEL } from '../domain/vo2max';

  let { vo2max }: { vo2max: RowVo2max } = $props();

  const MISSING: Record<string, string> = {
    'missing-weight': 'Add your weight and sex in Settings (Heart rate and body) to see your VO2max estimate.',
    'missing-sex': 'Add your sex in Settings (Heart rate and body) to see your VO2max estimate.',
    'easy-effort': 'No VO2max estimate: your heart rate stayed under 60 % of max, so this row was too easy to judge from.',
  };
</script>

{#if vo2max.kind === 'estimate'}
  <p class="session-summary-vo2max" data-testid="session-summary-vo2max">
    <span class="session-stat-label">VO2max (estimate)</span>
    <span class="session-stat-value" data-testid="session-summary-vo2max-value">{vo2max.estimate.vo2max.toFixed(1)}<span class="session-stat-unit">ml/kg/min</span></span>
    <span class="session-summary-vo2max-method" data-testid="session-summary-vo2max-method">
      {VO2MAX_METHOD_LABEL[vo2max.estimate.method]}, average of {vo2max.estimate.blocks.length} × 2 km
    </span>
  </p>
{:else if vo2max.kind === 'unavailable' && MISSING[vo2max.reason]}
  <p class="session-summary-vo2max-hint" data-testid="session-summary-vo2max-hint">{MISSING[vo2max.reason]}</p>
{/if}

<style>
  .session-summary-vo2max {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    margin: 0.5rem 0 0;
  }
  .session-summary-vo2max-method,
  .session-summary-vo2max-hint {
    font-size: 0.85rem;
    opacity: 0.8;
  }
  .session-summary-vo2max-hint {
    margin: 0.5rem 0 0;
  }
</style>
