<!--
  RouteMap — the 2D canvas route preview (#542 P1, port of RouteMap.tsx).

  A pure `<canvas>` renderer (not MapLibre): it projects the route's
  coordinates to metres (`latLngToMeters`), fits them to the canvas
  (`createRouteMapTransform`) and draws the bank, the water corridor, the
  route line (optionally split into a completed/remaining segment at
  `progressPercent`), the start/end/current markers and a distance scale. The
  Row screen passes just `route`; `highlightMode` / `progressPercent` are used
  by the workout activity-map overlay in a later slice. DOM, class names and
  the drawing are kept verbatim so the specs that assert around the map keep
  passing; the pre-#542 memo becomes `$derived` and the draw/resize effects become
  `$effect`s.

  #738: the drawing lives in `routeMapDraw.ts`. With no tile source (by
  design: the demo and guests need no external map data) it draws a vector
  map: bank, blue water corridor, route, labelled start/finish, distance ticks
  and a scale bar.
-->
<script lang="ts">
  import { latLngToMeters } from '../utils/geoUtils';
  import { drawRouteMap, progressAlong, type RouteMapDot } from './routeMapDraw';
  import type { WaterRoute } from '../types/index';
  import type { NamedPlace } from '../scenery/namedPlaces';
  import { directedRoute, type Direction } from '../domain/directedRoute';
  import { headingUpView } from './routeHeadingUp';
  import './RouteMap.css';

  interface Props {
    route: WaterRoute;
    highlightMode?: boolean;
    /** 0-100, percentage of route completed. */
    progressPercent?: number;
    /** #1146 FR6 — named bridges and rowing clubs to label. */
    places?: readonly NamedPlace[];
    /** #1420 (RR-22) FR4 — a dot per live rower. */
    others?: readonly RouteMapDot[];
    /** #1476 FR2 — the way the route is rowed: reverse swaps Start/Finish and grows progress from the reverse start. */
    direction?: Direction;
    /**
     * #1476 D1 — turn the map so the way of travel points up. Off everywhere
     * since 21 Dec 2026: The maintainer wants the row map north-up so the route keeps
     * its real orientation.
     */
    headingUp?: boolean;
  }

  let { route, highlightMode, progressPercent, places = [], others = [], direction = 'forward', headingUp = false }: Props = $props();

  let canvas = $state<HTMLCanvasElement | undefined>(undefined);
  // Rendered canvas size, kept in state so the draw effect re-runs on resize.
  let canvasSize = $state({ width: 0, height: 0 });
  // #738: the labels the last draw put on the canvas, for the offline-map spec.
  let drawnLabels = $state<string[]>([]);

  // Convert lat/lng coordinates to planar metre positions + bounds.
  const projection = $derived.by(() => {
    if (!route || !route.coordinates || route.coordinates.length === 0) {
      return {
        points: [] as { x: number; y: number }[],
        bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 },
        landLegs: [] as { from: { x: number; y: number }; to: { x: number; y: number } }[],
        placePoints: [] as { x: number; y: number; name: string }[],
      };
    }

    // #1476 FR1 — the route in rowing order.
    const rowed = directedRoute({ coordinates: route.coordinates, landCrossings: route.landCrossings }, direction);
    const originLat = rowed.coordinates[0]!.lat;
    const originLng = rowed.coordinates[0]!.lng;

    const meterPoints = rowed.coordinates.map((c) => {
      const p = latLngToMeters(c.lat, c.lng, originLat, originLng);
      return { x: p.x, y: p.y };
    });

    let minX = Infinity,
      maxX = -Infinity;
    let minY = Infinity,
      maxY = -Infinity;

    for (const point of meterPoints) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }

    const width = maxX - minX;
    const height = maxY - minY;

    // #752 FR2: legs over land, in the same metre frame as the route.
    const toMetres = (c: { lat: number; lng: number }) => latLngToMeters(c.lat, c.lng, originLat, originLng);
    const landLegs = (rowed.landCrossings ?? []).map((crossing) => ({
      from: toMetres(crossing.from),
      to: toMetres(crossing.to),
    }));

    const placePoints = places.map((p) => ({ ...toMetres(p), name: p.name }));

    return { points: meterPoints, bounds: { minX, maxX, minY, maxY, width, height }, landLegs, placePoints };
  });

  // #1476 FR6 — the rowed start and the rower's marker as lat,lng, so a
  // spec can check both sit at the reverse start without reading pixels.
  const latLng = (c: { lat: number; lng: number } | undefined) => (c ? `${c.lat.toFixed(5)},${c.lng.toFixed(5)}` : null);
  const ends = $derived.by(() => {
    const coords = route?.coordinates ?? [];
    if (coords.length < 2) return { start: null, marker: null };
    const rowed = directedRoute({ coordinates: coords, landCrossings: route.landCrossings }, direction).coordinates;
    const along = progressAlong(progressPercent, projection.points);
    const a = along ? rowed[along.index - 1] : undefined;
    const b = along ? rowed[along.index] : undefined;
    const marker = along && a && b ? { lat: a.lat + (b.lat - a.lat) * along.t, lng: a.lng + (b.lng - a.lng) * along.t } : undefined;
    return { start: latLng(rowed[0]), marker: latLng(marker) };
  });

  // #1476 D1 — heading-up: everything turns about the route's centre so the
  // way of travel at the rower points up, on a square that fits any angle.
  const view = $derived.by(() => {
    const p = projection;
    if (!headingUp || p.points.length < 2) return p;
    const turn = headingUpView(p.points, (progressPercent ?? 0) / 100);
    return {
      points: p.points.map(turn.rotate),
      bounds: turn.bounds,
      landLegs: p.landLegs.map((l) => ({ from: turn.rotate(l.from), to: turn.rotate(l.to) })),
      placePoints: p.placePoints.map((q) => ({ ...turn.rotate(q), name: q.name })),
    };
  });

  // Draw the route on canvas.
  $effect(() => {
    const el = canvas;
    const { points, bounds, landLegs, placePoints } = view;
    // Track these so the draw re-runs when they change.
    void canvasSize;
    const progress = progressPercent;
    const highlight = highlightMode;
    const dots = others;

    if (!el || points.length < 2) return;

    const ctx = el.getContext('2d');
    if (!ctx) return;

    // Get actual canvas dimensions.
    const rect = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    // Set canvas size with device pixel ratio for crisp rendering.
    el.width = rect.width * dpr;
    el.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    drawnLabels = drawRouteMap(ctx, {
      points,
      bounds,
      width: rect.width,
      height: rect.height,
      progressPercent: progress,
      highlightMode: highlight,
      landLegs,
      places: placePoints,
      others: dots,
    });
  });

  /**
   * Track the canvas's rendered size.
   *
   * A ResizeObserver reports the real element size and feeds the draw effect
   * through `canvasSize`, so it also catches container-only changes that a
   * window listener never sees (issue #195).
   */
  $effect(() => {
    const el = canvas;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (
        Math.abs(canvasSize.width - width) < 1 &&
        Math.abs(canvasSize.height - height) < 1
      ) {
        return;
      }
      canvasSize = { width, height };
    });
    observer.observe(el);
    return () => observer.disconnect();
  });
</script>

<div class={`route-map-container ${highlightMode ? 'highlight-mode' : ''}`}>
  <div class="route-map" data-labels={drawnLabels.join('|')} data-direction={direction} data-heading-up={headingUp ? 'true' : null} data-start={ends.start} data-marker={ends.marker}>
    <canvas bind:this={canvas} style="width: 100%; height: 100%;"></canvas>
  </div>
</div>
