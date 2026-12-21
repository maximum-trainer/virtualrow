/**
 * Drawing for the 2D route map (#738).
 *
 * The Row-screen preview and the in-ride minimap (`RouteMap.svelte`) have no
 * tile source, by design: the demo route and guests must work with no external
 * map data. They used to draw the route over a flat green rectangle (plus 200
 * random dots, redrawn differently on every resize). They now draw a vector
 * map from data already in memory: the bank in green, the water corridor
 * along the route in blue, the route line, start/finish markers with labels,
 * distance ticks along the course, and a scale bar.
 *
 * Kept free of Svelte so the drawing can be asserted against a recording
 * context.
 */

import { createRouteMapTransform, type RouteMetreBounds } from '../utils/routeMapProjection';
import { directedFraction, type Direction } from '../domain/directedRoute';

export interface MetrePoint {
  x: number;
  y: number;
}

export interface RouteMapDrawInput {
  points: readonly MetrePoint[];
  bounds: RouteMetreBounds;
  width: number;
  height: number;
  /** 0-100; splits the line into completed/remaining when > 0. */
  progressPercent?: number;
  /** The in-ride minimap: small, no scale bar, no tick numbers. */
  highlightMode?: boolean;
  /** #752 FR2: legs whose straight line crosses land, drawn dashed. */
  landLegs?: readonly { from: MetrePoint; to: MetrePoint }[];
  /** #1146 FR6: the route's named bridges and rowing clubs, labelled where they are. */
  places?: readonly (MetrePoint & { name: string })[];
  /** #1420 (RR-22) FR4 — a dot per live rower, in their boat's colour. */
  others?: readonly RouteMapDot[];
}

/** #1420 FR4 — one live rower on the map: how far along the route (0..1), their colour, greyed when stale. */
export interface RouteMapDot {
  readonly fraction: number;
  readonly colour: string;
  readonly stale: boolean;
}

/** #1420 FR4 — the map's dots for the "On this route" rows. */
export const liveRowerDots = (
  rows: readonly { readonly playerId: string; readonly routeM: number; readonly stale: boolean }[],
  colours: ReadonlyMap<string, string>,
  routeLengthM: number,
  /** #1476 FR5 — the map is drawn in my rowing order; route positions are canonical. */
  direction: Direction = 'forward',
): RouteMapDot[] =>
  routeLengthM > 0
    ? rows.map((r) => ({
        fraction: directedFraction(Math.max(0, Math.min(1, r.routeM / routeLengthM)), direction),
        colour: colours.get(r.playerId) ?? '#94a3b8',
        stale: r.stale,
      }))
    : [];

export const ROUTE_MAP_COLOURS = {
  bank: '#5a7d5a',
  bankEdge: '#4a6a4a',
  water: '#4f97c9',
  waterEdge: '#3a7fb0',
  route: '#1e3a8a',
  completed: '#ef4444',
  remaining: '#22c55e',
  start: '#22c55e',
  finish: '#ef4444',
  tickEdge: '#1f2937',
  label: '#ffffff',
  labelHalo: 'rgba(17, 24, 39, 0.85)',
  landCrossing: '#f59e0b',
} as const;

/** Nominal river width drawn under the route, in metres. */
export const WATER_CORRIDOR_M = 40;
const WATER_MIN_PX = 10;
const WATER_MAX_PX = 36;

/**
 * Width in pixels of the water corridor at a given pixels-per-metre scale.
 * At least 3% of the canvas's short side (and 10 px), so a long river on the
 * large preview still reads as water rather than a thin outline.
 */
export const waterCorridorPx = (scale: number, canvasShortSide = 0): number =>
  Math.min(WATER_MAX_PX, Math.max(WATER_MIN_PX, canvasShortSide * 0.03, WATER_CORRIDOR_M * scale));

/** Tick spacing in metres: 1 km, widened so a long route has at most 40 ticks. */
export const tickStepMetres = (lengthM: number): number => {
  for (const step of [1000, 2000, 5000, 10000, 20000, 50000]) {
    if (lengthM / step <= 40) return step;
  }
  return 100000;
};

export interface DistanceTick {
  x: number;
  y: number;
  /** Distance from the start, in km. */
  km: number;
}

