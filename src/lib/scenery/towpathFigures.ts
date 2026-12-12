/**
 * #1146 FR3 — walkers, runners and cyclists on the towpaths.
 *
 * Pure and framework-free. A figure lives in the route's frame: `s` metres
 * along the course, on one bank, following the OSM path the enrichment found
 * there (`utils/towpaths.ts`). It walks, jogs or rides at its gait's speed
 * and turns back where the path ends, so it never leaves the path. The
 * engine draws only the figures near the boat (`figuresScene.ts`), at tier
 * medium and above.
 *
 * "Rowers" on the bank are club rowers out on a land run: they jog, in
 * rowing kit.
 *
 * Deterministic for a route key: the same route has the same people.
 */
import { GAIT_SPEED_MPS, phaseStep, type FigureGait } from './figurePose';
import { prng, routeSeed } from './wildlife';

export type FigureKind = 'walker' | 'runner' | 'cyclist' | 'carrier' | 'stander';

export type BankSide = 'left' | 'right';

export interface TowpathFigure {
  readonly kind: FigureKind;
  readonly side: BankSide;
  /** Metres along the course. */
  s: number;
  /** +1 walks with the course, −1 against it. */
  direction: 1 | -1;
  /** Gait phase, in strides. */
  phase: number;
  /** Metres either side of the path's centre line, so two-way traffic passes. */
  readonly lane: number;
  /**
   * #1146 FR7 — a figure off the towpath (on a landing stage, by a boathouse):
   * it paces between these course metres instead of following a path.
   */
  readonly range?: readonly [number, number];
  /** ...and stands this far off the course line (signed, `placeBoat`'s +lateral side), at this height. */
  readonly anchor?: { readonly d: number; readonly y: number };
}

/** The path a bank has at `s` metres along the course: its distance from the route line and kind, or null. */
export type TowpathLookup = (s: number, side: BankSide) => { offsetMeters: number; kind: 'foot' | 'cycle' } | null;

/** One figure per this many metres of path, on average. */
export const FIGURE_SPACING_M = 110;
/** Upper bound on figures per route. */
export const MAX_TOWPATH_FIGURES = 64;
/** Planning step along the course, metres (the strip's own step). */
const PLAN_STEP_M = 25;

/** The gait each kind moves with. */
export const GAIT_OF: Readonly<Record<FigureKind, FigureGait>> = {
  walker: 'walk',
  runner: 'jog',
  cyclist: 'cycle',
  carrier: 'carry',
  stander: 'stand',
};

/** Who uses which path: a cycleway is mostly bikes, a footpath mostly people on foot. */
const MIX: Readonly<Record<'foot' | 'cycle', readonly [FigureKind, number][]>> = {
  foot: [
    ['walker', 0.62],
    ['runner', 0.28],
    ['cyclist', 0.1],
  ],
  cycle: [
    ['cyclist', 0.6],
    ['walker', 0.25],
    ['runner', 0.15],
  ],
};

const pick = (path: 'foot' | 'cycle', r: number): FigureKind => {
  let acc = 0;
  for (const [kind, share] of MIX[path]) {
    acc += share;
    if (r < acc) return kind;
  }
  return 'walker';
};

/** The figures on a route's towpaths. Empty when neither bank has a path. */
export const planTowpathFigures = (lengthM: number, key: string, towpathAt: TowpathLookup): TowpathFigure[] => {
  const rand = prng(routeSeed(`towpath:${key}`));
  const figures: TowpathFigure[] = [];
  if (!(lengthM > 0)) return figures;
  const chance = PLAN_STEP_M / FIGURE_SPACING_M;
  for (let s = PLAN_STEP_M / 2; s < lengthM && figures.length < MAX_TOWPATH_FIGURES; s += PLAN_STEP_M) {
    for (const side of ['left', 'right'] as const) {
      const r = rand();
      const kindRoll = rand();
      const dirRoll = rand();
      const phaseRoll = rand();
      const path = towpathAt(s, side);
      if (!path || r >= chance || figures.length >= MAX_TOWPATH_FIGURES) continue;
      const direction = dirRoll < 0.5 ? 1 : -1;
      figures.push({
        kind: pick(path.kind, kindRoll),
        side,
        s,
        direction,
        phase: phaseRoll,
        // Keep right, as two people passing on a path do.
        lane: direction * 0.6,
      });
    }
  }
  return figures;
};

/**
 * Moves one figure `dt` seconds along its path. Where the path ends (or the
 * course does) it turns back, so a figure is only ever where a path is.
 */
export const stepTowpathFigure = (
  f: TowpathFigure,
  dt: number,
  lengthM: number,
  towpathAt: TowpathLookup,
): TowpathFigure => {
  const gait = GAIT_OF[f.kind];
  f.phase = (f.phase + phaseStep(gait, dt)) % 1;
  const v = GAIT_SPEED_MPS[gait];
  if (v === 0 || dt <= 0) return f;
  const next = f.s + f.direction * v * dt;
  const blocked = f.range
    ? next < f.range[0] || next > f.range[1]
    : next <= 0 || next >= lengthM || !towpathAt(next, f.side);
  if (blocked) {
    f.direction = f.direction === 1 ? -1 : 1;
    return f;
  }
  f.s = next;
  return f;
};

/** Steps every figure; returns the array for chaining. */
export const stepTowpathFigures = (
  figures: TowpathFigure[],
  dt: number,
  lengthM: number,
  towpathAt: TowpathLookup,
): TowpathFigure[] => {
  for (const f of figures) stepTowpathFigure(f, dt, lengthM, towpathAt);
  return figures;
};
