<!--
  RouteOverviewMap — map-primary Routes-screen overview (#505, ported to Svelte
  for #542 P1). Lazy-loads MapLibre; when the module or its init fails (jsdom,
  no WebGL, blocked tile host) it falls back to an SVG world sketch of the pins
  so the surface stays usable (NFR1 of #505). Clustering (D4), the modal detail
  overlay (D8) and the OSM-tile backdrop (D3) are handled here and in sibling
  components. DOM, class names, data-testids and copy are kept verbatim so the
  Playwright selectors keep resolving.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { isOutlineFailure, overviewBasemap } from './overviewBasemap';
  import {
    ROUTE_MAP_LAYERS,
    ROUTE_MAP_LAYER_LABELS,
    isTileLayerFailure,
    readStoredRouteMapLayer,
    routeMapCredits,
    routeMapStyle,
    writeStoredRouteMapLayer,
    type RouteMapLayer,
  } from '../utils/mapTileLayers';
  import type { WaterRoute, Coordinate } from '../types/index';
  import { routeCentroid } from '../utils/routeCentroid';
  import {
    clusterRoutePins,
    type ClusteredEntry,
    type RownativePreviewInput,
  } from '../utils/routePinClusters';
  import { overviewFit } from './routeOverviewFit';
  import type { MapView } from '../utils/routesInView';
  import {
    USER_ZOOM_EVENT_DATA,
    historyActionForMove,
    isUserMove,
    sameMapView,
    trackMapInput,
    type MapHistoryView,
  } from '../utils/mapViewHistory';
  import {
    chooserMembersForCluster,
    chooserMembersForPin,
    type ChooserMember,
  } from '../utils/routeChooserMembers';
  import { assetUrl } from '../utils/assetUrl';
  import RouteChooserPopup from './RouteChooserPopup.svelte';
  import './RouteOverviewMap.css';

  const FALLBACK_ZOOM = 2;

  interface PlacedPin {
    route: WaterRoute;
    centroid: Coordinate;
  }

  interface Props {
    routes: readonly WaterRoute[];
    selectedRouteId: string | null;
    dimmedRouteIds?: ReadonlySet<string>;
    onSelect: (route: WaterRoute) => void;
    /** #822 phase 1: bundled rownative courses the user hasn't imported yet. */
    rownativePreviews?: readonly RownativePreviewInput[];
    /** #822 D15: click handler for a rownative preview pin — import then select. */
    onRownativeSelect?: (preview: RownativePreviewInput) => void;
    /**
     * Fires with the live MapLibre bounds after every move; `userMoved` is false
     * for the opening fit. `null` when no live map is showing (SVG fallback).
     */
    onViewChange?: (view: MapView | null) => void;
    /**
     * #822 D6: draw the bundled Natural Earth outlines instead of OSM tiles, so a
     * guest fetches no map data. Offline (`navigator.onLine === false`) does too.
     */
    offlineBasemap?: boolean;
    /**
     * Back/forward on the map: the view the current browser-history entry holds
     * (null for an entry without one, which shows the opening fit). The map
     * moves there when it changes. Used together with `onHistoryStep`.
     */
    historyView?: MapHistoryView | null;
    /** A user zoom asks for a new history entry ('push'); a pan updates the current one ('replace'). */
    onHistoryStep?: (view: MapHistoryView, action: 'push' | 'replace') => void;
  }

  let {
    routes,
    selectedRouteId,
    dimmedRouteIds,
    onSelect,
    rownativePreviews = [],
    onRownativeSelect,
    onViewChange,
    offlineBasemap = false,
    historyView = null,
    onHistoryStep,
  }: Props = $props();

  // #1519 (UX-11) FR3 — outlines that cannot load hand over to the online tiles.
  let outlinesFailed = $state(false);
  const bundledBasemap = $derived(
    overviewBasemap({
      preferOutlines: offlineBasemap,
      online: typeof navigator === 'undefined' || navigator.onLine !== false,
      outlinesFailed,
    }) === 'outlines',
  );

  // #1598 FR1 — the tile layer the user picked (persisted), and FR6 — whether
  // an EOX layer failed this session, which drops the map back to OSM.
  let chosenLayer = $state<RouteMapLayer>(readStoredRouteMapLayer());
  let eoxFailed = $state(false);
  const activeLayer = $derived<RouteMapLayer>(eoxFailed ? 'map' : chosenLayer);
  const activeCredits = $derived(routeMapCredits(activeLayer));

  function chooseLayer(layer: RouteMapLayer) {
    chosenLayer = layer;
    eoxFailed = false;
    writeStoredRouteMapLayer(layer);
  }

  // The live map, so a layer change restyles it in place instead of rebuilding
  // it (which would lose the user's pan and zoom).
  let liveMap = $state.raw<{ setStyle: (style: unknown) => void } | null>(null);

  $effect(() => {
    const map = liveMap;
    const layer = activeLayer;
    if (map && !untrack(() => bundledBasemap)) map.setStyle(routeMapStyle(layer));
  });

  let chooser = $state<{ members: ChooserMember[]; lat: number; lng: number } | null>(null);

  function pickFromChooser(member: ChooserMember) {
    chooser = null;
    if (member.kind === 'route') onSelect(member.route);
    else onRownativeSelect?.(member.preview);
  }

  let canvasEl = $state<HTMLDivElement | undefined>(undefined);
  // Untracked holder for the live MapLibre instance (the pre-#542 scene's mapInstanceRef).
  let mapInstanceRef: {
    flyTo: (
      opts: { center: [number, number]; zoom: number; animate?: boolean },
      eventData?: Record<string, unknown>,
    ) => void;
    jumpTo: (opts: { center: [number, number]; zoom: number }) => void;
  } | null = null;
  // Back/forward: the view the map last settled on, the opening fit's view, and
  // a way to fit the opening view again (set while a live map is showing).
  let settledView: MapHistoryView | null = null;
  let openingView: MapHistoryView | null = null;
  let refitOpening: (() => void) | null = null;

  let mapReady = $state(false);
  let projection = $state<((c: Coordinate) => { x: number; y: number }) | null>(null);
  let containerSize = $state<{ w: number; h: number }>({ w: 0, h: 0 });
  // #505 Phase 2c (D4-b): the live viewport, read from MapLibre's `moveend`
  // event. In the SVG fallback this stays at the FALLBACK_ZOOM / world bbox.
  let viewport = $state<{ zoom: number; bbox: [number, number, number, number] }>({
    zoom: FALLBACK_ZOOM,
    bbox: [-180, -85, 180, 85],
  });

  const pins = $derived.by<PlacedPin[]>(() => {
    const out: PlacedPin[] = [];
    for (const r of routes) {
      const c = routeCentroid(r.coordinates);
      if (c) out.push({ route: r, centroid: c });
    }
    return out;
  });

  // #822 phase 1: rownative preview pins mapped into the same shape the
  // fallback-projection bbox walker reads, so a routes-free catalogue still
  // fits the world around the pins it does have.
  const previewPins = $derived.by<Array<{ lng: number; lat: number }>>(() =>
    rownativePreviews
      .filter(
        (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !routes.some((r) => r.id === p.id),
      )
      .map((p) => ({ lng: p.lng, lat: p.lat })),
  );

  // #505 Phase 2c (D4-b): cluster against the live viewport, so a user zooming
  // in on a cluster watches it break apart as its members pass the cluster
  // radius. In the SVG fallback the viewport stays at the overview defaults.
  const entries = $derived.by<ClusteredEntry[]>(() =>
    clusterRoutePins(routes, viewport.zoom, viewport.bbox, rownativePreviews),
  );

  // Track rendered size so the fallback SVG and the pin layer agree on pixels.
  $effect(() => {
    const el = canvasEl;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      containerSize = { w: rect.width, h: rect.height };
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  });

  // Try to initialise MapLibre; on any error (jsdom, no WebGL, module missing)
  // fall through to the SVG fallback. The module is imported dynamically so the
  // Routes screen bundle stays light (NFR3 of #505).
  $effect(() => {
    // Read the rune-tracked deps synchronously so the effect re-runs on pin changes.
    const currentPins = pins;
    const currentPreviews = previewPins;
    const useBundled = bundledBasemap;
    const el = canvasEl;

    let cancelled = false;
    let stopInput: (() => void) | null = null;
    let mapInstance: { remove: () => void } | null = null;
    const firstPoint = currentPins[0]?.centroid ?? currentPreviews[0];
    if (!el || !firstPoint) {
      mapReady = false;
      return;
    }

    (async () => {
      try {
        // #1519 (UX-11) FR2 — MapLibre 6 finds its worker next to its own
        // module, which the bundle moves; point it at the emitted worker file.
        const [maplibreModule, workerModule] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
        ]);
        const maplibre = maplibreModule as unknown as {
          setWorkerUrl: (url: string) => void;
          Map: new (opts: Record<string, unknown>) => {
            remove: () => void;
            setStyle: (style: unknown) => void;
            project: (lnglat: [number, number]) => { x: number; y: number };
            fitBounds: (
              bounds: [[number, number], [number, number]],
              opts?: Record<string, unknown>,
            ) => void;
            flyTo: (
              opts: { center: [number, number]; zoom: number; animate?: boolean },
              eventData?: Record<string, unknown>,
            ) => void;
            jumpTo: (opts: { center: [number, number]; zoom: number }) => void;
            on: (ev: string, cb: (event: unknown) => void) => void;
            off: (ev: string, cb: () => void) => void;
            getZoom: () => number;
            getCenter: () => { lng: number; lat: number };
            getBounds: () => {
              getWest: () => number;
              getSouth: () => number;
              getEast: () => number;
              getNorth: () => number;
            };
          };
        };

        maplibre.setWorkerUrl(workerModule.default);

        const style = useBundled
          ? {
              version: 8,
              sources: {
                world: { type: 'geojson', data: assetUrl('/assets/basemap/world-low.geojson') },
              },
              layers: [
                { id: 'sea', type: 'background', paint: { 'background-color': '#a9cfe0' } },
                { id: 'land', type: 'fill', source: 'world', paint: { 'fill-color': '#eef0e6' } },
                {
                  id: 'borders',
                  type: 'line',
                  source: 'world',
                  paint: { 'line-color': '#9aa49a', 'line-width': 0.6 },
                },
              ],
            }
          : routeMapStyle(untrack(() => activeLayer));

        const map = new maplibre.Map({
          container: el,
          style,
          attributionControl: false,
          center: [firstPoint.lng, firstPoint.lat],
          zoom: 2,
        });
        if (cancelled) {
          map.remove();
          return;
        }
        if (useBundled) {
          map.on('error', (event) => {
            if (isOutlineFailure(event, 'world') && navigator.onLine !== false) outlinesFailed = true;
          });
        } else {
          // #1598 FR6 — an EOX tile that cannot load hands the map to OSM.
          // Listening also keeps MapLibre from logging tile failures.
          map.on('error', (event) => {
            if (isTileLayerFailure(event)) eoxFailed = true;
          });
        }
        mapInstance = map;
        mapInstanceRef = map;

        // #738: a lone route fits to its own course; every fit is capped.
        const fit = overviewFit(currentPins, currentPreviews);
        // `openingFit` marks a move that shows the opening view, which is not
        // the user's (the first fit, and Back to the entry before any zoom).
        let openingFit = true;
        const fitOpening = () => {
          if (!fit) return;
          openingFit = true;
          map.fitBounds(fit.bounds, { padding: fit.padding, maxZoom: fit.maxZoom, animate: false });
        };
        // A rebuilt map, or Back into this page, keeps the view its history entry holds.
        const startView = untrack(() => historyView);
        if (startView) {
          openingFit = false;
          map.jumpTo({ center: [startView.lng, startView.lat], zoom: startView.zoom });
        } else {
          fitOpening();
        }
        refitOpening = fitOpening;

        mapReady = true;
        if (!useBundled) liveMap = map;
        projection = (c: Coordinate) => map.project([c.lng, c.lat]);

        settledView = null;
        openingView = null;
        let moveStartedByUser = false;
        const input = trackMapInput(el);
        stopInput = input.stop;
        const readViewport = (event?: unknown) => {
          const b = map.getBounds();
          viewport = {
            zoom: map.getZoom(),
            bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
          };
          const center = map.getCenter();
          const view: MapHistoryView = { lng: center.lng, lat: center.lat, zoom: viewport.zoom };
          // A wheel zoom ends on a timer, so its `moveend` carries no DOM event:
          // the gesture's start says whether the user began it.
          const byUser = isUserMove(event) || moveStartedByUser;
          moveStartedByUser = false;
          const action = historyActionForMove(settledView, view, byUser);
          settledView = view;
          if (openingFit && !startView) openingView = view;
          if (action !== 'none') onHistoryStep?.(view, action);
          onViewChange?.({ bbox: viewport.bbox, userMoved: !openingFit });
          openingFit = false;
        };
        readViewport();
        map.on('moveend', readViewport);
        map.on('movestart', (event) => {
          chooser = null;
          // MapLibre's wheel zoom starts with no DOM event: the input on the map says.
          moveStartedByUser = isUserMove(event) || input.byUser(performance.now());
        });
        // Playwright seam: put the map on a known spot without dragging it.
        (window as unknown as { __ROUTE_OVERVIEW_JUMP?: unknown }).__ROUTE_OVERVIEW_JUMP = (
          lng: number,
          lat: number,
          zoom: number,
        ) => map.jumpTo({ center: [lng, lat], zoom });
      } catch {
        mapReady = false;
      }
    })();

    return () => {
      cancelled = true;
      stopInput?.();
      mapInstance?.remove();
      mapInstance = null;
      mapInstanceRef = null;
      refitOpening = null;
      settledView = null;
      openingView = null;
      liveMap = null;
      mapReady = false;
      projection = null;
      chooser = null;
      delete (window as unknown as { __ROUTE_OVERVIEW_JUMP?: unknown }).__ROUTE_OVERVIEW_JUMP;
      onViewChange?.(null);
    };
  });

  // Back/forward: move the map to the view the current history entry holds. A
  // view the map already shows (the entry this map just pushed) is left alone.
  $effect(() => {
    const target = historyView;
    if (!mapReady || !onHistoryStep) return;
    untrack(() => {
      const map = mapInstanceRef;
      if (!map) return;
      if (target) {
        if (!sameMapView(target, settledView)) {
          map.jumpTo({ center: [target.lng, target.lat], zoom: target.zoom });
        }
      } else if (!sameMapView(openingView, settledView)) {
        refitOpening?.();
      }
    });
  });

  // Equirectangular projection for the fallback: a world sketch bounded by the
  // pin set (so a UK-only catalogue doesn't centre on the Atlantic).
  const fallbackProjection = $derived.by(() => {
    const totalPins = pins.length + previewPins.length;
    if (totalPins === 0 || containerSize.w === 0 || containerSize.h === 0) return null;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const p of pins) {
      if (p.centroid.lng < minLng) minLng = p.centroid.lng;
      if (p.centroid.lng > maxLng) maxLng = p.centroid.lng;
      if (p.centroid.lat < minLat) minLat = p.centroid.lat;
      if (p.centroid.lat > maxLat) maxLat = p.centroid.lat;
    }
    for (const p of previewPins) {
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    }
    const padLng = Math.max(0.5, (maxLng - minLng) * 0.2);
    const padLat = Math.max(0.5, (maxLat - minLat) * 0.2);
    minLng -= padLng;
    maxLng += padLng;
    minLat -= padLat;
    maxLat += padLat;
    const lngRange = maxLng - minLng || 1;
    const latRange = maxLat - minLat || 1;
    const w = containerSize.w;
    const h = containerSize.h;
    return (c: Coordinate) => ({
      x: ((c.lng - minLng) / lngRange) * w,
      y: ((maxLat - c.lat) / latRange) * h,
    });
  });

  const activeProjection = $derived(mapReady && projection ? projection : fallbackProjection);
