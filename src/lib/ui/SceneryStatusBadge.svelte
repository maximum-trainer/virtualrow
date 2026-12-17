<!--
  A course's scenery status: real-world, partly real-world or generic.
  `detailed` adds the one-line-per-layer breakdown under the badge.
-->
<script lang="ts">
  import type { SceneryStatus } from '../domain/sceneryStatus';

  interface Props {
    status: SceneryStatus;
    detailed?: boolean;
  }

  let { status, detailed = false }: Props = $props();

  const ICONS = { 'real-world': '🗺', partial: '◐', generic: '○' } as const;
  const title = $derived([status.summary, ...status.details].join('\n'));
</script>

<span
  class="badge scenery-status scenery-status--{status.kind}"
  data-testid="scenery-status"
  data-status={status.kind}
  {title}
>
  <span aria-hidden="true">{ICONS[status.kind]}</span>
  {status.label}
</span>
{#if detailed}
  <div class="scenery-status-details" data-testid="scenery-status-details">
    <p>{status.summary}</p>
    <ul>
      {#each status.details as line (line)}
        <li>{line}</li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .scenery-status {
    display: inline-flex;
    gap: 0.3em;
    align-items: center;
    white-space: nowrap;
    cursor: help;
  }
  .scenery-status--real-world {
    background: #1f6f43;
    color: #fff;
  }
  .scenery-status--partial {
    background: #8a5a00;
    color: #fff;
  }
  .scenery-status--generic {
    background: #4a5260;
    color: #fff;
  }
  .scenery-status-details {
    flex-basis: 100%;
    font-size: 0.85rem;
    line-height: 1.35;
    margin-top: 0.35rem;
  }
  .scenery-status-details p {
    margin: 0 0 0.2rem;
  }
  .scenery-status-details ul {
    margin: 0;
    padding-left: 1.1rem;
  }
</style>
