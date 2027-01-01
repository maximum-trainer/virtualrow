/**
 * Which metrics go on the stage, and what they are called (#335).
 *
 * The row screen used to put eight cards in a panel *below* the canvas. On a
 * phone propped against an erg that panel is below the fold, so the numbers a
 * rower is rowing to were the one thing they could not see. The strip is on the
 * stage now, and a stage is only so wide: six tiles at 32px are legible on a
 * laptop and unreadable on a 390px phone.
 *
 * So the tile list is a function of the viewport rather than a constant, and it
 * lives here rather than in the component because "which numbers matter when
 * there is only room for four" is a decision worth testing on its own.
 *
 * Average and maximum heart rate are not on either list. They are summaries of
 * a row, not instruments to row by, and both already appear on the summary
 * screen the row ends at.
 */

/**
 * A number the strip can show. The keys, not the labels — those are below.
 *
 * #1138 FR2 added average split, distance remaining, time remaining,
 * projected finish and metres per stroke. Everything a rower can pick is on
 * this union; the stored configuration is keyed on these strings, and a
 * stored key the union no longer names is dropped on load.
 */
export type HudMetric =
  | 'split'
  | 'avgSplit'
  | 'spm'
  | 'power'
  | 'hr'
  | 'distance'
  | 'distanceRemaining'
  | 'time'
  | 'timeRemaining'
  | 'projectedFinish'
  | 'metresPerStroke';

/** Every metric the tile picker lists, in the order a rower scans it. */
export const ALL_HUD_METRICS: readonly HudMetric[] = [
  'split',
  'avgSplit',
  'spm',
  'power',
  'hr',
  'distance',
  'distanceRemaining',
  'time',
  'timeRemaining',
  'projectedFinish',
  'metresPerStroke',
];

/**
 * The narrowest stage that still fits six tiles.
 *
 * Six tiles at the 11px label and 32px value the design asks for need about
 * 150px each before the value starts to truncate; 900px is that with the
 * stage's own insets.
 */
export const WIDE_HUD_MIN_PX = 900;

/** Up to six wide tiles, up to four narrow ones (#1138 FR2). */
export const WIDE_TILE_LIMIT = 6;
export const NARROW_TILE_LIMIT = 4;

/** The default six, in the order a rower scans them. Unchanged by #1138 FR4. */
export const DEFAULT_WIDE: readonly HudMetric[] = ['split', 'spm', 'power', 'hr', 'distance', 'time'];

/**
 * The four that survive a phone.
 *
 * Power and elapsed time go. Power because it is a restatement of the split
 * that the split says better, and time because a rower on a phone is looking at
 * the boat, not clock-watching - and both are on the summary.
 */
export const DEFAULT_NARROW: readonly HudMetric[] = ['split', 'spm', 'hr', 'distance'];

/**
 * A metric list the rower has configured. `null` means "use the default for
 * this width".
 */
export interface HudLayout {
  readonly wide: readonly HudMetric[] | null;
  readonly narrow: readonly HudMetric[] | null;
  /** #1605 FR1 — the row view; unset is {@link DEFAULT_ROW_VIEW}. */
  readonly view?: RowView | undefined;
}

/**
 * #1605 — Immersive: the stage fills the window mid-row, the numbers stand
 * bare over the scene and the buttons fade when the rower is idle. Classic:
 * the layout before it (#1136).
 */
export type RowView = 'immersive' | 'classic';
/** #1605 D1 — new rowers get Immersive, on every screen size (D2). */
export const DEFAULT_ROW_VIEW: RowView = 'immersive';
export const isRowView = (value: unknown): value is RowView => value === 'immersive' || value === 'classic';
export const rowViewOf = (layout: HudLayout | null | undefined): RowView => layout?.view ?? DEFAULT_ROW_VIEW;

/**
 * The tiles to render at `viewportWidth`. Falls back to the default when the
 * layout has nothing configured for this width.
 */
export const metricTiles = (
  viewportWidth: number,
  layout: HudLayout = { wide: null, narrow: null },
): readonly HudMetric[] => {
  if (viewportWidth >= WIDE_HUD_MIN_PX) {
    return layout.wide && layout.wide.length > 0 ? layout.wide : DEFAULT_WIDE;
  }
  return layout.narrow && layout.narrow.length > 0 ? layout.narrow : DEFAULT_NARROW;
};

/** #1631 — the goal a row is measured against, by kind; null on a free row. */
export type HudGoalKind = 'distance' | 'time' | null;

/** The numbers that only mean something against a goal, and which goal. */
const GOAL_METRICS: Readonly<Partial<Record<HudMetric, 'distance' | 'time'>>> = {
  distanceRemaining: 'distance',
  projectedFinish: 'distance',
  timeRemaining: 'time',
};