/**
 * Points every `stepM` metres along the polyline, measured from the start.
 * The start (0 km) and anything at or past the end are left out: those are
 * the start and finish markers.
 */
export const distanceTicks = (points: readonly MetrePoint[], stepM: number): DistanceTick[] => {
  const ticks: DistanceTick[] = [];
  if (points.length < 2 || !(stepM > 0)) return ticks;
  let travelled = 0;
  let next = stepM;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = Math.hypot(b!.x - a!.x, b!.y - a!.y);
    if (seg <= 0) continue;
    while (travelled + seg > next) {
      const t = (next - travelled) / seg;
      ticks.push({ x: a!.x + (b!.x - a!.x) * t, y: a!.y + (b!.y - a!.y) * t, km: next / 1000 });
      next += stepM;
    }
    travelled += seg;
  }
  return ticks;
};

export const polylineLength = (points: readonly MetrePoint[]): number => {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  }
  return total;
};

/** Start and finish closer than this many pixels share one label. */
const SHARED_LABEL_PX = 24;

const formatKm = (km: number) => (Number.isInteger(km) ? `${km}` : km.toFixed(1));

const tracePath = (
  ctx: CanvasRenderingContext2D,
  pts: readonly { x: number; y: number }[],
  from = 0,
  to = pts.length - 1,
) => {
  ctx.beginPath();
  ctx.moveTo(pts[from]!.x, pts[from]!.y);
  for (let i = from + 1; i <= to; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
};

const strokeLine = (ctx: CanvasRenderingContext2D, colour: string, width: number) => {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
};

const haloText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
) => {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = ROUTE_MAP_COLOURS.labelHalo;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ROUTE_MAP_COLOURS.label;
  ctx.fillText(text, x, y);
};

/** A label's box on the canvas, centred on x with its baseline at y. */
export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Rough text width: canvas measureText is not reliable before fonts load, and this keeps tests deterministic. */
export const estimateLabelWidth = (text: string, fontPx: number): number => text.length * fontPx * 0.56;

const overlaps = (a: LabelBox, b: LabelBox, gap: number): boolean =>
  Math.abs(a.x - b.x) * 2 < a.width + b.width + gap * 2 && Math.abs(a.y - b.y) * 2 < a.height + b.height + gap * 2;

/**
 * #1144 — which candidate labels fit: in order, a label is kept only if its box
 * clears every label already kept (and the `taken` boxes, e.g. Start/Finish)
 * and stays on the canvas. The rest still get their dot, just no text.
 */
export const fitLabels = (
  candidates: readonly LabelBox[],
  taken: readonly LabelBox[],
  canvas: { width: number; height: number },
  gap = 2,
): boolean[] => {
  const kept: LabelBox[] = [...taken];
  return candidates.map((c) => {
    const inside = c.x - c.width / 2 >= 0 && c.x + c.width / 2 <= canvas.width && c.y - c.height >= 0 && c.y <= canvas.height;
    if (!inside || kept.some((k) => overlaps(c, k, gap))) return false;
    kept.push(c);
    return true;
  });
};

const marker = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
};

/** A point a fraction of the way along a line, by distance. */
export interface PointAlong {
  /** The segment it lies on ends at `points[index]` (1..length-1). */
  readonly index: number;
  /** How far along that segment, 0..1. */
  readonly t: number;
  readonly point: { readonly x: number; readonly y: number };
}

/**
 * The point `fraction` (0..1) of the way along `points` by distance, so the
 * rower's marker sits at the metres rowed however the vertices are spaced.
 * #1476 FR6: `RouteMap` reads the same segment and `t` for its lat,lng.
 */
export const pointAlong = (points: readonly MetrePoint[], fraction: number): PointAlong => {
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    lens.push(d);
    total += d;
  }
  const target = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0)) * total;
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = lens[i - 1]!;
    if (walked + d >= target || i === points.length - 1) {
      const t = d > 0 ? Math.max(0, Math.min(1, (target - walked) / d)) : 0;
      const a = points[i - 1]!;
      const b = points[i]!;
      return { index: i, t, point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } };
    }
    walked += d;
  }
  return { index: 1, t: 0, point: points[0] ?? { x: 0, y: 0 } };
};

