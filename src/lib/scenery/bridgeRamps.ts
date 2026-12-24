/**
 * #1323 — bridge approach ramps: what joins a placed span's deck to the land
 * on each bank, so a bridge reads as something a car, a train or a walker
 * could cross instead of a deck stopping in mid-air over the bank.
 *
 * For each end of a span this plans, from real data where OSM has it
 * (`BridgeApproach`, `bridgeApproaches.ts`) and road-design rules where it
 * does not (D2, Dan 2026-12-12: real gradients):
 *
 * - an abutment where the span lands, with the deck carried over it;
 * - a ramp off it along the mapped approach's bearing (or straight on along
 *   the deck), descending at the carriage's design gradient (road 6%, rail
 *   2.5%, foot 1:12) until it meets the ground, capped by the mapped
 *   approach length, the nearest other water and `MAX_RAMP_METRES`; a ramp
 *   that runs out of room is steepened to fit and flagged;
 * - under it an earth embankment, or piers where OSM maps the approach as a
 *   bridge itself (a viaduct), or a flight of steps for a footbridge whose
 *   approach is `highway=steps`;
 * - and a short flat run on past the foot.
 *
 * Every piece is a kit model (`scripts/scenery_kit/tier_c_ramps.py`, D1:
 * kit tiles, not runtime triangles) placed by an affine transform: stretched
 * along its length, sheared to the slope, stretched in height to reach the
 * ground. Nothing here touches the GPU; `coursePlacement.ts` turns each
 * piece into a model matrix.
 */

import type { ApproachKind, BridgeApproach, RampCarriage } from '../utils/bridgeApproaches';
import { bankReliefAt } from '../renderer/plan/bankRelief';
import { BRIDGE_SPANS } from './bridgeSpans.generated';
import { spanAxisWorld, type BridgeSpanProfile } from './bridgeSpan';
import { regionalTreeIds, type TreeClimate } from './treeClimate';

/**
 * `ramp-turf` — the embankment wedge (`c26`) is authored in the kit's
 * `ALGAE` (#4A5E3E), the waterline-slime green, and its batter faces the
 * river as one dark wall. Under the flag its colours scale per channel to the
 * kit's bank `GRASS` (#5E8A46), keeping any baked shading.
 */
const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** The kit stores this tier's colours in linear light (the GLB's `mat_0` is ALGAE decoded). */
const KIT_ALGAE = [0x4a, 0x5e, 0x3e].map((c) => srgbToLinear(c / 255));
const KIT_GRASS = [0x5e, 0x8a, 0x46].map((c) => srgbToLinear(c / 255));
export const RAMP_TURF_GAIN: readonly [number, number, number] = [
  KIT_GRASS[0]! / KIT_ALGAE[0]!,
  KIT_GRASS[1]! / KIT_ALGAE[1]!,
  KIT_GRASS[2]! / KIT_ALGAE[2]!,
];

/**
 * The turf gain, on the algae-green vertices alone (within 3 % a channel):
 * under `kit-bridge-detail` the embankment's end is a stone wing wall,
 * which keeps its authored colour.
 */
export const regrassColours = (colors: Float32Array): Float32Array => {
  const out = new Float32Array(colors);
  const near = (v: number, k: number) => Math.abs(v - k) <= 0.03 * k;
  for (let i = 0; i + 3 < colors.length; i += 4) {
    if (!near(colors[i]!, KIT_ALGAE[0]!) || !near(colors[i + 1]!, KIT_ALGAE[1]!) || !near(colors[i + 2]!, KIT_ALGAE[2]!)) continue;
    out[i] = colors[i]! * RAMP_TURF_GAIN[0];
    out[i + 1] = colors[i + 1]! * RAMP_TURF_GAIN[1];
    out[i + 2] = colors[i + 2]! * RAMP_TURF_GAIN[2];
  }
  return out;
};

