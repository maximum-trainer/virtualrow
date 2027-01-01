/**
 * The ride-canvas seam (#542 P1 / D10-c).
 *
 * This is the boundary where the UI-shell track and the engine track meet,
 * agreed with the engine track (#550). The shell owns the host component
 * (`Canvas3DHost.svelte`), which renders `.rower3d-canvas-container` and the
 * `<canvas>` inside it, and it owns this contract. The engine track implements
 * {@link RideAttach} in `src/lib/renderer/` and attaches to the canvas it is
 * handed; it imports these types from here and the shell never reaches into
 * `src/lib/renderer/`. The one seam import runs the other way: the ride view
 * imports the engine's single public `attach` entrypoint and passes it to the
 * host as the `attach` prop. Until the engine lands, the host runs a bare
 * canvas (no renderer, no three) and the non-3D specs drive the UI as before.
 *
 * Keep this framework-free: the engine imports the types without pulling in
 * any Svelte.
 */

/**
 * The live row state the engine pulls once per frame to place the boat and the
 * ghost (#542 workout slice). The shell computes it from the rower pipeline
 * (see `rideSession.svelte.ts`); the engine reads it each `requestAnimationFrame`
 * and publishes the `__ROWER3D_POS` / `__ROWER3D_GHOST_METERS` globals the
 * workout specs read. Framework-free so the engine imports it without Svelte.
 */
/**
 * The four camera views the rig cycles through on V (#328). Mirrors
 * `src/lib/renderer/engine/camera.ts`'s `CameraView` without a hard import so
 * the seam stays framework-free.
 */
export type RideCameraView = 'chase' | 'side' | 'bow' | 'stern' | 'high' | 'cockpit';

export interface RideFrame {
  /** Current split, seconds per 500 m, or null before the first stroke. */
  readonly paceSPer500: number | null;
  /** Metres rowed so far, or null before the first packet. */
  readonly distanceMeters: number | null;
  readonly cadence: number | null;
  /** The session is active and not paused — the boat and crew are moving. */
  readonly isPlaying: boolean;
  /** Hold the boat at progress 0 (the start countdown, #336). */
  readonly holdBoat: boolean;
  /** The boat has crossed the line — the blade foam bursts (#336). */
  readonly finished: boolean;
  /** The structured workout's speed factor, 1 for a free row. */
  readonly intensityFactor: number;
  /** The row's clock in seconds, used to place the ghost. */
  readonly elapsedSeconds: number;
  /** #1146 FR4 — a structured workout is running: the coach launch shows. */
  readonly structuredWorkout?: boolean;
  /**
   * What this row is rowed against (#338), or null when rowing alone. A plain
   * discriminated union (pace / recorded) from `lib/scene/ghost`.
   */
  readonly ghost: unknown;
  /**
   * #970 — ghost rowers from slots 1..N, each resolved to a `GhostSource`
   * the engine imports from `lib/scene/ghost`. Typed as `unknown`
   * here so the seam stays framework-free. Optional and backward-compat:
   * an engine that ignores it just draws slot 0.
   */
  readonly extraGhosts?: readonly unknown[];
  /**
   * Which camera view the rig uses this frame (#328, restored post-#542
   * cutover). Optional: the engine defaults to chase.
   */
  readonly view?: RideCameraView;
  /** #1609 — the rower's nudge to that view (distance multiplier, orbit degrees). Optional: today's framing. */
  readonly cameraNudge?: { readonly distance: number; readonly orbitDeg: number } | undefined;
  /**
   * The route is being looped (#647). When true, boat placement wraps
   * `distanceMeters` modulo the route length instead of clamping at the finish;
   * optional and defaults to false so the engine's today-behaviour is kept.
   */
  readonly loop?: boolean;
  /**
   * #955 D8 — starting direction along the route's canonical coordinate
   * order. +1 forward, -1 reverse. Optional and defaults to +1 so the
   * engine's today-behaviour is kept where the shell has not committed
   * one yet.
   */
  readonly startDirection?: 1 | -1;
  /** #1425 (RR-27) FR2 — traversal metres already covered at the first stroke. */
  readonly startOffsetM?: number;
  /** #1425 (RR-27) FR4 — the live rower pinned with "Row with". */
  readonly pinnedPlayerId?: string;
  /**
   * #1128 — PM5 stroke-data timings (seconds), when present. The engine
   * uses their ratio to warp the stroke phase for a more natural drive /
   * recovery rhythm. Absent on the FTMS path and before the first PM5
   * stroke-data frame arrives; the engine falls back to a rate curve.
   */
  readonly driveTimeSeconds?: number;
  readonly strokeRecoveryTimeSeconds?: number;
  /**
   * #1191 FR3 — wall-clock elapsed for the ghost, in seconds. Decoupled
   * from `elapsedSeconds` (which uses the PM5's erg clock) so the ghost
   * does not wait when the rower rests in Just Row. Absent on pre-#1191
   * shells; the engine falls back to `elapsedSeconds` (old behaviour).
   */
  readonly ghostElapsedSeconds?: number;
  /**
   * #1191 FR6 — per-slot label text; the engine floats a chip over
   * each nearby ghost in its slot hue.
   */
  readonly ghostLabels?: readonly (string | null)[];
  /**
   * #1139 FR3 — yaw in radians the hull swings off the course line during a
   * structured rest (and while it straightens after). Absent or 0 when rowing.
   */
  readonly restYawRad?: number;
  /** #1404 (RR-07) FR1 — the boat's lane offset from the course line, metres (0 solo). */
  readonly laneOffsetM?: number;
}