/**
 * The headline block at the top of the strokes overlay (#1631 FR2, D3). The
 * bottom strip is gone; the rower's picked tiles (#1138, #1251) choose the
 * numbers here instead, with three rules on top:
 *   - elapsed time and distance always show (missing ones go first);
 *   - heart rate shows once there is a heart rate, not as `--`;
 *   - a goal number shows only on a goal it applies to, where it is `--`
 *     otherwise, and the ones that apply are added when not picked.
 */
export const headlineTiles = (
  viewportWidth: number,
  layout: HudLayout = { wide: null, narrow: null },
  opts: { readonly goal: HudGoalKind; readonly hasHeartRate: boolean },
): readonly HudMetric[] => {
  const picked = metricTiles(viewportWidth, layout).filter((m) => {
    if (m === 'hr') return opts.hasHeartRate;
    const needs = GOAL_METRICS[m];
    return needs === undefined || needs === opts.goal;
  });
  const always = (['time', 'distance'] as const).filter((m) => !picked.includes(m));
  const goal = (Object.keys(GOAL_METRICS) as HudMetric[]).filter(
    (m) => GOAL_METRICS[m] === opts.goal && !picked.includes(m),
  );
  return [...always, ...picked, ...goal];
};

/**
 * Cap a tile list at the configured maximum, after dropping unknown keys and
 * removing duplicates. Used by the preference store on load and by the
 * picker on save.
 */
export const sanitiseTileList = (
  input: readonly string[],
  limit: number,
): HudMetric[] => {
  const allowed = new Set<HudMetric>(ALL_HUD_METRICS);
  const seen = new Set<HudMetric>();
  const out: HudMetric[] = [];
  for (const raw of input) {
    if (!allowed.has(raw as HudMetric)) continue;
    const metric = raw as HudMetric;
    if (seen.has(metric)) continue;
    seen.add(metric);
    out.push(metric);
    if (out.length >= limit) break;
  }
  return out;
};

/**
 * What each tile is called on screen, and what it is measured in.
 *
 * The wording is the wording the panel below the stage had - it reads as a
 * label rather than an abbreviation, so a rower who has used the app before
 * does not have to re-learn the screen to find the number they were watching.
 *
 * The unit is here rather than beside the number because #344 puts the values
 * at 32px, and at that size `187 W` does not fit a tile on a 320px phone. Said
 * once, in the label, it is also said to a screen reader once - where `187 W`
 * under a heading of `Power` said watts twice and `3 m` said metres twice.
 */
export const HUD_METRIC_LABEL: Record<HudMetric, string> = {
  split: 'Split (/500m)',
  avgSplit: 'Avg Split (/500m)',
  spm: 'SPM',
  power: 'Power (W)',
  hr: 'Heart Rate (bpm)',
  distance: 'Meters',
  distanceRemaining: 'Meters remaining',
  time: 'Time',
  timeRemaining: 'Time remaining',
  projectedFinish: 'Projected finish',
  metresPerStroke: 'Meters/stroke',
};

/**
 * The labels a phone shows (#1251 FR4). A half-width tile on a 320 px phone
 * holds about thirteen characters of 12-13 px uppercase on one line; "Heart
 * Rate (bpm)" ran to three, broken inside "(bpm)". The split keeps its full
 * label: it fits, and it is the one every spec and rower looks for.
 */
export const HUD_METRIC_SHORT_LABEL: Record<HudMetric, string> = {
  split: 'Split (/500m)',
  avgSplit: 'Avg /500m',
  spm: 'SPM',
  power: 'Watts',
  hr: 'HR (bpm)',
  distance: 'Meters',
  distanceRemaining: 'Meters left',
  time: 'Time',
  timeRemaining: 'Time left',
  projectedFinish: 'Finish (proj)',
  metresPerStroke: 'm/stroke',
};

/**
 * The label a tile shows at `viewportWidth`: short wherever the four-tile
 * narrow set shows (below `WIDE_HUD_MIN_PX`), since a landscape phone's
 * one-row strip gives each tile ~100px and "Heart Rate (bpm)" ran to three
 * lines there (iPhone 14 landscape, #1251).
 */
export const hudMetricLabel = (metric: HudMetric, viewportWidth: number): string =>
  viewportWidth < WIDE_HUD_MIN_PX ? HUD_METRIC_SHORT_LABEL[metric] : HUD_METRIC_LABEL[metric];

/** A DOM rectangle, in CSS px, as `getBoundingClientRect` reports it. */
/**
 * #1513 UX-05 FR2 — a tile the strip can show in a race: the rower's own
 * metrics, plus "To the line" (metres left in the race).
 */
export type HudTile = HudMetric | 'toTheLine';

/**
 * In a race "To the line" takes the place of "Meters remaining"; failing
 * that of "Meters"; failing that of the last tile. Always exactly one, and
 * the strip keeps its length.
 */
