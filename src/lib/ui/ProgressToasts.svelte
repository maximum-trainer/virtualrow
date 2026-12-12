<!--
  #1144 FR2 / FR6 — what the row just did for the rower's progression, shown
  on the end-of-row summary: new PBs (with the value they beat) and any
  Thames journey stage the row opened. Renders nothing when there is neither.
-->
<script lang="ts">
  import type { RowProgress } from '../adapters/progressStore';
  import { STANDARD_PIECES } from '../domain/bestEfforts';
  import { THAMES_JOURNEY } from '../domain/journeys';
  import { formatPieceResult } from './progressFormat';

  interface Props {
    progress: RowProgress | null;
  }

  let { progress }: Props = $props();

  const pbs = $derived(progress?.improved ?? []);
  const stages = $derived(progress?.unlocked ?? []);
  const labelOf = (id: string): string => STANDARD_PIECES.find((p) => p.id === id)?.label ?? id;
</script>

{#if pbs.length > 0 || stages.length > 0}
  <div class="progress-toasts" role="status" aria-live="polite">
    {#if pbs.length > 0}
      <div class="progress-toast progress-toast--pb" data-testid="pb-toast">
        <strong>New personal best{pbs.length > 1 ? 's' : ''}</strong>
        <ul>
          {#each pbs as pb (pb.pieceId)}
            <li data-testid="pb-toast-{pb.pieceId}">
              {labelOf(pb.pieceId)}: {formatPieceResult(pb)}{#if pb.previousSeconds !== undefined || pb.previousMetres !== undefined}
                <span class="progress-toast-was"> (was {formatPieceResult({ ...pb, seconds: pb.previousSeconds ?? pb.seconds, metres: pb.previousMetres ?? pb.metres })})</span>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#each stages as stage (stage.index)}
      <div class="progress-toast progress-toast--stage" data-testid="journey-unlock-toast">
        <strong>{THAMES_JOURNEY.name}: stage {stage.index + 1} unlocked</strong>
        <span>{stage.from} to {stage.to}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .progress-toasts {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .progress-toast {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.625rem 0.75rem;
    border-radius: 8px;
    border: 1px solid var(--border-color, #dddddd);
    background: var(--surface-secondary, #f0f4f8);
    font-size: 0.875rem;
  }
  .progress-toast--pb {
    border-color: var(--color-success, #226622);
  }
  .progress-toast--pb strong {
    color: var(--color-success, #226622);
  }
  .progress-toast ul {
    margin: 0;
    padding-left: 1.1rem;
  }
  .progress-toast-was {
    color: var(--text-secondary, #555555);
  }
</style>
