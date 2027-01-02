<!--
  Canvas3DHost — the ride-canvas seam host (#542 P1 / D10-c).

  Renders `.rower3d-canvas-container` and the `<canvas>` the engine draws into,
  and owns the lifecycle at the boundary between the UI-shell track (this
  component) and the engine track (`src/lib/renderer/`). Pass the engine's
  `attach` entrypoint as the `attach` prop and the host mounts it against the
  canvas; omit it and the host shows a bare canvas (no renderer, no three),
  which is what P1 ships until the engine lands (#550 D6-a). The engine never
  edits this file — it implements `attach` in its own package and the ride view
  passes it in.

  The DOM mirrors the pre-#542 `Rower3D` container: the `.rower3d-fallback-marker`
  and `.rower3d-gpu-backend` markers and the camera-view control are kept so
  the non-3D specs that assert around the canvas keep passing.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type {
    RideAttach,
    RideRenderer,
    RideFrame,
    RideGhostMarker,
    RideGhostLabel,
    RideRemoteLabel,
    RideRendererOptions,
    RideViewportInsets,
  } from './rideCanvas';
  import { CROSSFADE_MS } from './rideCanvas';
  import { labelExclusionsFor, observeLabelExclusions } from './hudInsets';
  import { keepLabelsClear } from '../renderer/plan/remoteRowerLabel';
  import { crashReporterService } from '../adapters/crashReporterService';
  import { setRowFrameSource } from './rowScreenshot';

  export type CanvasBackend = 'stub' | 'live' | 'unavailable';

  interface Props {
    /** The engine's `attach` entrypoint. Omitted in P1 → bare canvas. */
    attach?: RideAttach;
    /** Resolved performance tier (quality axis), passed through to the engine. */
    tier?: string;
    /**
     * #591-fu P2c: resolved "view distance" tier, passed through alongside
     * `tier` so the engine can gate LOD / sprout window independently. Omit
     * to default to `tier`.
     */
    distanceTier?: string;
    /** The selected route the ride draws, passed through to the engine. */
    route?: unknown;
    /** #690 — stable engine route id, passed to `placeFurniture` so hand-authored per-route extras appear. */
    routeId?: string;
    /** True under Playwright. */
    testMode?: boolean;
    /** Live row state the engine pulls each frame (#542 workout slice). */
    getFrame?: () => RideFrame;
    /**
     * Which crewed scull GLB to render (#232 / #443). The shell has already
     * resolved it from the signed-in profile + stored preference; omitted
     * values default to `male`, matching the engine's pre-seam behaviour.
     */
    crew?: 'male' | 'female';
    /**
     * #578 FR2 — initial per-athlete rower appearance palette (RGBA
     * tuples per slot). Omitted = engine default. The shell computes it
     * from `rowerAppearanceService` + `paletteFromPreference`. Live
     * changes come through `appearancePatch` below.
     */
    appearance?: unknown;
    /**
     * #578 FR5 — a key that bumps whenever the palette should change
     * mid-ride, carrying the new palette value. The host watches it and
     * calls `handle.setAppearance` so the Svelte picker doesn't need a
     * handle reference.
     */
    appearancePatch?: { palette: unknown } | undefined;
    /**
     * #733 VP-15 — CSS px the HUD covers along each canvas edge. Passed at
     * attach; a change goes through `handle.setViewportInsets`.
     */
    viewportInsets?: RideViewportInsets;
    /**
     * #730 VP-12 — the rower's resolved conditions (`dawn` | `midday` |
     * `golden` | `overcast` | `dusk`). Passed at attach; a later change
     * relights the running scene through `handle.setConditions`, no
     * reattach. Omitted = the engine default.
     */
    conditions?: string;
    /**
     * #1185 FR5 — resolved season ('spring' | 'summer' | 'autumn' | 'winter')
     * for this row. The shell resolves `auto` from today and the route's lat;
     * omitted = the engine default (summer).
     */
    season?: string;
    /**
     * #1146 FR1/FR5 — the rower's water state. Passed at attach; a later
     * change goes through `handle.setWaterState`. Omitted = Flat.
     */
    waterState?: string;
    /**
     * The immersive session the Start tap asked for, passed at attach.
     * Re-attaches pass the same promise; the engine's one-presenter rule
     * makes the newest attach the owner. Null = a flat row.
     */
    xrSession?: Promise<XRSession | null> | null;
    /** #893 FR3 — towards the real sun for this row; passed at attach. Omitted = each preset's own sun. */
    sun?: readonly [number, number, number];
    /** #542 AC11: notify the ride view when the backend state changes so it
     *  can swap in the "needs WebGPU" screen on 'unavailable'. */
    onBackend?: (backend: CanvasBackend) => void;
    /** #726 VP-08 FR1 — the current scene's load phases, as they settle. */
    onLoadPhase?: (phase: string, status: 'done' | 'failed' | 'streaming') => void;
    /** #1221 — a counted load phase's progress, as it moves. */
    onLoadCount?: (phase: string, done: number, total: number) => void;
    /** #803 — true while the page's loading screen covers the canvas. */
    loadingOverlayShown?: () => boolean;
    /** #1187 FR6 — the current scene's warm-up GPU cost, once, for the tier probe. */
    onWarmupCost?: RideRendererOptions['onWarmupCost'];
    /**
     * #748 FR3 — turn around through the finish basin instead of jumping
     * to the start. The ride session derives it from the loop target
     * (`RideSessionStore.turnAround`); passed at attach.
     */
    reversible?: boolean;
    /**
     * Rebuild the scene when `route` becomes a different object after the
     * first attach. The pre-#542 scene took enrichment as a prop, so OSM water
     * shape, shore widths and buildings re-dressed the course whenever they
     * arrived; this host attached once and never looked again, so a rower who
     * started before the Overpass answer (about 30 s on the live deploy) kept
     * the placeholder canal for the whole row. The boat does not jump: its
     * distance lives in the session and comes back through `getFrame`.
     * Off by default so a test-mode run still creates exactly one device.
     */
    rebuildOnRouteChange?: boolean;
    /**
     * Who the scene is built for (`rowerSceneKey`). Their build and look are in
     * the models, so a choice that arrives from another device mid-row takes a
     * new scene, where a colour goes through `appearancePatch`.
     */
    rebuildKey?: string;
    /** #1083 Phase 4 — published once per frame, if provided. */
    publishLocalPresence?: RideRendererOptions['publishLocalPresence'];
    /** #1083 Phase 4 — remote rowers pulled once per frame, if provided. */
    remoteRowersSource?: RideRendererOptions['remoteRowersSource'];
    /** #1410 (RR-13) — the race being rowed, read when the scene is built. */
    raceCourse?: RideRendererOptions['raceCourse'];
  }

  let {
    attach,
    tier,
    distanceTier,
    route,
    routeId,
    testMode = false,
    getFrame,
    crew,
    appearance,
    appearancePatch,
    viewportInsets,
    conditions,
    season,
    waterState,
    xrSession,
    sun,
    onBackend,
    onLoadPhase,
    onLoadCount,
    onWarmupCost,
    loadingOverlayShown,
    rebuildOnRouteChange = false,
    rebuildKey,
    reversible = false,
    publishLocalPresence,
    remoteRowersSource,
    raceCourse,
  }: Props = $props();

  let liveHandle = $state<RideRenderer | null>(null);
  // #1578 — the row's end-of-row screenshot is grabbed from this scene.
  $effect(() => {
    const handle = liveHandle;
    const grab = handle?.captureFrame;
    if (!handle || !grab) return;
    return setRowFrameSource(() => grab.call(handle));
  });
  // #578 FR5 — forward palette changes from the Svelte picker. $effect runs
  // on initial attach and on every `appearancePatch` change; the handle
  // getter is a no-op before the engine has returned.
  $effect(() => {
    const patch = appearancePatch;
    if (!patch || !liveHandle) return;
    liveHandle.setAppearance?.(patch.palette);
  });

  // #730 VP-12 FR1 — forward conditions changes the same way.
  $effect(() => {
    const next = conditions;
    if (!next || !liveHandle) return;
    liveHandle.setConditions?.(next);
  });

  // #1146 FR1/FR5 — forward water-state changes the same way.
  $effect(() => {
    const next = waterState;
    if (!next || !liveHandle) return;
    liveHandle.setWaterState?.(next);
  });

  // #733 VP-15 FR1 — forward the HUD's covered area as it changes.
  $effect(() => {
    const next = viewportInsets;
    if (!next || !liveHandle) return;
    liveHandle.setViewportInsets?.(next);
  });

  let container = $state<HTMLDivElement | undefined>(undefined);

  // #1524 (UX-16) FR1 — boat labels keep out of the caption, the demo
  // notice, the race standings and the minimap.
  function clearOfHud<T extends { readonly x: number; readonly y: number; readonly text: string }>(ls: readonly T[]): readonly T[] {
    if (!container || ls.length === 0) return ls;
    return keepLabelsClear(ls, labelExclusionsFor(container), container.clientHeight);
  }
  // #741 VP-21 FR5 — a scene rebuilt for late route data is attached to a
  // second canvas laid over the first and faded in over CROSSFADE_MS, while
  // the old scene keeps drawing; then the old one goes. Outside that half
  // second there is exactly one canvas, so the specs see the DOM they know.
  type Slot = { key: number; el?: HTMLCanvasElement; incoming: boolean; shown: boolean };
  let slots = $state<Slot[]>([{ key: 0, incoming: false, shown: true }]);
  let nextSlotKey = 1;
  const canvas = $derived(slots[0]?.el);
  // 'stub' until the engine attaches; 'live' once it does; 'unavailable' if the
  // engine declined (returned null).
  let backend = $state<CanvasBackend>('stub');
  // #728 VP-10 FR2 — the race ghost's marker, as the engine last placed it.
  let ghostMarker = $state<RideGhostMarker | null>(null);
  // #1191 FR6 — per-slot labels for every ghost within 150 m, drawn as
  // small chips over the canvas.
  let ghostLabels = $state<readonly RideGhostLabel[]>([]);
  let remoteLabels = $state<readonly RideRemoteLabel[]>([]);
  // #1582 — the engine's labels before they were moved clear of the HUD, so
  // a HUD box that mounts while the boats hold still moves them at once.
  let rawGhostLabels: readonly RideGhostLabel[] = [];
  let rawRemoteLabels: readonly RideRemoteLabel[] = [];
  $effect(() => {
    if (!container) return;
    return observeLabelExclusions(container, () => {
      ghostLabels = clearOfHud(rawGhostLabels);
      remoteLabels = clearOfHud(rawRemoteLabels);
    });
  });

  const setBackend = (next: CanvasBackend, reason?: string): void => {
    const changed = backend !== next;
    backend = next;
    if (changed) {
      onBackend?.(next);
      // #542 FR11 / AC11: one `renderer-unavailable` telemetry per attach
      // decline so the triage pipeline sees how often users hit this path.
      // The reporter's own dedupe window keeps a repeat visit quiet. Fire
      // and forget — the reporter never throws (NFR2).
      if (next === 'unavailable') {
        void crashReporterService.reportCrash({
          kind: 'renderer-unavailable',
          verdict: { crashed: true, reason: reason ?? 'engine-declined' },
        });
      }
    }
  };

  // One attach is "current" at a time. `generation` names it: a result that
  // comes back under an older number belongs to a scene that has since been
  // replaced or unmounted, and is disposed instead of adopted.
  let generation = 0;
  let mounted = false;
  let currentHandle: RideRenderer | null = null;
  let attachedRoute: unknown = undefined;
  let attachedKey: string | undefined = undefined;

  const startAttach = (
    routeForAttach: unknown,
    target: HTMLCanvasElement | undefined = canvas,
    adopt: (r: RideRenderer | null) => boolean = () => true,
  ): void => {
    if (!attach || !target) return;
    const mine = (generation += 1);
    attachedRoute = routeForAttach;
    attachedKey = rebuildKey;
    const run = attach;
    // Wrap in Promise.resolve(fn).then so a sync throw inside `attach` lands
    // in the catch path alongside a rejected promise, instead of escaping the
    // effect — AC11 wants the renderer-unavailable telemetry either way.
    Promise.resolve()
      .then(() =>
        run(target, {
          tier,
          distanceTier,
          route: routeForAttach,
          routeId,
          testMode,
          getFrame,
          crew,
          appearance,
          conditions,
          season,
          waterState,
          ...(xrSession ? { xrSession } : {}),
          sun,
          viewportInsets,
          reversible,
          onGhostMarker: (m: RideGhostMarker | null) => {
            if (mine === generation) ghostMarker = m;
          },
          onGhostLabels: (ls: readonly RideGhostLabel[]) => {
            if (mine !== generation) return;
            rawGhostLabels = ls;
            ghostLabels = clearOfHud(ls);
          },
          onRemoteLabels: (ls: readonly RideRemoteLabel[]) => {
            if (mine !== generation) return;
            rawRemoteLabels = ls;
            remoteLabels = clearOfHud(ls);
          },
          onLoadPhase: (phase: string, status: 'done' | 'failed' | 'streaming') => {
            if (mine === generation) onLoadPhase?.(phase, status);
          },
          onLoadCount: (phase: string, done: number, total: number) => {
            if (mine === generation) onLoadCount?.(phase, done, total);
          },
          ...(loadingOverlayShown ? { loadingOverlayShown } : {}),
          ...(onWarmupCost
            ? {
                onWarmupCost: (cost: { readonly p95Ms: number | null; readonly p50Ms?: number | null; readonly budgetMs: number; readonly source?: 'gpu' | 'frames' }) => {
                  if (mine === generation) onWarmupCost(cost);
                },
              }
            : {}),
          ...(publishLocalPresence ? { publishLocalPresence } : {}),
          ...(remoteRowersSource ? { remoteRowersSource } : {}),
          ...(raceCourse ? { raceCourse } : {}),
        }),
      )
      .then((r) => {
        if (mine !== generation) {
          r?.dispose();
          return;
        }
        if (!adopt(r)) return;
        currentHandle = r;
        liveHandle = r;
        setBackend(r ? 'live' : 'unavailable', r ? undefined : 'attach-returned-null');
      })
      .catch((err: unknown) => {
        if (mine !== generation) return;
        setBackend('unavailable', err instanceof Error ? err.message : 'attach-threw');
      });
  };

  const releaseCurrent = (): void => {
    ghostMarker = null;
    ghostLabels = [];
    remoteLabels = [];
    rawGhostLabels = [];
    rawRemoteLabels = [];
    currentHandle?.dispose();
    currentHandle = null;
    liveHandle = null;
  };

  onMount(() => {
    if (!attach || !canvas) return;
    mounted = true;
    startAttach(route);
    return () => {
      mounted = false;
      generation += 1;
      if (fadeTimer) clearTimeout(fadeTimer);
      fadeTimer = null;
      fadingOut?.dispose();
      fadingOut = null;
      releaseCurrent();
    };
  });

  // Late route data (enrichment landing, a tier change that re-plans the
  // scenery) or another rower: swap the scene for one built from it. Skipped once the engine
  // has declined — a new route does not make WebGPU appear, and asking again
  // would only request another adapter.
  $effect(() => {
    const next = route;
    const key = rebuildKey;
    const followsRoute = rebuildOnRouteChange;
    untrack(() => {
      if (!mounted || (key === attachedKey && (!followsRoute || next === attachedRoute))) return;
      if (backend === 'unavailable') return;
      // #753 FR5: a spec counts the rebuilds a late route causes.
      if (typeof window !== 'undefined') window.__ROWER3D_REBUILDS = (window.__ROWER3D_REBUILDS ?? 0) + 1;
      if (!currentHandle) {
        // Nothing on screen yet: build the newer scene in place, on a fresh
        // canvas element. An attach still in flight has configured the old
        // one's WebGPU context with its own device and may still be drawing
        // its warm-up; a second device on that context makes Chrome reject
        // every frame (#1658). The stale attach is disposed when it lands.
        releaseCurrent();
        slots = [{ key: nextSlotKey++, incoming: false, shown: true }];
        void tick().then(() => {
          if (mounted && next === route) startAttach(next);
        });
        return;
      }
      crossfadeTo(next);
    });
  });

  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  // The scene being faded out, disposed when the fade ends (or on unmount).
  let fadingOut: RideRenderer | null = null;

  /** #741 FR5 — build `next` on a canvas over the live one, then fade it in. */
  const crossfadeTo = (next: unknown): void => {
    // #1658 — always a fresh canvas: an incoming one whose attach is still
    // in flight already has that attach's device on its context.
    const incomingKey = nextSlotKey++;
    slots = [...slots.filter((s) => !s.incoming), { key: incomingKey, incoming: true, shown: false }];
    // The new canvas is in the DOM after this microtask's render.
    void tick().then(() => {
      const target = slots.find((s) => s.key === incomingKey)?.el;
      if (!mounted || !target) return;
      startAttach(next, target, (r) => {
        const incoming = slots.find((s) => s.key === incomingKey);
        if (!r || !incoming) {
          // Declined or gone: keep the scene on screen, drop the canvas.
          r?.dispose();
          slots = slots.filter((s) => s.key !== incomingKey);
          return false;
        }
        if (fadeTimer) clearTimeout(fadeTimer);
        fadingOut?.dispose();
        fadingOut = currentHandle;
        incoming.shown = true;
        fadeTimer = setTimeout(() => {
          fadeTimer = null;
          fadingOut?.dispose();
          fadingOut = null;
          slots = slots.filter((s) => s.key === incomingKey).map((s) => ({ ...s, incoming: false }));
        }, CROSSFADE_MS);
        return true;
      });
    });
  };
</script>

<div class="rower3d-canvas-container" bind:this={container}>
  <!-- Hidden markers: the specs read these without them being visible. -->
  <div class="rower3d-fallback-marker" data-loaded="true" style="display: none;"></div>
  <div class="rower3d-gpu-backend" data-backend={backend} style="display: none;"></div>

  {#each slots as slot (slot.key)}
    <canvas
      class="rower3d-canvas"
      class:rower3d-canvas-incoming={slot.incoming}
      class:rower3d-canvas-shown={slot.shown}
      style:--crossfade-ms="{CROSSFADE_MS}ms"
      bind:this={slot.el}
    ></canvas>
  {/each}

  {#if ghostMarker}
    <div
      class="ghost-marker"
      data-ahead={ghostMarker.ahead ? 'true' : 'false'}
      style="left: {ghostMarker.x}px; top: {ghostMarker.y}px;"
      aria-hidden="true"
    >
      Ghost {ghostMarker.meters} m
    </div>
  {/if}

  <!-- #1191 FR6 — one chip per near-enough ghost, in its slot hue. -->
  {#each ghostLabels as label (label.slot)}
    <div
      class="ghost-label"
      data-slot={label.slot}
      data-testid="ghost-label"
      style="left: {label.x}px; top: {label.y}px; --ghost-slot-color: {label.color};"
      aria-hidden="true"
    >
      {label.text}
    </div>
  {/each}

  <!-- #438 FR5 — a name chip per remote rower within ~200 m, fading with distance; #1419 FR4: nearest six, none overlapping. -->
  {#each remoteLabels as label (label.id)}
    <div
      class="remote-rower-label"
      data-testid="remote-rower-label"
      style="left: {label.x}px; top: {label.y}px; opacity: {label.opacity};{label.colour ? ` border: 2px solid ${label.colour};` : ''}"
      data-colour={label.colour ?? null}
      data-text={label.text}
      data-pinned={label.pinned ? 'true' : null}
      aria-hidden="true"
    >
      <!-- #1419 (RR-21) FR3 — the name, then the gap. -->
      <span class="remote-rower-label-name">{label.name}</span><span class="remote-rower-label-gap">{label.gap}</span>
    </div>
  {/each}

  {#if backend !== 'live'}
    <!-- P1 stub: the engine track replaces this with real frames. Kept out of
         the way of the UI chrome the specs assert on. -->
    <div class="rower3d-stub-placeholder" aria-hidden="true">
      {backend === 'unavailable' ? '3D view unavailable' : ''}
    </div>
  {/if}
</div>

<style>
  /* #741 FR5 — the rebuilt scene, over the live one until it has faded in. */
  .rower3d-canvas-incoming {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity var(--crossfade-ms) linear;
  }
  .rower3d-canvas-incoming.rower3d-canvas-shown {
    opacity: 1;
  }
</style>