/** Design gradients (rise over run) by what the deck carries. */
export const RAMP_GRADIENT: Readonly<Record<RampCarriage, number>> = {
  road: 0.06,
  rail: 0.025,
  foot: 1 / 12,
};
/** The steepest a ramp is ever drawn when it runs out of room. */
export const MAX_STEEPENED_GRADIENT = 0.25;
/** The longest ramp planned, whatever the gradient asks. */
export const MAX_RAMP_METRES = 300;
/** A ramp shorter than this is not worth drawing: abutment only. */
export const MIN_RAMP_METRES = 5;
/** A deck within this of the ground needs no ramp. */
export const LEVEL_TOLERANCE_METRES = 0.3;
/** How far a mapped approach may turn off the deck's line. */
export const MAX_TURN_DEGREES = 35;
/** Depth of the abutment along the deck's axis. */
export const ABUTMENT_DEPTH_METRES = 6;
/** The flat road carried on past the foot of the ramp. */
export const RUN_ON_METRES = 20;
/** Spacing of approach-viaduct piers. */
export const PIER_SPACING_METRES = 15;
/** Land the bank strip draws either side of the water (`bankStrip.ts`). */
export const BANK_STRIP_METRES = 60;
/** The embankment's running surface sits this far under the deck piece's. */
const EMBANKMENT_DROP_METRES = 0.08;
/** A deck within this height is a sensible measurement; below is a miss. */
const MIN_DECK_METRES = 1;
/** Ends further apart than this are a movable or odd span: use the lower. */
const DECK_END_TOLERANCE_METRES = 2;
/** Deck thickness assumed over the lowest opening when nothing was measured. */
const FALLBACK_DECK_THICKNESS_METRES = 1;

/** Kit pieces (`tier_c_ramps.py`). Lengths and widths at authored size. */
export const RAMP_DECK_MODEL: Readonly<Record<RampCarriage, { id: string; width: number; slab: number }>> = {
  road: { id: 'c20-ramp-road', width: 10, slab: 0.6 },
  rail: { id: 'c21-ramp-rail', width: 8, slab: 0.6 },
  foot: { id: 'c22-ramp-foot', width: 3.5, slab: 0.4 },
};
export const RAMP_STEPS_MODEL = 'c23-ramp-steps';
export const RAMP_PIER_MODEL = 'c24-ramp-pier';
export const RAMP_ABUTMENT_MODEL = 'c25-ramp-abutment';
export const RAMP_EMBANKMENT_MODEL = 'c26-ramp-embankment';
/** Every ramp kit model, for the on-water-by-design and clearance lists. */
export const RAMP_MODELS: readonly string[] = [
  RAMP_DECK_MODEL.road.id, RAMP_DECK_MODEL.rail.id, RAMP_DECK_MODEL.foot.id,
  RAMP_STEPS_MODEL, RAMP_PIER_MODEL, RAMP_ABUTMENT_MODEL, RAMP_EMBANKMENT_MODEL,
];
/** Authored piece length (deck pieces, embankment) and stretched-piece unit height. */
const PIECE_LENGTH = 10;
const UNIT_HEIGHT = 6;
/** The steps flight's authored run (its rise is `UNIT_HEIGHT`). */
const STEPS_RUN = 12;
/** The embankment's authored half width at its toe, for its top width of 10 m. */
const EMBANKMENT_TOE_HALF = 14;

export type RampPieceRole =
  | 'abutment' | 'deck-flat' | 'deck-slope' | 'deck-run-on' | 'embankment' | 'pier' | 'steps';

/**
 * One kit instance. Model +X maps to world (cos rotationY, −sin rotationY);
 * the transform is T · R_y · [scale X/Y/Z, then y += shear · x], all in
 * world metres on top of the authored size.
 */
export interface RampPiece {
  id: string;
  role: RampPieceRole;
  position: [number, number, number];
  rotationY: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  /** Rise per metre along the piece's +X (negative descends). */
  shear: number;
}

export interface RampFootprint {
  /** Centre, world XZ. */
  cx: number;
  cz: number;
  /** Unit direction of the ramp, world XZ. */
  ux: number;
  uz: number;
  halfLength: number;
  halfWidth: number;
}

export interface RampPlan {
  spanId: string;
  side: 'left' | 'right';
  kind: ApproachKind | 'abutment-only';
  carriage: RampCarriage;
  /** Horizontal length of the slope, metres (0 for abutment-only). */
  length: number;
  gradient: number;
  deckHeight: number;
  footHeight: number;
  /** True when the ramp ran out of room and was made steeper than design. */
  steepened: boolean;
  turnDegrees: number;
  pieces: RampPiece[];
  footprint: RampFootprint;
}

