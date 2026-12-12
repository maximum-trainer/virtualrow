<!--
  OnWaterChip (#1145 FR2) — says the boat is moving at an on-water estimate,
  not the erg's metres (Dan 12-12: on-water mode, single scull). `share` is
  the boat's share of erg speed (class factor x headwind effect), or null in
  Erg mode, when nothing shows. Logged metres, FIT and PBs stay on the erg.
-->
<script lang="ts">
  interface Props {
    share: number | null;
  }

  let { share }: Props = $props();
</script>

{#if share !== null}
  <p
    class="on-water-chip"
    role="status"
    data-testid="on-water-chip"
    title="The boat moves at an estimate of single-scull speed on water. Your logged distance stays on the erg."
  >
    On-water estimate · {Math.round(share * 100)}% of erg speed
  </p>
{/if}

<style>
  .on-water-chip {
    position: absolute;
    top: 16px;
    left: 16px;
    z-index: 25;
    margin: 0;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.7);
    color: #e0f2fe;
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
  }
</style>
