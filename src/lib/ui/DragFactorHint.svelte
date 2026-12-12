<!--
  DragFactorHint — #1147 FR2. Shows the PM5's drag factor before the row,
  against the recommended range for the rower's category, with a one-line
  explanation. The drag factor used to show only after the row (0x0039),
  too late to set the damper.

  The live value comes from the adapter's CSAFE read (`drag-factor` events),
  re-read every few seconds while the panel is up so the number follows the
  damper. Until the PM5 can answer (its flywheel has not spun since power-on)
  the last saved row's drag factor stands in, labelled as such.
-->
<script lang="ts">
  import { bluetoothService } from '../adapters/bluetoothService';
  import { adviseDragFactor, dragFactorCategoryFor, DRAG_FACTOR_EXPLANATION, DRAG_FACTOR_RANGES } from '../domain/dragFactorGuide';

  interface DragFactorSource {
    on(event: string, listener: (data: unknown) => void): void;
    off(event: string, listener: (data: unknown) => void): void;
    readDragFactor(): Promise<number | null>;
  }

  interface Props {
    gender?: 'male' | 'female' | undefined;
    /** The last saved row's drag factor (0x0039 history), or null. */
    lastDragFactor?: number | null;
    /** Re-read period while shown; 0 turns polling off. */
    pollMs?: number;
    service?: DragFactorSource;
  }

  let { gender, lastDragFactor = null, pollMs = 4000, service = bluetoothService }: Props = $props();

  let liveDragFactor = $state<number | null>(null);

  const category = $derived(dragFactorCategoryFor(gender));
  const shown = $derived(liveDragFactor ?? lastDragFactor ?? null);
  const advice = $derived(shown !== null ? adviseDragFactor(shown, category) : null);
  const range = $derived(DRAG_FACTOR_RANGES[category]);

  $effect(() => {
    const onDragFactor = (data: unknown) => {
      const df = (data as { dragFactor?: number } | null)?.dragFactor;
      if (typeof df === 'number' && df > 0) liveDragFactor = df;
    };
    const onDisconnected = () => (liveDragFactor = null);
    service.on('drag-factor', onDragFactor);
    service.on('disconnected', onDisconnected);
    const timer = pollMs > 0 ? setInterval(() => void service.readDragFactor(), pollMs) : null;
    return () => {
      service.off('drag-factor', onDragFactor);
      service.off('disconnected', onDisconnected);
      if (timer !== null) clearInterval(timer);
    };
  });
</script>

<div class="drag-factor-hint" data-status={advice?.status ?? 'unknown'} data-testid="drag-factor-hint">
  {#if advice}
    <p class="drag-factor-line">
      <span class="drag-factor-label">{liveDragFactor !== null ? 'Drag factor' : 'Last row drag factor'}</span>
      <span class="drag-factor-value">{advice.dragFactor}</span>
      <span class="drag-factor-summary">{advice.summary}</span>
    </p>
  {:else}
    <p class="drag-factor-line">
      <span class="drag-factor-label">Drag factor</span>
      <span class="drag-factor-summary">Give the flywheel a few pulls to read it (recommended {range.min}–{range.max})</span>
    </p>
  {/if}
  <p class="drag-factor-explanation">{DRAG_FACTOR_EXPLANATION}</p>
</div>

<style>
  .drag-factor-hint {
    margin-top: var(--space-sm);
    padding: var(--space-sm);
    border-radius: var(--radius-control);
    background: var(--color-bg-secondary);
    border: 1px solid var(--color-border-card);
    font-size: 0.85rem;
  }
  .drag-factor-line {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-sm);
  }
  .drag-factor-label {
    color: var(--color-text-secondary);
  }
  .drag-factor-value {
    font-weight: 700;
    font-size: 1.1rem;
  }
  .drag-factor-hint[data-status='in-range'] .drag-factor-summary {
    color: var(--color-status-established-text);
  }
  .drag-factor-hint[data-status='low'] .drag-factor-summary,
  .drag-factor-hint[data-status='high'] .drag-factor-summary {
    color: var(--color-accent-yellow);
  }
  .drag-factor-explanation {
    margin: var(--space-xs, 4px) 0 0;
    color: var(--color-text-secondary);
    font-size: 0.8rem;
  }
</style>