/** A placed span: a furniture span or one of the route's own bridge GLBs. */
export interface RampSpan {
  id: string;
  position: readonly [number, number, number];
  rotationY: number;
  /** Uniform scale on top of the authored size. */
  scale: number;
  carriage?: RampCarriage;
  approaches?: readonly BridgeApproach[];
}

/** What the planner needs of the course around a span. */
export interface RampWorld {
  /** The racing line nearest a point: its position, unit tangent, banks and relief there. */
  nearest: (x: number, z: number) => {
    cx: number;
    cz: number;
    tx: number;
    tz: number;
    leftHalfWidth: number;
    rightHalfWidth: number;
    relief: number;
  };
  /** True when the point is on any of the course's water. */
  onWater: (x: number, z: number) => boolean;
}

export const rampGradientFor = (carriage: RampCarriage): number => RAMP_GRADIENT[carriage];

/** What a kit bridge carries, when the crossing didn't say. */
export const carriageForModel = (id: string): RampCarriage => {
  if (/rail|tram/.test(id)) return 'rail';
  if (/foot/.test(id)) return 'foot';
  return 'road';
};

/**
 * The deck heights to meet at the two ends (model space, authored size): the
 * measured ones where both are sensible; the lower sensible one at both ends
 * when they differ by more than `DECK_END_TOLERANCE_METRES` (a raised bascule
 * leaf, a lift span); else the lowest opening's underside plus a deck.
 */
export const resolveDeckHeights = (profile: BridgeSpanProfile): [number, number] => {
  const sensible = (profile.deck ?? []).filter((h) => h >= MIN_DECK_METRES);
  if (profile.deck && profile.deck.length === 2 && sensible.length === 2) {
    const [a, b] = profile.deck as [number, number];
    if (Math.abs(a - b) <= DECK_END_TOLERANCE_METRES) return [a, b];
  }
  if (sensible.length > 0) {
    const low = Math.min(...sensible);
    return [low, low];
  }
  const underside = profile.openings.reduce((m, o) => Math.min(m, o.underside), Number.POSITIVE_INFINITY);
  const fallback = Number.isFinite(underside) ? underside + FALLBACK_DECK_THICKNESS_METRES : MIN_DECK_METRES;
  return [fallback, fallback];
};

const rotationFor = (ux: number, uz: number): number => Math.atan2(-uz, ux);

interface EndPlanInput {
  spanId: string;
  end: readonly [number, number];
  outward: readonly [number, number];
  deckHeight: number;
  side: 'left' | 'right';
  carriage: RampCarriage;
  width: number;
  approach: BridgeApproach | undefined;
  /** Ground height at a world point (bank relief, then the flat land). */
  groundAt: (x: number, z: number) => number;
  onWater: (x: number, z: number) => boolean;
  tangent: readonly [number, number];
}