/** Options the shell passes the engine when it starts a ride. */
export interface RideRendererOptions {
  /** Resolved performance tier (basic | low | medium | high | extra-high). */
  readonly tier?: string;
  /**
   * The selected route the ride draws. Typed loosely at the seam so the shell
   * and engine don't couple on a route shape mid-port; both read it through the
   * shared `src/lib/types` definitions. Finalised when the ride view lands.
   */
  readonly route?: unknown;
  /** True under Playwright, so the engine honours the `__ROWER3D_*` contract. */
  readonly testMode?: boolean;
  /**
   * Pulled by the engine once per frame for the live row state (#542 workout
   * slice). Optional and backward-compatible: an engine that ignores it draws a
   * static scene, which is what P2's sky/bank/water skeleton does today.
   */
  readonly getFrame?: () => RideFrame;
  /**
   * Which crewed scull GLB to render (#232 / #443 appearance seam). Already
   * resolved by the shell against the signed-in profile's `sex` field and the
   * stored CrewPreference, so the engine stays free of that policy. Defaults
   * to `male` when omitted — the GLB the engine shipped with before the seam.
   */
  readonly crew?: 'male' | 'female';
  /**
   * #578 FR2 — initial per-athlete clothing / hair / hat palette, derived
   * by the shell from `rowerAppearanceService`. Typed as `unknown` here
   * so the seam stays framework-free; the engine casts to its `CrewPalette`
   * in `plan/crewPalette.ts`.
   */
  readonly appearance?: unknown;
  /**
   * #733 VP-15 — how far the HUD panels reach into the canvas, in CSS px.
   * The engine frames the boat in the part they leave clear. Omitted = none.
   */
  readonly viewportInsets?: RideViewportInsets;
  /**
   * #730 VP-12 — the rower's resolved conditions from the picker
   * (`useConditions.svelte.ts`): `dawn` | `midday` | `golden` | `overcast` |
   * `dusk`. A plain string so the seam stays framework-free. Omitted = the
   * engine default, which is today's Midday frame.
   */
  readonly conditions?: string;
  /**
   * #1146 FR1/FR5 — the rower's water state (`flat` | `light-chop` |
   * `headwind-chop`). Omitted = Flat: today's water with a light breeze.
   */
  readonly waterState?: string;
  /**
   * The immersive session the Start tap asked for. When it resolves to a session and the engine has a
   * device, the scene presents into it once per eye. `null`, a rejection or the session ending leaves the
   * row on the canvas. The caller owns the session and ends it.
   */
  readonly xrSession?: Promise<XRSession | null>;
  /**
   * #728 VP-10 FR2 — the engine reports where the race ghost's marker goes
   * (CSS px over the canvas, and the gap in metres) whenever it moves, and
   * null when it hides (ghost within 30 m, off screen, or none).
   */
  readonly onGhostMarker?: (marker: RideGhostMarker | null) => void;
  /**
   * #1191 FR6 — per-slot ghost labels (pace or "Best 14 Nov") the host
   * floats over the canvas when a ghost is within 150 m. Each label
   * carries the slot hue from #1135 as a CSS colour, so the host paints
   * the chip without reaching into style tables.
   */
  readonly onGhostLabels?: (labels: readonly RideGhostLabel[]) => void;
  /** #438 FR5 — remote rowers' name chips (maintainer 12-13: like the ghost labels). */
  readonly onRemoteLabels?: (labels: readonly RideRemoteLabel[]) => void;
  /**
   * #726 VP-08 FR1 — each engine load phase as it settles, for the
   * loading bar.
   */
  readonly onLoadPhase?: (phase: string, status: 'done' | 'failed' | 'streaming') => void;
  /** #1221 — a counted load phase's progress (`scenery-near`: start models in, of how many). */
  readonly onLoadCount?: (phase: string, done: number, total: number) => void;
  /** #1187 FR6 — this tier's warm-up GPU p95 at full scale and its budget, once per scene. */
  readonly onWarmupCost?: (cost: { readonly p95Ms: number | null; readonly p50Ms?: number | null; readonly budgetMs: number; readonly source?: 'gpu' | 'frames' }) => void;
  /**
   * #803 — true while the host's loading screen still covers the canvas.
   * The engine keeps drawing behind it, and reports ready only once it has
   * gone and a few frames have been presented uncovered, so the one-off
   * cost of the first uncovered present (a 120-400 ms Windows swap-chain
   * Present) lands on the loading screen, not in the first strokes.
   */
  readonly loadingOverlayShown?: () => boolean;
  /**
   * #1083 Phase 4 — called once per rendered frame with the local rower's
   * current distance, speed and stroke state. The row page attaches the
   * presence publisher here; the engine stays transport-free. Omitted on
   * every surface that isn't the signed-in live ride (smoke routes, the
   * demo viewer).
   */
  readonly publishLocalPresence?: (update: RideLocalPresenceUpdate) => void;
  /**
   * #1083 Phase 4 — pulled once per frame to get the roster of remote
   * rowers. Same seam the test roster uses internally; the row page
   * wires the real `presenceService` session here.
   */
  readonly remoteRowersSource?: () => readonly RideRemoteRowerSnapshot[];
  /** #1410 (RR-13) — the race being rowed: its start, boards, lane buoys and finish. */
  readonly raceCourse?: RideRaceCourse | undefined;
}

