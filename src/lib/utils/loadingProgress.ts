// ============================================================================
// HOW MUCH OF THE WAIT IS DONE
//
// Between picking a route and rowing it, the stage showed one line of static
// text — "Loading 3D view…" — dismissed the moment the lazily-loaded scene
// *chunk* resolved. Measured on the demo route, built app, software rasteriser:
//
//   0 ms      the message appears, Rower3D chunk requested
//   ~690 ms   the chunk arrives (1,145 kB) — and the message goes
//   ~1,294 ms the route geometry is ready
//   ~1,335 ms the first frame is drawn
//   ~3,247 ms scull-male.glb finishes (1,960 kB) and the boat appears
//
// So the rower was told the wait was over at 0.7 s and it ended at 3.2 s,
// staring at an empty stage in between — with the single largest download
// happening entirely after the message had gone (#318).
//
// Pure, and in src/utils, for the same reason describeSceneHealth and
// describeCrashEvidence are: the rule can be tested without a browser, and the
// component that renders it cannot drift from it.
// ============================================================================

export type LoadPhaseKey = 'scene' | 'boat' | 'crew' | 'atlas' | 'scenery-near' | 'frame';

export interface LoadPhase {
  key: LoadPhaseKey;
  /** What the rower is told is happening. */
  label: string;
  /** Share of the bar, out of 100. */
  weight: number;
}

/**
 * The waits, in the order the engine settles them, and what each is worth.
 *
 * #726 VP-08 FR1: the WebGPU engine reports each phase itself (the bar was
 * hard-wired complete after the cutover). The old `view` phase, the scene's
 * code chunk, is gone: the engine is in the page's own bundle.
 *
 * The weights are estimates by download size, not a measurement: the crew's
 * scull GLB (~2 MB) and the kit models within 600 m of the start are the two
 * big waits; the boat shell and the flora atlas are small; the scene build
 * and the first frame are worth just enough that the bar visibly moves.
 * Re-weigh from a measured load when one is taken.
 */
export const LOAD_PHASES: readonly LoadPhase[] = [
  { key: 'scene', label: 'Preparing the scene', weight: 10 },
  { key: 'boat', label: 'Loading the boat', weight: 10 },
  { key: 'crew', label: 'Loading the crew', weight: 30 },
  { key: 'atlas', label: 'Loading the trees', weight: 10 },
  { key: 'scenery-near', label: 'Placing the scenery', weight: 35 },
  { key: 'frame', label: 'Drawing the first frame', weight: 5 },
];

export interface LoadProgress {
  /** #1221 — the outstanding phase's key, when one is. */
  key?: LoadPhaseKey;
  /** 0 to 100. Never 100 while a phase is outstanding. */
  percent: number;
  /** What is being waited for now, or the last label once complete. */
  phase: string;
  /** Whether the stage should stop showing the bar. */
  complete: boolean;
  /** Phases that gave up rather than finished, so the stage can explain. */
  failed: LoadPhaseKey[];
}

const isKnown = (key: LoadPhaseKey): boolean => LOAD_PHASES.some((phase) => phase.key === key);

/**
 * Turn "which phases have settled" into something to show.
 *
 * A sum of what is done, not a pointer into a list: on a warm cache the boat
 * can finish before the first frame is drawn, and a pointer would lose it.
 *
 * `failed` counts towards the total. A boat that 503s must not leave the rower
 * at 45% for ever — the row goes on without it, so the wait really is over.
 * #266 and #267 set that precedent: an asset that will not load does not take
 * the scene down with it.
 */
export const describeLoadProgress = (
  finished: ReadonlySet<LoadPhaseKey>,
  failed: ReadonlySet<LoadPhaseKey> = new Set(),
): LoadProgress => {
  const settled = (phase: LoadPhase): boolean => finished.has(phase.key) || failed.has(phase.key);

  const percent = LOAD_PHASES.filter(settled).reduce((sum, phase) => sum + phase.weight, 0);
  const outstanding = LOAD_PHASES.find((phase) => !settled(phase));

  return {
    ...(outstanding ? { key: outstanding.key } : {}),
    percent,
    phase: (outstanding ?? LOAD_PHASES[LOAD_PHASES.length - 1])!.label,
    complete: outstanding === undefined,
    failed: LOAD_PHASES.filter((phase) => failed.has(phase.key) && isKnown(phase.key)).map(
      (phase) => phase.key,
    ),
  };
};

/** What the stage says when the boat could not be fetched. */
export const BOAT_UNAVAILABLE_MESSAGE = 'The boat could not be loaded — rowing without it.';

const isPhaseKey = (key: string): key is LoadPhaseKey => LOAD_PHASES.some((phase) => phase.key === key);

/**
 * #726 VP-08 FR1 — the engine reports each phase as it settles
 * (`onLoadPhase`); this is what the ride page shows for those reports. An
 * engine that declined has nothing left to load: the bar goes and the
 * needs-WebGPU screen speaks for itself.
 */
export const progressFromReports = (
  reports: ReadonlyMap<string, 'done' | 'failed'>,
  declined: boolean,
): LoadProgress => {
  if (declined) return describeLoadProgress(new Set(LOAD_PHASES.map((phase) => phase.key)));
  const finished = new Set<LoadPhaseKey>();
  const failed = new Set<LoadPhaseKey>();
  for (const [key, status] of reports) {
    if (!isPhaseKey(key)) continue;
    (status === 'done' ? finished : failed).add(key);
  }
  return describeLoadProgress(finished, failed);
};

/** #1187 FR6 — what the bar says while candidate tiers are built and timed. */
export const TIER_PROBE_LABEL = 'Choosing the graphics quality for this device';

/**
 * #1187 FR6 — while the ride page's tier probe is building and timing
 * candidate scenes, the loading screen stays up: each candidate's own phases
 * all settle, but the scene on screen may yet be swapped for another tier.
 */
export const holdForTierProbe = (progress: LoadProgress, probing: boolean): LoadProgress => {
  if (!probing || !progress.complete) return progress;
  return { ...progress, percent: Math.min(progress.percent, 95), phase: TIER_PROBE_LABEL, complete: false };
};

/** #1221 — how far a counted phase has got: `done` of `total` items. */
export interface PhaseCount {
  readonly done: number;
  readonly total: number;
}

/**
 * #1221 (#1189 FR3) — the start loader awaits every model visible from the
 * start pose, which can be dozens; the bar says how many are in ("Placing the
 * scenery (12 of 34)") and fills that phase's share as they land. Only the
 * outstanding phase's count is shown, and the share never reaches the next
 * phase: the phase itself settling does that.
 */
export const withPhaseCounts = (
  progress: LoadProgress,
  counts: ReadonlyMap<string, PhaseCount>,
): LoadProgress => {
  if (progress.complete || progress.key === undefined) return progress;
  const count = counts.get(progress.key);
  if (!count || !(count.total > 0)) return progress;
  const phase = LOAD_PHASES.find((p) => p.key === progress.key);
  if (!phase) return progress;
  const done = Math.max(0, Math.min(count.total, Math.floor(count.done)));
  const share = Math.min(phase.weight - 1, Math.floor((phase.weight * done) / count.total));
  return {
    ...progress,
    percent: progress.percent + Math.max(0, share),
    phase: `${phase.label} (${done} of ${count.total})`,
  };
};