const planEnd = (input: EndPlanInput): RampPlan => {
  const { end, outward, deckHeight: H, carriage, width: W, approach, groundAt, onWater, tangent } = input;
  const deck = RAMP_DECK_MODEL[carriage];
  const deckScaleZ = W / deck.width;
  const pieces: RampPiece[] = [];

  // Abutment and the deck over it, square to the span.
  const ax = end[0] + outward[0] * (ABUTMENT_DEPTH_METRES / 2);
  const az = end[1] + outward[1] * (ABUTMENT_DEPTH_METRES / 2);
  const axisRot = rotationFor(outward[0], outward[1]);
  pieces.push({
    id: deck.id, role: 'deck-flat', position: [ax, H, az], rotationY: axisRot,
    scaleX: ABUTMENT_DEPTH_METRES / PIECE_LENGTH, scaleY: 1, scaleZ: deckScaleZ, shear: 0,
  });

  // Ramp direction: the deck's line, turned toward the mapped approach.
  const turn = Math.max(-MAX_TURN_DEGREES, Math.min(MAX_TURN_DEGREES, approach?.turnDegrees ?? 0));
  const tDot = tangent[0] * outward[0] + tangent[1] * outward[1];
  let ox = tangent[0] - tDot * outward[0];
  let oz = tangent[1] - tDot * outward[1];
  const oLen = Math.hypot(ox, oz);
  if (oLen > 1e-9) { ox /= oLen; oz /= oLen; } else { ox = 0; oz = 0; }
  const th = (turn * Math.PI) / 180;
  const rx = Math.cos(th) * outward[0] + Math.sin(th) * ox;
  const rz = Math.cos(th) * outward[1] + Math.sin(th) * oz;
  const rampRot = rotationFor(rx, rz);
  const sx = ax + rx * (ABUTMENT_DEPTH_METRES / 2);
  const sz = az + rz * (ABUTMENT_DEPTH_METRES / 2);
  const at = (s: number): [number, number] => [sx + rx * s, sz + rz * s];

  const kindWanted: ApproachKind = approach?.kind === 'steps' && carriage !== 'foot'
    ? 'embankment'
    : approach?.kind ?? 'embankment';
  const groundAtStart = groundAt(sx, sz);
  const rise = H - groundAtStart;

  // Base of everything that stands on the ground: the lowest ground under it.
  const baseOver = (from: number, to: number): number => {
    let low = Math.min(groundAt(ax, az), groundAt(...at(from)));
    for (let s = from; s <= to; s += 2) low = Math.min(low, groundAt(...at(s)));
    return Math.min(low, groundAt(...at(to)));
  };

  const result = (
    kind: RampPlan['kind'],
    length: number,
    gradient: number,
    footHeight: number,
    steepened: boolean,
    extent: number,
    halfWidth: number,
    base: number,
  ): RampPlan => {
    pieces.push({
      id: RAMP_ABUTMENT_MODEL, role: 'abutment', position: [ax, H, az], rotationY: axisRot,
      scaleX: ABUTMENT_DEPTH_METRES / PIECE_LENGTH, scaleY: Math.max(0.01, (H - base) / UNIT_HEIGHT),
      scaleZ: (W * 1.02) / PIECE_LENGTH, shear: 0,
    });
    const from = -ABUTMENT_DEPTH_METRES;
    const mid = (from + extent) / 2;
    const [cx, cz] = at(mid);
    return {
      spanId: input.spanId, side: input.side, kind, carriage, length, gradient,
      deckHeight: H, footHeight, steepened, turnDegrees: turn, pieces,
      footprint: { cx, cz, ux: rx, uz: rz, halfLength: (extent - from) / 2, halfWidth },
    };
  };

  if (rise <= LEVEL_TOLERANCE_METRES) {
    return result('abutment-only', 0, 0, H, false, 0, W / 2, Math.min(H, groundAtStart));
  }

  // Steps: one flight at the authored 1:2 pitch, scaled to the rise.
  if (kindWanted === 'steps') {
    const k = rise / UNIT_HEIGHT;
    const run = STEPS_RUN * k;
    const [px, pz] = at(run / 2);
    pieces.push({
      id: RAMP_STEPS_MODEL, role: 'steps', position: [px, H, pz], rotationY: rampRot,
      scaleX: k, scaleY: k, scaleZ: W / 3.5, shear: 0,
    });
    const runOn = runOnAt(run, groundAtStart);
    return result('steps', run, rise / run, groundAtStart, false, run + runOn, W / 2 + 1, Math.min(groundAtStart, groundAt(ax, az)));
  }

  // March out until the slope meets the ground, other water, or the cap.
  const design = RAMP_GRADIENT[carriage];
  const cap = Math.min(approach?.lengthMetres ?? MAX_RAMP_METRES, MAX_RAMP_METRES);
  let length = -1;
  let limit = cap;
  for (let s = 0; s <= cap; s += 1) {
    const [px, pz] = at(s);
    if (onWater(px, pz)) { limit = Math.max(0, s - 1); break; }
    if (H - design * s <= groundAt(px, pz)) { length = s; break; }
  }
  let gradient = design;
  let steepened = false;
  if (length < 0) {
    if (limit < MIN_RAMP_METRES) {
      return result('abutment-only', 0, 0, H, false, 0, W / 2, Math.min(H, groundAtStart));
    }
    length = limit;
    gradient = Math.min(MAX_STEEPENED_GRADIENT, (H - groundAt(...at(limit))) / limit);
    steepened = true;
  } else if (length > 0) {
    // Land exactly on the ground at the foot, not up to a metre past it.
    const footGround = groundAt(...at(length));
    gradient = (H - footGround) / length;
  }
  if (length <= 0 || gradient <= 0) {
    return result('abutment-only', 0, 0, H, false, 0, W / 2, Math.min(H, groundAtStart));
  }
  const footHeight = H - gradient * length;
  const [mx, mz] = at(length / 2);
  pieces.push({
    id: deck.id, role: 'deck-slope', position: [mx, (H + footHeight) / 2, mz], rotationY: rampRot,
    scaleX: length / PIECE_LENGTH, scaleY: 1, scaleZ: deckScaleZ, shear: -gradient,
  });
  const base = baseOver(0, length);
  let extent = length;
  let halfWidth = W / 2 + 1;
  const kind: ApproachKind = kindWanted === 'viaduct' ? 'viaduct' : 'embankment';
  if (kind === 'viaduct') {
    // Half a spacing as `0.5 *`, not `/ 2`: the minifier may name the constant
    // `of`, and Vite's import scanner (es-module-lexer 1.7) reads `of/2;…/` in a
    // `for (let s = of/2; …)` head as a regex and fails the build (2026-12-22).
    for (let s = 0.5 * PIER_SPACING_METRES; s < length; s += PIER_SPACING_METRES) {
      const [px, pz] = at(s);
      const top = H - gradient * s - deck.slab;
      const g = groundAt(px, pz);
      if (top - g < 1) break;
      pieces.push({
        id: RAMP_PIER_MODEL, role: 'pier', position: [px, top, pz], rotationY: rampRot,
        scaleX: 1, scaleY: (top - g) / UNIT_HEIGHT, scaleZ: W / PIECE_LENGTH, shear: 0,
      });
    }
  } else {
    // One wedge from the abutment down to the base, under the deck piece.
    const top = H - EMBANKMENT_DROP_METRES;
    const wedge = Math.max(length, (top - base) / gradient);
    const [ex, ez] = at(wedge / 2);
    pieces.push({
      id: RAMP_EMBANKMENT_MODEL, role: 'embankment', position: [ex, top, ez], rotationY: rampRot,
      scaleX: wedge / PIECE_LENGTH, scaleY: Math.max(0.01, (top - base) / UNIT_HEIGHT),
      scaleZ: W / PIECE_LENGTH, shear: 0,
    });
    extent = Math.max(extent, wedge);
    halfWidth = EMBANKMENT_TOE_HALF * (W / PIECE_LENGTH) + 1;
  }
  extent = Math.max(extent, length + runOnAt(length, footHeight));
  return result(kind, length, gradient, footHeight, steepened, extent, halfWidth, base);

  // The flat run on past the foot, unless it would reach other water.
  function runOnAt(from: number, height: number): number {
    for (let s = from; s <= from + RUN_ON_METRES; s += 2) {
      if (onWater(...at(s))) return 0;
    }
    const [px, pz] = at(from + RUN_ON_METRES / 2);
    pieces.push({
      id: deck.id, role: 'deck-run-on', position: [px, height + 0.02, pz], rotationY: rampRot,
      scaleX: RUN_ON_METRES / PIECE_LENGTH, scaleY: 1, scaleZ: deckScaleZ, shear: 0,
    });
    return RUN_ON_METRES;
  }
};

