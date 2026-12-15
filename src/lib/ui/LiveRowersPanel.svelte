<!--
  #1420 (RR-22) — who else is on the route. A tile "On this route: N"
  (hidden at 0 and with the setting off) that opens a list: name, gap ahead or
  behind, an arrow for a rower heading the other way, split and rate, whether
  the gap is closing, and the boat's colour. The page samples the rows once a
  second (FR2) from the roster the scene draws (FR6). A short note says when
  someone joins or leaves (FR5).
-->
<script lang="ts">
  import { closingText, gapText, splitText, type LiveRowerRow } from '../domain/liveRowerRows';

  interface Props {
    rows: readonly LiveRowerRow[];
    /** Each rower's boat colour (`#RRGGBB`), by player id. */
    colours?: ReadonlyMap<string, string>;
    /** FR5 — "Sam W joined, 1.2 km ahead", or null. */
    note?: string | null;
    /** #1425 (RR-27) FR4 — the rower pinned with "Row with". */
    pinnedId?: string | null;
    /** #1425 FR4 — pin a rower, or unpin with null. Omitted hides "Row with". */
    onPin?: ((playerId: string | null) => void) | undefined;
  }

  let { rows, colours = new Map(), note = null, pinnedId = null, onPin }: Props = $props();
  let open = $state(false);
  const pinned = $derived(pinnedId === null ? null : (rows.find((r) => r.playerId === pinnedId) ?? null));
</script>

{#if rows.length > 0}
  <div class="live-rowers" data-testid="live-rowers">
    {#if pinned}
      <!-- #1425 (RR-27) FR4 — the pinned rower's gap, split and rate stay on the HUD. -->
      <p class="live-rowers-pinned" data-testid="live-rowers-pinned">
        <span
          class="live-rowers-swatch"
          style:background={colours.get(pinned.playerId) ?? '#94a3b8'}
          aria-hidden="true"
        ></span>
        <strong>{pinned.name}</strong>
        {gapText(pinned.aheadM)} · {splitText(pinned.splitSPer500)}{pinned.strokeRate === null ? '' : ` · ${Math.round(pinned.strokeRate)} spm`}
      </p>
    {/if}
    <button
      type="button"
      class="live-rowers-tile"
      data-testid="live-rowers-tile"
      aria-expanded={open}
      aria-controls="live-rowers-list"
      onclick={() => (open = !open)}
    >
      On this route: {rows.length}
    </button>
    {#if open}
      <ol class="live-rowers-list" id="live-rowers-list" data-testid="live-rowers-list">
        {#each rows as row (row.playerId)}
          <li class="live-rowers-row" data-testid="live-rowers-row" data-stale={row.stale ? 'true' : null}>
            <span
              class="live-rowers-swatch"
              style:background={colours.get(row.playerId) ?? '#94a3b8'}
              aria-hidden="true"
            ></span>
            <span class="live-rowers-name">
              {row.name}{#if row.opposite}<span class="live-rowers-opposite" title="Heading the other way" aria-label="heading the other way"> ⇄</span>{/if}
            </span>
            <span class="live-rowers-gap" data-testid="live-rowers-gap">{gapText(row.aheadM)}</span>
            <span class="live-rowers-pace">
              {splitText(row.splitSPer500)}{row.strokeRate === null ? '' : ` · ${Math.round(row.strokeRate)} spm`}
            </span>
            {#if row.closing}
              <span class="live-rowers-closing" data-testid="live-rowers-closing">{closingText(row.closing)}</span>
            {/if}
            {#if onPin}
              <button
                type="button"
                class="live-rowers-pin"
                data-testid="live-rowers-pin"
                aria-pressed={pinnedId === row.playerId}
                onclick={() => onPin(pinnedId === row.playerId ? null : row.playerId)}
              >
                {pinnedId === row.playerId ? 'Unpin' : 'Row with'}
              </button>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </div>
{/if}
{#if note}
  <p class="live-rowers-note" data-testid="live-rowers-note" role="status">{note}</p>
{/if}

<style>
  /* Light text set here, not inherited: the HUD's own colour read dark on
     these dark pills (laptop run, 15 Dec 2026). */
  .live-rowers {
    position: relative;
    color: #e2e8f0;
    margin: 0 auto 0.3rem;
    width: fit-content;
    max-width: min(26rem, calc(100vw - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px) - 1rem));
  }
  .live-rowers-tile {
    display: block;
    margin: 0 auto;
    padding: 0.15rem 0.7rem;
    border: 1px solid rgb(255 255 255 / 25%);
    border-radius: 999px;
    background: rgb(10 14 20 / 70%);
    color: inherit;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
    pointer-events: auto;
  }
  /* The list opens upward over the scene, out of the HUD's flow, so the
     tile stays where it was instead of jumping up the screen. */
  .live-rowers-list {
    position: absolute;
    bottom: calc(100% + 0.3rem);
    left: 50%;
    transform: translateX(-50%);
    z-index: 1;
    width: max-content;
    min-width: 14rem;
    max-width: min(26rem, calc(100vw - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px) - 1rem));
    list-style: none;
    margin: 0;
    padding: 0.4rem 0.6rem;
    border-radius: 0.5rem;
    background: rgb(10 14 20 / 82%);
    font-size: 0.78rem;
    max-height: 30vh;
    overflow-y: auto;
    pointer-events: auto;
  }
  .live-rowers-row {
    display: grid;
    grid-template-columns: 0.8rem minmax(4rem, 1fr) auto;
    gap: 0.1rem 0.5rem;
    align-items: center;
    padding: 0.2rem 0;
  }
  .live-rowers-row[data-stale='true'] {
    opacity: 0.45;
  }
  .live-rowers-swatch {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    border: 1px solid rgb(255 255 255 / 70%);
  }
  .live-rowers-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .live-rowers-gap {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .live-rowers-pace,
  .live-rowers-closing {
    grid-column: 2 / 4;
    opacity: 0.85;
    font-variant-numeric: tabular-nums;
  }
  .live-rowers-pinned {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    justify-content: center;
    margin: 0 auto 0.25rem;
    padding: 0.15rem 0.7rem;
    width: fit-content;
    border-radius: 999px;
    background: rgb(10 14 20 / 78%);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .live-rowers-pin {
    grid-column: 3;
    justify-self: end;
    padding: 0.05rem 0.5rem;
    border: 1px solid rgb(255 255 255 / 35%);
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.72rem;
    cursor: pointer;
  }
  .live-rowers-note {
    color: #e2e8f0;
    margin: 0 auto 0.3rem;
    padding: 0.15rem 0.7rem;
    width: fit-content;
    border-radius: 999px;
    background: rgb(10 14 20 / 70%);
    font-size: 0.8rem;
  }
</style>
