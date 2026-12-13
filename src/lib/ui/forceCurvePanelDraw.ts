/**
 * Draw the live force-curve HUD panel (#1137 FR2).
 *
 * Pure canvas-2D painter, so the UI component is a shell that owns the
 * `<canvas>` element and the rolling 4-stroke buffer. Keeping the draw step
 * out of the Svelte component lets unit tests exercise it against a plain
 * mock 2D context — no jsdom canvas quirks.
 */

export interface ForceCurvePanelOptions {
  /** Current stroke, drawn in the foreground accent colour. */
  readonly current: readonly number[];
  /** Up to 4 previous strokes, drawn fading grey (newest brightest). */
  readonly previous: readonly (readonly number[])[];
  /** Canvas CSS size (device pixels handled by the caller). */
  readonly width: number;
  readonly height: number;
  /** Peak force the Y axis caps at; defaults to the max over current+previous. */
  readonly yMaxNewtons?: number;
}

/** Path style for one trail stroke. 0 is oldest, 1 is newest. */
export function trailStyle(trailIndex: number, trailLength: number): { stroke: string; width: number } {
  if (trailLength <= 0) return { stroke: 'rgba(255,255,255,0.0)', width: 1 };
  const t = (trailIndex + 1) / trailLength; // 0..1
  const alpha = 0.15 + 0.35 * t;
  return { stroke: `rgba(255,255,255,${alpha.toFixed(3)})`, width: 1 };
}

/** Project a curve onto a canvas rectangle, origin at bottom-left. */
export function curveToPolyline(
  curve: readonly number[],
  width: number,
  height: number,
  yMax: number,
): Array<{ x: number; y: number }> {
  if (curve.length === 0 || yMax <= 0 || width <= 0 || height <= 0) return [];
  if (curve.length === 1) {
    return [{ x: 0, y: height - ((curve[0] ?? 0) / yMax) * height }];
  }
  const out: Array<{ x: number; y: number }> = new Array(curve.length);
  for (let i = 0; i < curve.length; i++) {
    const t = i / (curve.length - 1);
    const sample = curve[i] ?? 0;
    const y = height - Math.max(0, Math.min(1, sample / yMax)) * height;
    out[i] = { x: t * width, y };
  }
  return out;
}

/** Decide the Y-axis cap. Uses the max of all visible samples, floor 1 N. */
export function yAxisCap(opts: ForceCurvePanelOptions): number {
  if (opts.yMaxNewtons !== undefined && opts.yMaxNewtons > 0) return opts.yMaxNewtons;
  let max = 1;
  for (const s of opts.current) if (s > max) max = s;
  for (const trail of opts.previous) for (const s of trail) if (s > max) max = s;
  return max;
}

export interface Panel2DContext {
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
}

export function drawForceCurvePanel(ctx: Panel2DContext, opts: ForceCurvePanelOptions): void {
  const { width, height, current, previous } = opts;
  ctx.clearRect(0, 0, width, height);
  const yMax = yAxisCap(opts);
  for (let i = 0; i < previous.length; i++) {
    const trail = previous[i];
    if (!trail) continue;
    const style = trailStyle(i, previous.length);
    strokePolyline(ctx, curveToPolyline(trail, width, height, yMax), style.stroke, style.width);
  }
  strokePolyline(ctx, curveToPolyline(current, width, height, yMax), '#7fd4ff', 2);
}

function strokePolyline(
  ctx: Panel2DContext,
  points: ReadonlyArray<{ x: number; y: number }>,
  stroke: string,
  lineWidth: number,
): void {
  if (points.length === 0) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  const first = points[0];
  if (!first) return;
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p) ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
}