/**
 * #1323 — the approach ramps for every span, two per span (one per bank),
 * fewer where a span has no profile. `spans` defaults to the kit's
 * generated span profiles.
 */
export const planBridgeRamps = (
  placed: readonly RampSpan[],
  world: RampWorld,
  spans: Readonly<Record<string, BridgeSpanProfile>> = BRIDGE_SPANS,
): RampPlan[] => {
  const out: RampPlan[] = [];
  for (const span of placed) {
    const profile = spans[span.id];
    if (!profile || !(span.scale > 0)) continue;
    const [ax, az] = spanAxisWorld(span, spans);
    const [d0, d1] = resolveDeckHeights(profile);
    const frame = world.nearest(span.position[0], span.position[2]);
    const tLen = Math.hypot(frame.tx, frame.tz) || 1;
    const tx = frame.tx / tLen;
    const tz = frame.tz / tLen;
    const px = -tz;
    const pz = tx;
    const carriage = span.carriage ?? carriageForModel(span.id);
    const width = RAMP_DECK_MODEL[carriage].width * Math.min(1.25, Math.max(1, span.scale));
    const groundAt = (x: number, z: number): number => {
      const lateral = (x - frame.cx) * px + (z - frame.cz) * pz;
      const halfWidth = lateral > 0 ? frame.rightHalfWidth : frame.leftHalfWidth;
      const shore = Math.abs(lateral) - halfWidth;
      if (shore <= 0 || shore > BANK_STRIP_METRES) return 0;
      return bankReliefAt(frame.relief, shore);
    };
    const ends: Array<{ along: number; sign: 1 | -1; deck: number }> = [
      { along: profile.start, sign: -1, deck: d0 },
      { along: profile.start + profile.length, sign: 1, deck: d1 },
    ];
    for (const e of ends) {
      const end: [number, number] = [
        span.position[0] + ax * e.along * span.scale,
        span.position[2] + az * e.along * span.scale,
      ];
      const outward: [number, number] = [ax * e.sign, az * e.sign];
      const lateral = (end[0] - frame.cx) * px + (end[1] - frame.cz) * pz;
      const side: 'left' | 'right' = lateral > 0 ? 'right' : 'left';
      out.push(planEnd({
        spanId: span.id,
        end,
        outward,
        deckHeight: e.deck * span.scale,
        side,
        carriage,
        width,
        approach: span.approaches?.find((a) => a.side === side),
        groundAt,
        onWater: world.onWater,
        tangent: [tx, tz],
      }));
    }
  }
  return out;
};