/** #1410 (RR-13) — a race's course on its route (the engine's `RaceCourse`). */
export interface RideRaceCourse {
  readonly distanceM: number;
  readonly kind: 'regatta' | 'head';
  /** Regatta: each lane's centre, signed metres from the course line. */
  readonly laneCentresM?: readonly number[];
}

/** #1083 — per-frame presence payload the engine hands the publisher. */
export interface RideLocalPresenceUpdate {
  readonly distanceM: number;
  readonly speedMps: number;
  /** #1418 (RR-20) FR1 — position along the route (0 to its length) and the way the boat moves. */
  readonly routeM?: number;
  readonly dir?: 1 | -1;
  /** Smoothed cadence in spm, or `undefined` when no stroke has registered. */
  readonly strokeRate?: number;
  /** Stroke-cycle fraction at this frame, [0, 1), 0 = catch. */
  readonly strokePhase?: number;
  /** Drive fraction of the stroke cycle (D1). */
  readonly driveRatio?: number;
}

/**
 * #1083 — one row of the live roster. Shaped like `RemoteRower` in the
 * presence port but kept duplicated here to stay framework-free.
 */
export interface RideRemoteRowerSnapshot {
  readonly playerId: string;
  readonly displayName: string;
  readonly routeId: string;
  readonly distanceM: number;
  readonly speedMps: number;
  /** #1418 (RR-20) FR3 — the way the boat moves along the route; unset = toward its end. */
  readonly dir?: 1 | -1;
  readonly strokeRate?: number;
  readonly strokePhase?: number;
  readonly driveRatio?: number;
  readonly tClient: number;
  readonly tReceived: number;
}

