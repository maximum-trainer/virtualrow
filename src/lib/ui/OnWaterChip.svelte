<!--
  OnWaterChip (#1145 FR2) — says the boat is moving at an on-water estimate,
  not the erg's metres (maintainer 12-12: on-water mode, single scull). `share` is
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
    <span class="on-water-chip-long">On-water estimate · {Math.round(share * 100)}% of erg speed</span>
    <span class="on-water-chip-short">On-water {Math.round(share * 100)}%</span>
  </p>
{/if}

<style>
  /* Sits in the HUD's corner-actions row, after Camera and Fullscreen. */
  .on-water-chip {
    align-self: center;
    margin: 0;
    white-space: nowrap;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.7);
    color: #e0f2fe;
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
  }
  .on-water-chip-short { display: none; }
  /* Phones: the short form, so it clears the minimap on the right. */
  @media (max-width: 719px) {
    .on-water-chip-long { display: none; }
    .on-water-chip-short { display: inline; }
  }
</style>