/** #1323 FR6 — the ground the ramps stand on, which other scenery keeps off. */
/**
 * `embankment-hedges` (docs/graphics-roadmap.md) — the kit embankment is one
 * green wedge stretched over up to 300 m, and from the water it read as a
 * plain slab. Real ones grow a hedgerow along their foot: shrubs on both
 * sides, about one plant every `HEDGE_SPACING_METRES` in hashed clumps
 * and gaps (an even row read as a fence of lollipops from afar), from
 * the toe (hiding its hard edge) up the lower slope. Where the foot is in
 * the water (an approach running along the bank) they climb the slope.
 */
export const HEDGE_MODEL = 'e09-alder-scrub';
/**
 * About one plant in four is a tree: scrub is ground detail, drawn only to
 * 250 m, and a hedgerow's standard trees carry it past that (to 400 m, then
 * as their far form). Mixed as a real hedgerow's are, mostly field maple and
 * oak with some birch: one species in a row read as a planted avenue. Each
 * with its scale range, the oak's smaller since its model is taller.
 */
const HEDGE_TREES: readonly { id: string; upTo: number; scale: readonly [number, number] }[] = [
  { id: 'e20-field-maple', upTo: 0.4, scale: [0.5, 0.9] },
  { id: 'e04-english-oak', upTo: 0.7, scale: [0.38, 0.68] },
  { id: 'e06-white-birch', upTo: 1, scale: [0.45, 0.85] },
];
export const HEDGE_TREE_MODELS: readonly string[] = HEDGE_TREES.map((t) => t.id);
const HEDGE_TREE_SHARE = 0.25;
export const HEDGE_SPACING_METRES = 8;
/** The embankment's authored half width at its crest (its 10 m top). */
const EMBANKMENT_CREST_HALF = 5;
/**
 * Where a shrub tries to grow, as a share of the slope up from the toe (plus
 * up to 0.2 of jitter): scrub along the foot and up the lower slope.
 */
const HEDGE_CLIMBS: readonly number[] = [0.0, 0.3, 0.55];
/**
 * A hedgerow grows in clumps, not as an even row: about one slot in five is
 * left empty and about three in ten grow a second plant a step along, so
 * the count (and the cost) stays near one plant a slot.
 */
const HEDGE_GAP_SHARE = 0.22;
const HEDGE_CLUMP_SHARE = 0.3;
/** How far along a clump's second plant stands from its first, in metres. */
const HEDGE_CLUMP_STEP: readonly [number, number] = [1.2, 2.4];

export interface HedgePlant {
  id: string;
  position: [number, number, number];
  rotationY: number;
  /** On top of the authored size. */
  scale: number;
}

