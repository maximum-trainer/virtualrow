<!--
  Live force-curve HUD panel (#1137 FR2).

  Shows the latest stroke in accent colour and up to four previous strokes
  fading to grey. Which viewports show it is the parent's call (RowHud:
  wide screens by default, phones only when the rower opts in, the maintainer 12-12).
  The painter is pure (`forceCurvePanelDraw.ts`); this component
  only owns the canvas, the rolling trail buffer, and the device-pixel sizing.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { drawForceCurvePanel } from './forceCurvePanelDraw';

  interface Props {
    /** The latest completed stroke's force curve (Newtons or relative samples). Null before any stroke arrives. */
    curve: readonly number[] | null;
    /** Panel is hidden when false. */
    enabled?: boolean;
    /** Force a narrow-viewport override. For testing. */
    narrow?: boolean;
  }

  let { curve, enabled = true, narrow = false }: Props = $props();

  let canvasEl: HTMLCanvasElement | null = $state(null);
  // Plain bookkeeping, not $state runes: the effect below writes them, and tracked
  // copies would make it re-run itself (and proxy the curves, which breaks
  // the identity check that tells a new stroke from a repeated frame).
  let trail: Array<readonly number[]> = [];
  let lastCurve: readonly number[] | null = null;

  $effect(() => {
    const next = curve;
    if (!canvasEl || !next || next === lastCurve) return;
    if (lastCurve) {
      trail = [...trail, lastCurve].slice(-4);
    }
    lastCurve = next;
    paint();
  });

  function paint(): void {
    const canvas = canvasEl;
    if (!canvas || !curve) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
    const rect = canvas.getBoundingClientRect();
    const cssWidth = rect.width || canvas.width || 240;
    const cssHeight = rect.height || canvas.height || 80;
    const pxW = Math.round(cssWidth * dpr);
    const pxH = Math.round(cssHeight * dpr);
    if (canvas.width !== pxW) canvas.width = pxW;
    if (canvas.height !== pxH) canvas.height = pxH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawForceCurvePanel(ctx, {
      current: curve,
      previous: trail,
      width: cssWidth,
      height: cssHeight,
    });
  }

  onMount(() => {
    paint();
  });
</script>

{#if enabled && !narrow}
  <div class="force-curve-panel" data-testid="force-curve-panel">
    <canvas bind:this={canvasEl} aria-label="Force curve, latest stroke in blue with the previous four fading grey"></canvas>
  </div>
{/if}

<style>
  .force-curve-panel {
    position: relative;
    width: 240px;
    height: 80px;
    background: rgba(8, 14, 20, 0.55);
    border: 1px solid rgba(127, 212, 255, 0.3);
    border-radius: 6px;
    padding: 4px;
    box-sizing: border-box;
  }
  .force-curve-panel canvas {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