/** The marker over a race ghost more than 30 m away (#728 VP-10 FR2). */
export interface RideGhostMarker {
  readonly x: number;
  readonly y: number;
  readonly meters: number;
  readonly ahead: boolean;
}

/**
 * #1191 FR6 — one floating ghost label. `slot` is 0 for the HUD ghost
 * and 1..N for extras; `color` is a CSS colour the host can paint
 * straight into the chip's border/background.
 */
export interface RideGhostLabel {
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly color: string;
}

/** #438 FR5 — one remote rower's name chip, in CSS px; `id` is the opaque player id. */
export interface RideRemoteLabel {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** #1419 (RR-21) FR3 — "Sam W  +35 m". */
  readonly text: string;
  readonly name: string;
  readonly gap: string;
  readonly opacity: number;
  /** #1409 (RR-12) FR4 / #1419 FR5 — the boat's hull (or race) colour, painted as the chip's border. */
  readonly colour?: string;
  /** #1425 (RR-27) FR4 — the pinned rower's chip. */
  readonly pinned?: true;
}

/** A running renderer. The host calls {@link dispose} when the ride unmounts. */
export interface RideRenderer {
  /** Release GPU resources and listeners. Must be idempotent. */
  dispose(): void;
  /**
   * #578 FR5 — push a new per-athlete palette into the running scene.
   * No-op before attach / after dispose. The next drawn frame reflects
   * the new tint; no reattach. Optional at the seam so a lightweight
   * test fake can skip it; the engine's own `attach` always supplies it.
   */
  setAppearance?(palette: unknown): void;
  /**
   * #730 VP-12 — relight the running scene for new conditions on the next
   * frame, with no reattach. Optional so a test fake can skip it.
   */
  setConditions?(conditions: string): void;
  /** #1146 FR1/FR5 — switch the water state on the next frame, no reattach. */
  setWaterState?(state: string): void;
  /**
   * #733 VP-15 — the HUD's covered area changed (resize, fullscreen, the
   * workout panel showing or hiding). Reframes on the next frame, no
   * reattach. Optional so a test fake can skip it.
   */
  setViewportInsets?(insets: RideViewportInsets): void;
  /**
   * #1578 — draw a frame now and copy it out of the GPU, for the row's
   * end-of-row screenshot. Null when nothing is drawn or the copy fails.
   * Optional so a test fake can skip it.
   */
  captureFrame?(): Promise<RideFrameGrab | null>;
}

/** #1578 — one frame's raw texels: 4 bytes each, rows padded to `bytesPerRow`. */
export interface RideFrameGrab {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  /** True when blue comes first (`bgra8unorm`). */
  readonly bgra: boolean;
  readonly bytes: Uint8Array;
}

/** CSS px the HUD covers along each edge of the canvas (#733 VP-15). */
export interface RideViewportInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * The engine track implements and exports this as its single public entrypoint
 * (`src/lib/renderer`): given the host's canvas, start rendering and return a
 * handle. It may be async (device/adapter request). Returning `null` means the
 * engine declined (e.g. no WebGPU) and the host shows its unavailable
 * placeholder — the full "needs WebGPU" screen is P9 (AC11).
 */
export type RideAttach = (
  canvas: HTMLCanvasElement,
  options?: RideRendererOptions,
) => RideRenderer | null | Promise<RideRenderer | null>;

/** #741 VP-21 FR5 — how long a scene rebuilt for late route data takes to fade in over the old one. */
export const CROSSFADE_MS = 500;