</script>

<div
  class="route-overview-map"
  bind:this={canvasEl}
  data-testid="route-overview-map"
  data-map-zoom={mapReady ? viewport.zoom.toFixed(3) : undefined}
>
  {#if !mapReady}
    <svg
      class="route-overview-map__fallback"
      width={containerSize.w || 1}
      height={containerSize.h || 1}
      aria-hidden="true"
    >
      <rect width="100%" height="100%" fill="var(--surface-2, #0f1114)" />
    </svg>
  {/if}
  <div class="route-overview-map__pin-layer">
    {#each entries as entry (entry.kind === 'cluster'
      ? `cluster-${entry.id}`
      : entry.kind === 'pin-rownative'
        ? `rn-${entry.preview.id}`
        : entry.route.id)}
      {#if entry.kind === 'cluster'}
        {@const pos = activeProjection ? activeProjection({ lat: entry.lat, lng: entry.lng }) : null}
        <button
          type="button"
          class="route-overview-map__cluster"
          data-testid="route-cluster"
          data-cluster-count={entry.count}
          data-rownative-count={entry.rownativePreviewIds.length}
          style="left: {pos ? `${pos.x}px` : '50%'}; top: {pos ? `${pos.y}px` : '50%'};"
          aria-label={`${entry.count} routes near this location — zoom in to see them`}
          onclick={() => {
            const members = chooserMembersForCluster(entry, routes, rownativePreviews);
            if (members) {
              chooser = { members, lat: entry.lat, lng: entry.lng };
              return;
            }
            const map = mapInstanceRef;
            if (map) {
              // Tagged as the user's zoom, so it is a Back step.
              map.flyTo(
                {
                  center: [entry.lng, entry.lat],
                  zoom: Math.min(viewport.zoom + 2, 16),
                  animate: false,
                },
                { ...USER_ZOOM_EVENT_DATA },
              );
            }
          }}
        >
          {entry.count}
        </button>
      {:else if entry.kind === 'pin'}
        {@const centroid = { lat: entry.lat, lng: entry.lng }}
        {@const pos = activeProjection ? activeProjection(centroid) : null}
        {@const isSelected = entry.route.id === selectedRouteId}
        {@const isDimmed = dimmedRouteIds?.has(entry.route.id) ?? false}
        <button
          type="button"
          class="route-overview-map__pin"
          data-testid="route-pin"
          data-route-id={entry.route.id}
          data-selected={isSelected ? 'true' : 'false'}
          data-dimmed={isDimmed ? 'true' : 'false'}
          style="left: {pos ? `${pos.x}px` : '50%'}; top: {pos ? `${pos.y}px` : '50%'};"
          aria-label={`Select route ${entry.route.name}`}
          onclick={() => {
            const members = chooserMembersForPin(
              { kind: 'route', id: entry.route.id },
              routes,
              rownativePreviews,
            );
            if (members) chooser = { members, lat: entry.lat, lng: entry.lng };
            else onSelect(entry.route);
          }}
        >
          <svg width="18" height="22" viewBox="0 0 18 22">
            <path
              d="M9 0 C4 0 0 4 0 9 c0 7 9 13 9 13 s9-6 9-13 c0-5-4-9-9-9 z"
              fill={isSelected ? '#00b4ff' : '#e8e8e8'}
              stroke="#111"
              stroke-width="1"
            />
            <circle cx="9" cy="9" r="3" fill="#111" />
          </svg>
        </button>
      {:else}
        <!-- #822 phase 1: a rownative course the user hasn't imported yet. -->
        {@const centroid = { lat: entry.lat, lng: entry.lng }}
        {@const pos = activeProjection ? activeProjection(centroid) : null}
        {@const label =
          entry.preview.country && entry.preview.country !== 'Unknown'
            ? `${entry.preview.name ?? entry.preview.id} — ${entry.preview.country}`
            : (entry.preview.name ?? entry.preview.id)}
        <button
          type="button"
          class="route-overview-map__pin route-overview-map__pin--rownative"
          data-testid="route-pin-rownative"
          data-rownative-id={entry.preview.id}
          style="left: {pos ? `${pos.x}px` : '50%'}; top: {pos ? `${pos.y}px` : '50%'};"
          title={label}
          aria-label={`Import rownative course ${label}`}
          onclick={() => {
            const members = chooserMembersForPin(
              { kind: 'preview', id: entry.preview.id },
              routes,
              rownativePreviews,
            );
            if (members) chooser = { members, lat: entry.lat, lng: entry.lng };
            else onRownativeSelect?.(entry.preview);
          }}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5" fill="#38d26a" stroke="#0a3d1b" stroke-width="1.25" />
          </svg>
        </button>
      {/if}
    {/each}
    {#if chooser}
      {@const anchor = activeProjection ? activeProjection({ lat: chooser.lat, lng: chooser.lng }) : null}
      <RouteChooserPopup
        members={chooser.members}
        anchor={anchor ?? { x: containerSize.w / 2, y: containerSize.h / 2 }}
        {containerSize}
        onPick={pickFromChooser}
        onClose={() => (chooser = null)}
      />
    {/if}
  </div>
  {#if bundledBasemap && mapReady}
    <div class="route-overview-map__credit" data-testid="route-overview-credit">
      Map outlines: Natural Earth
    </div>
  {:else if pins.length > 0 && !bundledBasemap}
    <div
      class="route-overview-map__attribution"
      data-testid="route-overview-attribution"
      data-layer={activeLayer}
    >
      {#each activeCredits as credit, i (credit.href + credit.text)}
        {#if i > 0}<span aria-hidden="true"> · </span>{/if}
        <a href={credit.href} target="_blank" rel="noopener noreferrer">{credit.text}</a>
      {/each}
    </div>
  {/if}
  {#if !bundledBasemap}
    <div
      class="route-overview-map__layers"
      role="group"
      aria-label="Map layer"
      data-testid="route-map-layers"
      data-active-layer={activeLayer}
    >
      {#each ROUTE_MAP_LAYERS as layer (layer)}
        <button
          type="button"
          class="route-overview-map__layer"
          data-testid={`route-map-layer-${layer}`}
          aria-pressed={chosenLayer === layer ? 'true' : 'false'}
          onclick={() => chooseLayer(layer)}
        >
          {ROUTE_MAP_LAYER_LABELS[layer]}
        </button>
      {/each}
    </div>
  {/if}
</div>