const hedgeHash = (a: number, b: number): number => {
  const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

/**
 * `regional-hedgerows` — a hedgerow tree as `climate` grows it: one of the
 * region's swaps for it (`regionalTreeIds`), picked by `pick` in [0, 1).
 */
const regionalTree = (id: string, climate: TreeClimate | undefined, pick: number): string => {
  if (!climate) return id;
  const local = regionalTreeIds([id], climate);
  return local[Math.min(local.length - 1, Math.floor(pick * local.length))] ?? id;
};

export const embankmentHedges = (
  plans: readonly RampPlan[],
  onWater: (x: number, z: number) => boolean,
  climate?: TreeClimate,
): HedgePlant[] => {
  const out: HedgePlant[] = [];
  for (const plan of plans) {
    for (const piece of plan.pieces) {
      if (piece.role !== 'embankment') continue;
      const ux = Math.cos(piece.rotationY);
      const uz = -Math.sin(piece.rotationY);
      const length = PIECE_LENGTH * piece.scaleX;
      const toe = EMBANKMENT_TOE_HALF * piece.scaleZ;
      const ground = piece.position[1] - UNIT_HEIGHT * piece.scaleY;
      const crest = EMBANKMENT_CREST_HALF * piece.scaleZ;
      const count = Math.floor(length / HEDGE_SPACING_METRES);
      for (const side of [-1, 1]) {
        for (let i = 0; i < count; i += 1) {
          const seed = hedgeHash(piece.position[0] + i * 1.7, piece.position[2] + side * 3.1);
          const slot = hedgeHash(seed * 3.9, i - side);
          if (slot < HEDGE_GAP_SHARE) continue;
          const first = -length / 2 + (i + 0.5) * (length / count) + (seed - 0.5) * 0.4 * HEDGE_SPACING_METRES;
          const step = HEDGE_CLUMP_STEP[0] + (HEDGE_CLUMP_STEP[1] - HEDGE_CLUMP_STEP[0]) * hedgeHash(seed, i * 2.3);
          const clump = slot > 1 - HEDGE_CLUMP_SHARE ? [first, first + step] : [first];
          clump.forEach((along, k) => {
            if (Math.abs(along) > length / 2) return;
            const s = k === 0 ? seed : hedgeHash(seed * 5.1, i + 0.5);
            // From just past the toe up the lower slope; where that is in the
            // water (an approach running along the bank), further up. The
            // wedge falls from the bridge end (`along` -length / 2) to its
            // foot, where it ends in a point: each batter is one plane, so
            // the toe closes in to the crest and the slope's height shrinks
            // with `down`. A plant placed by the bridge end's section hung
            // metres above the slope down the ramp.
            const down = Math.min(1, Math.max(0, along / length + 0.5));
            const toeHere = toe - down * (toe - crest);
            let placed: [number, number, number] | null = null;
            for (const climb of HEDGE_CLIMBS) {
              const up = climb + 0.2 * hedgeHash(s, i);
              const across = side * (toeHere - up * (toeHere - crest));
              const x = piece.position[0] + ux * along - uz * across;
              const z = piece.position[2] + uz * along + ux * across;
              if (onWater(x, z)) continue;
              placed = [x, ground + up * (1 - down) * (piece.position[1] - ground), z];
              break;
            }
            if (!placed) return;
            const size = hedgeHash(i, s);
            const tree = hedgeHash(s * 7.3, i + side) < HEDGE_TREE_SHARE
              ? HEDGE_TREES.find((t) => hedgeHash(s * 2.9, i - side) < t.upTo)
              : undefined;
            out.push({
              id: tree ? regionalTree(tree.id, climate, hedgeHash(s * 4.7, i + 2 * side)) : HEDGE_MODEL,
              position: placed,
              rotationY: s * 2 * Math.PI,
              scale: tree ? tree.scale[0] + (tree.scale[1] - tree.scale[0]) * size : 0.6 + 0.6 * size,
            });
          });
        }
      }
    }
  }
  return out;
};

/**
 * `embankment-scrub` (docs/graphics-roadmap.md) — the hedgerow keeps to the
 * foot and the lower slope, so by the bridge, where the wedge stands tallest,
 * its upper slope stayed one plain green face: from the water it read as a
 * wall either side of the abutments (chase-bridge-dusk, phone-chase-low).
 * Bridge-end batters are scrubbed over to the top. This grows two rows of
 * scrub, on the mid slope and the upper slope up to the crest's road (the
 * hedgerow keeps to the toe unless its foot is wet), over the half of each
 * wedge by the bridge; a birch now and then.
 */
export const SCRUB_MODELS: readonly string[] = [HEDGE_MODEL, 'e06-white-birch'];
// 8 m, the plants a third larger (was 5 m): the ~300 plants by a far bridge
// were 240k triangles of LOD1 for a band of texture (docs/graphics-roadmap.md, es).
export const SCRUB_SPACING_METRES = 8;
/** How much larger each plant stands at the wider spacing, so the slope stays covered. */
export const SCRUB_GROW = 1.3;
/** Where each row grows, as a share of the slope up from the toe, plus up to SCRUB_JITTER. */
const SCRUB_ROWS: readonly number[] = [0.3, 0.62];
const SCRUB_JITTER = 0.3;
/** Kept this far off the crest's edge (the road's verge). */
const SCRUB_CREST_CLEAR_M = 0.6;
const SCRUB_GAP_SHARE = 0.2;
const SCRUB_TREE_SHARE = 0.15;

export const embankmentScrub = (
  plans: readonly RampPlan[],
  onWater: (x: number, z: number) => boolean,
  climate?: TreeClimate,
): HedgePlant[] => {
  const out: HedgePlant[] = [];
  for (const plan of plans) {
    for (const piece of plan.pieces) {
      if (piece.role !== 'embankment') continue;
      const ux = Math.cos(piece.rotationY);
      const uz = -Math.sin(piece.rotationY);
      const length = PIECE_LENGTH * piece.scaleX;
      const toe = EMBANKMENT_TOE_HALF * piece.scaleZ;
      const top = piece.position[1];
      const ground = top - UNIT_HEIGHT * piece.scaleY;
      const crest = EMBANKMENT_CREST_HALF * piece.scaleZ;
      // The half by the bridge: `along` from -length / 2 (the bridge end) to 0.
      const half = length / 2;
      const count = Math.floor(half / SCRUB_SPACING_METRES);
      for (const side of [-1, 1]) {
        for (const [row, climb] of SCRUB_ROWS.entries()) for (let i = 0; i < count; i += 1) {
          const s = hedgeHash(piece.position[0] * 0.37 + i * 2.9 + row * 13.1, piece.position[2] * 0.53 + side * 7.7);
          if (hedgeHash(s * 4.3, i + side) < SCRUB_GAP_SHARE) continue;
          const along = Math.min(0, Math.max(-half, -half + (i + 0.5) * (half / count) + (s - 0.5) * 0.6 * SCRUB_SPACING_METRES));
          const down = along / length + 0.5;
          const toeHere = toe - down * (toe - crest);
          const up = climb + SCRUB_JITTER * hedgeHash(s, i * 1.3);
          const off = Math.max(SCRUB_CREST_CLEAR_M, (1 - up) * (toeHere - crest));
          const across = side * (crest + off);
          const x = piece.position[0] + ux * along - uz * across;
          const z = piece.position[2] + uz * along + ux * across;
          if (onWater(x, z)) continue;
          // Each batter is one plane through the crest at the bridge end, its
          // toe there and the wedge's foot (see embankmentHedges).
          const t = Math.min(1, Math.max(0, 1 - down - off / (toe - crest)));
          const size = hedgeHash(i, s);
          const birch = hedgeHash(s * 6.1, i - side) < SCRUB_TREE_SHARE;
          out.push({
            id: birch ? regionalTree(SCRUB_MODELS[1]!, climate, hedgeHash(s * 4.7, i + 2 * side)) : SCRUB_MODELS[0]!,
            position: [x, ground + t * (top - ground), z],
            rotationY: s * 2 * Math.PI,
            scale: SCRUB_GROW * (birch ? 0.45 + 0.4 * size : 0.9 + 0.5 * size),
          });
        }
      }
    }
  }
  return out;
};

export const rampFootprint = (plans: readonly RampPlan[]) => ({
  contains: (x: number, z: number, margin = 0): boolean => {
    for (const { footprint: f } of plans) {
      const dx = x - f.cx;
      const dz = z - f.cz;
      const along = dx * f.ux + dz * f.uz;
      const across = -dx * f.uz + dz * f.ux;
      if (Math.abs(along) <= f.halfLength + margin && Math.abs(across) <= f.halfWidth + margin) return true;
    }
    return false;
  },
});