/** The rower's place on the line for `progress` (0-100), or null before any progress. */
export const progressAlong = (progress: number | undefined, points: readonly MetrePoint[]): PointAlong | null =>
  progress !== undefined && progress > 0 && points.length > 1 ? pointAlong(points, progress / 100) : null;

/**
 * Draw the whole map. Returns the text labels drawn (start/finish), so the
 * component can expose them to tests; a route with < 2 points draws nothing.
 */
export const drawRouteMap = (ctx: CanvasRenderingContext2D, input: RouteMapDrawInput): string[] => {
  const { points, bounds, width, height, progressPercent: progress, highlightMode } = input;
  if (points.length < 2) return [];

  const { toCanvas, scale, padding } = createRouteMapTransform(bounds, { width, height });
  const px = points.map((p) => toCanvas(p.x, p.y));
  const last = px.length - 1;

  ctx.clearRect(0, 0, width, height);

  // Bank.
  const bank = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.max(width, height));
  bank.addColorStop(0, '#6b8e6b');
  bank.addColorStop(0.5, ROUTE_MAP_COLOURS.bank);
  bank.addColorStop(1, ROUTE_MAP_COLOURS.bankEdge);
  ctx.fillStyle = bank;
  ctx.fillRect(0, 0, width, height);

  // Water corridor: an edge stroke, then the water on top of it.
  const water = waterCorridorPx(scale, Math.min(width, height));
  tracePath(ctx, px);
  strokeLine(ctx, ROUTE_MAP_COLOURS.waterEdge, water + 3);
  tracePath(ctx, px);
  strokeLine(ctx, ROUTE_MAP_COLOURS.water, water);

  // Route line, split at the rower's progress when there is any.
  const along = progressAlong(progress, points);
  const here = along ? toCanvas(along.point.x, along.point.y) : null;
  if (along && here) {
    tracePath(ctx, [...px.slice(0, along.index), here]);
    strokeLine(ctx, ROUTE_MAP_COLOURS.completed, 4);
    if (along.index < last || along.t < 1) {
      tracePath(ctx, [here, ...px.slice(along.index)]);
      strokeLine(ctx, ROUTE_MAP_COLOURS.remaining, 4);
    }
  } else {
    tracePath(ctx, px);
    strokeLine(ctx, ROUTE_MAP_COLOURS.route, 3);
  }

  // #752 FR2: legs over land, dashed over the route line.
  if (input.landLegs?.length) {
    ctx.setLineDash([6, 5]);
    for (const leg of input.landLegs) {
      tracePath(ctx, [toCanvas(leg.from.x, leg.from.y), toCanvas(leg.to.x, leg.to.y)]);
      strokeLine(ctx, ROUTE_MAP_COLOURS.landCrossing, 3);
    }
    ctx.setLineDash([]);
  }

  // Distance ticks.
  const ticks = distanceTicks(points, tickStepMetres(polylineLength(points)));
  for (const tick of ticks) {
    const p = toCanvas(tick.x, tick.y);
    ctx.beginPath();
    ctx.arc(p.x, p.y, highlightMode ? 2 : 3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = ROUTE_MAP_COLOURS.tickEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    if (!highlightMode) haloText(ctx, `${formatKm(tick.km)} km`, p.x, p.y - 7, '10px sans-serif');
  }

  // Start and finish.
  const start = px[0];
  const end = px[last];
  marker(ctx, end!.x, end!.y, 8, ROUTE_MAP_COLOURS.finish);
  marker(ctx, start!.x, start!.y, 8, ROUTE_MAP_COLOURS.start);
  const labelFont = highlightMode ? 'bold 10px sans-serif' : 'bold 12px sans-serif';
  const labels: string[] = [];
  if (Math.hypot(end!.x - start!.x, end!.y - start!.y) < SHARED_LABEL_PX) {
    haloText(ctx, 'Start / Finish', start!.x, start!.y - 12, labelFont);
    labels.push('Start / Finish');
  } else {
    haloText(ctx, 'Start', start!.x, start!.y - 12, labelFont);
    haloText(ctx, 'Finish', end!.x, end!.y - 12, labelFont);
    labels.push('Start', 'Finish');
  }

  // #1146 FR6 — the named bridges and clubs: a small dot and the name.
  // #1144 — names that would collide with one already drawn (or with
  // Start/Finish) are left off, so a dense stretch stays readable on a phone.
  const placeFontPx = highlightMode ? 9 : 11;
  const labelFontPx = highlightMode ? 10 : 12;
  const endBox = (text: string, x: number, y: number): LabelBox => ({ x, y: y - 12, width: estimateLabelWidth(text, labelFontPx), height: labelFontPx });
  const taken: LabelBox[] = labels.length === 1
    ? [endBox(labels[0]!, start!.x, start!.y)]
    : [endBox('Start', start!.x, start!.y), endBox('Finish', end!.x, end!.y)];
  const placeList = (input.places ?? []).map((place) => ({ place, p: toCanvas(place.x, place.y) }));
  const fits = fitLabels(
    placeList.map(({ place, p }) => ({
      x: p.x,
      y: p.y + (highlightMode ? 11 : 14),
      width: estimateLabelWidth(place.name, placeFontPx),
      height: placeFontPx,
    })),
    taken,
    { width, height },
  );
  placeList.forEach(({ place, p }, i) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, highlightMode ? 2.5 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    if (!fits[i]) return;
    haloText(ctx, place.name, p.x, p.y + (highlightMode ? 11 : 14), `${placeFontPx}px sans-serif`);
    labels.push(place.name);
  });

  // #1420 (RR-22) FR4 — the other rowers on the route, under my own marker.
  for (const dot of input.others ?? []) {
    const at = pointAlong(points, dot.fraction).point;
    const p = toCanvas(at.x, at.y);
    ctx.globalAlpha = dot.stale ? 0.4 : 1;
    marker(ctx, p.x, p.y, highlightMode ? 5 : 6, dot.colour);
    ctx.globalAlpha = 1;
  }

  // The rower's position.
  if (here) {
    marker(ctx, here.x, here.y, 10, '#fbbf24');
    ctx.beginPath();
    ctx.arc(here.x, here.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
  }

  // Scale bar.
  // #1006 item 2 — snap the scale bar to a nice round distance (1 m, 2 m, 5 m,
  // 10 m, 20 m, 50 m, 100 m, …, 1 km, 2 km, 5 km, …) rather than fixing the
  // bar at 100 px and labelling it with whatever metres that happens to be
  // (which read as "757 m" on the Charles demo). The bar width is derived
  // from the chosen distance, so the label always falls on a round number.
  if (!highlightMode) {
    const targetBarPx = 100;
    const metres = niceScaleMetres(targetBarPx / scale);
    const barWidth = metres * scale;
    const x = width - padding - barWidth;
    const y = height - 20;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fillRect(x - 10, y - 20, barWidth + 20, 30);
    ctx.strokeStyle = '#374151';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + barWidth, y);
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y + 5);
    ctx.moveTo(x + barWidth, y - 5);
    ctx.lineTo(x + barWidth, y + 5);
    ctx.stroke();
    ctx.fillStyle = '#374151';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(formatScaleBarMetres(metres), x + barWidth / 2, y - 8);
  }
  return labels;
};

/**
 * Snap a raw metre value (what a fixed-width bar would represent) down to the
 * nearest 1-2-5 step, so the scale bar always labels a round distance
 * (1 m, 2 m, 5 m, 10 m, 20 m, 50 m, 100 m, 200 m, 500 m, 1 km, 2 km, …).
 */
export const niceScaleMetres = (metres: number): number => {
  if (!Number.isFinite(metres) || metres <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(metres)));
  const mant = metres / pow;
  // Snap to the nearest 1-2-5 step by midpoint between adjacent steps.
  // Midpoints: 1 ↔ 2 at 1.5, 2 ↔ 5 at 3.5, 5 ↔ 10 at 7.5.
  const step = mant >= 7.5 ? 10 : mant >= 3.5 ? 5 : mant >= 1.5 ? 2 : 1;
  return step * pow;
};

const formatScaleBarMetres = (metres: number): string =>
  metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