export const raceTiles = (tiles: readonly HudMetric[]): readonly HudTile[] => {
  const at = [tiles.indexOf('distanceRemaining'), tiles.indexOf('distance'), tiles.length - 1].find((i) => i >= 0) ?? -1;
  return tiles.map((t, i): HudTile => (i === at ? 'toTheLine' : t));
};

export const hudTileLabel = (tile: HudTile, viewportWidth: number): string =>
  tile === 'toTheLine' ? 'To the line' : hudMetricLabel(tile, viewportWidth);

export interface HudRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** How far each HUD edge reaches into the stage, in CSS px (#733 VP-15). */
export interface HudInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Which part of the stage the HUD covers (#733 FR1), from the stage's rect
 * and the rects of the panels drawn over it. A panel in the lower half pushes
 * the bottom inset up to its top edge; one in the upper half pushes the top
 * inset down to its bottom edge. Side insets stay 0: the panels span the
 * stage, so moving the boat sideways would not uncover it. Hidden (zero-size)
 * and off-stage panels are ignored.
 */
export const hudInsetsFromRects = (stage: HudRect, panels: readonly HudRect[]): HudInsets => {
  const height = stage.bottom - stage.top;
  const mid = stage.top + height / 2;
  let top = 0;
  let bottom = 0;
  for (const p of panels) {
    if (p.right - p.left <= 0 || p.bottom - p.top <= 0) continue;
    if (p.bottom <= stage.top || p.top >= stage.bottom) continue;
    if (p.right <= stage.left || p.left >= stage.right) continue;
    const centre = (p.top + p.bottom) / 2;
    if (centre >= mid) bottom = Math.max(bottom, stage.bottom - Math.max(p.top, stage.top));
    else top = Math.max(top, Math.min(p.bottom, stage.bottom) - stage.top);
  }
  return { top, right: 0, bottom, left: 0 };
};

/**
 * Below this stage height the workout block and the metrics collapse to one
 * line each (#733 FR4), so the HUD keeps to about a quarter of the stage.
 */
export const COMPACT_HUD_MAX_STAGE_PX = 800;

/**
 * The phone breakpoint, matching `@media (max-width: 599px)` in `RowHud.css`
 * (#1251). Below it the tiles go 2x2 and take their short labels.
 */
export const PHONE_HUD_MAX_PX = 600;

/**
 * Whether the strip lies down to one row (#733 FR4).
 *
 * Only on a stage that is short *and* wide (#1251 FR1). Every portrait phone
 * has a stage under 800 px, and compacting there put four tiles and three
 * buttons in one ~330 px row: 45 px tiles, labels one letter per line.
 */
export const isCompactHud = (stageHeight: number, stageWidth: number): boolean =>
  stageHeight > 0 && stageHeight < COMPACT_HUD_MAX_STAGE_PX && stageWidth >= PHONE_HUD_MAX_PX;

/**
 * Whether the workout block shows as one line (#1251 D2): wherever the strip
 * compacts, and on any phone-width stage, where the full panel with its
 * timeline cannot fit above a 2x2 strip.
 */
export const isCondensedWorkout = (stageHeight: number, stageWidth: number): boolean =>
  isCompactHud(stageHeight, stageWidth) || (stageWidth > 0 && stageWidth < PHONE_HUD_MAX_PX);

/**
 * How far up the stage the bottom stack (the strip and the gap / lap chips
 * above it) reaches, in CSS px (#1251 FR3). The workout block sits on this
 * rather than on the `--row-hud-strip-height` guess, which a phone's real
 * strip never matched. Hidden (zero-size) panels are ignored; the result is
 * clamped to the stage.
 */
export const bottomStackHeight = (stage: HudRect, panels: readonly HudRect[]): number => {
  const height = stage.bottom - stage.top;
  let top = stage.bottom;
  for (const p of panels) {
    if (p.right - p.left <= 0 || p.bottom - p.top <= 0) continue;
    if (p.bottom <= stage.top || p.top >= stage.bottom) continue;
    top = Math.min(top, Math.max(p.top, stage.top));
  }
  return Math.max(0, Math.min(height, stage.bottom - top));
};

/**
 * #1739 D1 — how far above the viewport's foot the bottom stack reaches, in
 * CSS px: how far up the stage it reaches (stack or workout bar) plus whatever lies between the stage's bottom
 * and the viewport's (negative when the stage runs past it). A control fixed
 * to the viewport's bottom corner (the Debug button) lifts by this, so it
 * sits over the workout bar and the Pause / End bar instead of on them.
 * 0 when there is no stack to clear.
 */
export const viewportLiftForStack = (bottomStack: number, stageToViewportFoot: number): number =>
  bottomStack > 0 ? Math.max(0, bottomStack + stageToViewportFoot) : 0;
