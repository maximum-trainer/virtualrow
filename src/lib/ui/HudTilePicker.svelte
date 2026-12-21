<!--
  HUD tile picker (#1251 D1 (c) for phones, #1138 FR2 for laptops), on
  #1138's stored layout.

  #1631 D3 — the numbers at the head of the strokes overlay (the bottom strip
  is gone). Which numbers the row screen shows: up to four on a phone (`size="narrow"`,
  the default), up to six on a laptop (`size="wide"`). The strip lays out whatever is
  picked (one tile takes the row, three put the third on its own row), so the
  rower can trade a tile for room. The list is in the order a rower scans the
  strip, and the tiles keep that order: a pick is a set, not a sequence to
  arrange.
-->
<script lang="ts">
  import {
    hudLayoutPreferenceStore,
    type HudLayoutPreferenceStore,
  } from '../adapters/hudLayoutPreferenceStore';
  import {
    ALL_HUD_METRICS,
    DEFAULT_NARROW,
    DEFAULT_WIDE,
    HUD_METRIC_LABEL,
    NARROW_TILE_LIMIT,
    WIDE_TILE_LIMIT,
    type HudLayout,
    type HudMetric,
  } from './rowHudPlan';

  interface Props {
    /** The layout store; defaults to the production singleton. */
    store?: Pick<HudLayoutPreferenceStore, 'get' | 'setNarrow' | 'setWide' | 'subscribe'>;
    /** Which layout this picker edits: the phone strip or the laptop row. */
    size?: 'narrow' | 'wide';
  }

  let { store = hudLayoutPreferenceStore, size = 'narrow' }: Props = $props();

  const wide = $derived(size === 'wide');
  const limit = $derived(wide ? WIDE_TILE_LIMIT : NARROW_TILE_LIMIT);
  const fallback = $derived(wide ? DEFAULT_WIDE : DEFAULT_NARROW);
  const device = $derived(wide ? "a laptop's" : "a phone's");
  const resetLabel = $derived(wide ? 'Back to the default six' : 'Back to the default four');

  const ofLayout = (layout: HudLayout, isWide: boolean): readonly HudMetric[] =>
    (isWide ? layout.wide : layout.narrow) ?? (isWide ? DEFAULT_WIDE : DEFAULT_NARROW);

  // svelte-ignore state_referenced_locally
  let picked = $state<readonly HudMetric[]>(ofLayout(store.get(), size === 'wide'));
  $effect(() => {
    const isWide = wide;
    return store.subscribe((next) => (picked = ofLayout(next, isWide)));
  });

  const isPicked = (metric: HudMetric): boolean => picked.includes(metric);
  const full = $derived(picked.length >= limit);

  function save(next: readonly HudMetric[] | null): void {
    if (wide) store.setWide(next);
    else store.setNarrow(next);
  }

  function toggle(metric: HudMetric, on: boolean): void {
    const next = ALL_HUD_METRICS.filter((m) => (m === metric ? on : picked.includes(m)));
    if (next.length === 0 || next.length > limit) return;
    picked = next;
    save(next);
  }

  function reset(): void {
    picked = fallback;
    save(null);
  }
</script>

<fieldset class="hud-tile-picker">
  <legend class="settings-helper hud-tile-picker-legend">
    Up to {limit} numbers at the top of the strokes panel on {device} row screen.
    Time and meters always show; meters and time remaining show on a row with that goal.
  </legend>
  <ul class="hud-tile-picker-list">
    {#each ALL_HUD_METRICS as metric (metric)}
      {@const on = isPicked(metric)}
      <li>
        <label class="settings-toggle-row">
          <input
            type="checkbox"
            value={metric}
            checked={on}
            disabled={on ? picked.length <= 1 : full}
            onchange={(e) => toggle(metric, e.currentTarget.checked)}
          />
          <span class="settings-toggle-label" data-metric={metric}>{HUD_METRIC_LABEL[metric]}</span>
        </label>
      </li>
    {/each}
  </ul>
  <button type="button" class="settings-explain-toggle" onclick={reset}>{resetLabel}</button>
</fieldset>

<style>
  .hud-tile-picker {
    border: 0;
    margin: 0;
    padding: 0;
  }

  .hud-tile-picker-legend {
    margin-left: 0;
    padding: 0;
  }

  .hud-tile-picker-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    column-gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .hud-tile-picker-list .settings-toggle-row {
    padding: 0;
  }
</style>
