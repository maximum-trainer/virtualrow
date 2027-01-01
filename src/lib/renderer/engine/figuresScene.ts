/**
 * #1146 FR3 / FR7 — the engine side of the people on the bank.
 *
 * Holds the route's figures (`scenery/towpathFigures.ts`), steps them each
 * frame, poses the ones near the boat (`scenery/figurePose.ts`) and turns
 * each into instance matrices for its rigid parts: a torso, a head, two
 * arms, two thighs and two shins (maintainer's multi-part rigid limbs, 12-11),
 * plus a bicycle or a carried scull. `rideScene.ts` registers every part's
 * kit GLB on the scenery-mesh pass as a dynamic mesh.
 *
 * #1324 adds riders: figures that stand in something that moves (the coach
 * in the coach launch). A rider's root matrix comes from its vehicle each
 * frame, it is drawn at every tier, and it never counts against the towpath
 * cap, so a full bank of walkers can never push the coach out of the launch.
 *
 * Kit frame: +X forward, +Y up, Z lateral, each part's origin at its joint
 * (see the `w03`..`w13` notes in `scripts/scenery_kit/tier_w.py`).
 */
import { isPerformanceMode, type PerformanceMode } from '../../domain/performanceTier';
import type { RouteCurve, CurvePoint } from '../math/curve';
import { mat4, type Mat4 } from '../math/mat4';
import { vec3 } from '../math/vec3';
import { figurePose, type FigurePose } from '../../scenery/figurePose';
import {
  GAIT_OF,
  planTowpathFigures,
  stepTowpathFigures,
  type BankSide,
  type FigureKind,
  type TowpathFigure,
  type TowpathLookup,
} from '../../scenery/towpathFigures';
import { KIT_MM_TO_M, routeFrameMatrix } from './wildlifeScene';

export const FIGURE_KIT_IDS = {
  torsoWalker: 'w03-figure-torso-walker',
  torsoRower: 'w04-figure-torso-rower',
  torsoCyclist: 'w05-figure-torso-cyclist',
  head: 'w06-figure-head',
  arm: 'w07-figure-arm',
  thigh: 'w08-figure-thigh',
  shin: 'w09-figure-shin',
  bicycle: 'w10-bicycle',
  scull: 'w11-scull-carried',
  torsoCoach: 'w12-figure-torso-coach',
  megaphone: 'w13-megaphone',
} as const;

export type FigureKitId = (typeof FIGURE_KIT_IDS)[keyof typeof FIGURE_KIT_IDS];

/** Every kind of figure drawn: the towpath and venue kinds, and the coach in the launch (#1324). */
export type DrawnFigureKind = FigureKind | 'coach';

/** Which torso each kind wears: walkers in jackets, runners and crews in rowing kit, cyclists in hi-vis, the coach in a club jacket. */
const TORSO_OF: Readonly<Record<DrawnFigureKind, FigureKitId>> = {
  walker: FIGURE_KIT_IDS.torsoWalker,
  runner: FIGURE_KIT_IDS.torsoRower,
  cyclist: FIGURE_KIT_IDS.torsoCyclist,
  carrier: FIGURE_KIT_IDS.torsoRower,
  stander: FIGURE_KIT_IDS.torsoWalker,
  coach: FIGURE_KIT_IDS.torsoCoach,
};

/** The parts the coach is made of: these load on every route, towpath or not (#1324). */
export const COACH_FIGURE_KIT_IDS: readonly FigureKitId[] = [
  FIGURE_KIT_IDS.torsoCoach,
  FIGURE_KIT_IDS.head,
  FIGURE_KIT_IDS.arm,
  FIGURE_KIT_IDS.thigh,
  FIGURE_KIT_IDS.shin,
  FIGURE_KIT_IDS.megaphone,
];

/** Skeleton, metres (from the kit). */
export const LEG_M = 0.88;
const THIGH_M = 0.45;
const NECK_M = 0.58;
const SHOULDER_Y = 0.51;
const SHOULDER_Z = 0.21;
const HIP_Z = 0.095;
/** The saddle top on the bike, from its origin on the ground under the cranks. */
const SADDLE: readonly [number, number] = [-0.2, 0.88];
/** The carried scull's deck, above the hips, where the raised hands hold it. */
const SCULL_LIFT_M = 1.18;
/** The hand, from the shoulder down the arm (w07: hand centre at z=-620 mm). */
export const ARM_HAND_M = 0.62;

/** Figures drawn this far ahead of the boat, and behind (metres along the course). */
export const FIGURE_DRAW_AHEAD_M = 160;
export const FIGURE_DRAW_BEHIND_M = 60;

/** Figures drawn at once, by tier: none below medium (FR3). */
export const FIGURE_CAP_BY_TIER: Readonly<Record<PerformanceMode, number>> = {
  basic: 0,
  low: 0,
  medium: 12,
  high: 24,
  'extra-high': 32,
  ultra: 32,
};
/** The start venue's people (FR7) drawn at once, at any tier. */
export const VENUE_MAX_DRAWN = 8;
/** The most figures any tier draws; every part's instance buffer is sized from it. */
export const FIGURE_MAX_DRAWN = 32;
/** Riders drawn at once (the coach in the launch, #1324), on top of FIGURE_MAX_DRAWN. */
export const FIGURE_MAX_RIDERS = 1;

/** The instance cap each kit's dynamic mesh needs. */
export const figureMeshCapacity = (id: FigureKitId): number => {
  if (id === FIGURE_KIT_IDS.torsoCoach || id === FIGURE_KIT_IDS.megaphone) return FIGURE_MAX_RIDERS;
  const bodies = FIGURE_MAX_DRAWN + FIGURE_MAX_RIDERS;
  return id === FIGURE_KIT_IDS.arm || id === FIGURE_KIT_IDS.thigh || id === FIGURE_KIT_IDS.shin ? bodies * 2 : bodies;
};

/** A figure standing in a moving vehicle: its root (feet, metres, world) and its pose this frame. */
export interface FigureRider {
  root: Mat4;
  kind: 'coach';
  pose: FigurePose;
}

/**
 * Where on the bank a towpath figure stands: signed lateral (placeBoat's + side)
 * and ground height, or null where there is no dry land to stand on (the
 * drawn water covers the path and the bank beyond it).
 */
export type BankPlacement = (s: number, side: BankSide, offsetMeters: number) => { d: number; y: number } | null;

export interface FiguresTelemetry {
  /** Figures on the route (towpaths and venue). */
  total: number;
  /** Figures drawn this frame. */
  drawn: number;
  /** Instances drawn this frame, every part counted. */
  parts: number;
  /** Drawn figures, nearest the boat first: kind, course metres, lateral, gait phase. */
  near: { kind: FigureKind; s: number; d: number; phase: number; gapM: number }[];
}

export interface FiguresScene {
  readonly figures: TowpathFigure[];
  /**
   * Step every figure `dt` seconds and return this frame's instances per kit
   * id, with this frame's riders (#1324) drawn after the bank's people.
   */
  update(boatS: number, dt: number, riders?: readonly FigureRider[]): ReadonlyMap<FigureKitId, Mat4[]>;
  /** Adds figures (the start venue's crews, #1146 FR7). */
  add(extra: readonly TowpathFigure[]): void;
  readonly telemetry: FiguresTelemetry;
}

/** out = parent · T(tx, ty, tz) · Rz(angle): a child joint, pitched about the lateral axis. */
export const jointChild = (out: Mat4, parent: Mat4, tx: number, ty: number, tz: number, angle: number): Mat4 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const p = parent;
  const ox = (p[0] ?? 0) * tx + (p[4] ?? 0) * ty + (p[8] ?? 0) * tz + (p[12] ?? 0);
  const oy = (p[1] ?? 0) * tx + (p[5] ?? 0) * ty + (p[9] ?? 0) * tz + (p[13] ?? 0);
  const oz = (p[2] ?? 0) * tx + (p[6] ?? 0) * ty + (p[10] ?? 0) * tz + (p[14] ?? 0);
  const x0 = p[0] ?? 0, x1 = p[1] ?? 0, x2 = p[2] ?? 0;
  const y0 = p[4] ?? 0, y1 = p[5] ?? 0, y2 = p[6] ?? 0;
  out[0] = x0 * c + y0 * s; out[1] = x1 * c + y1 * s; out[2] = x2 * c + y2 * s; out[3] = 0;
  out[4] = -x0 * s + y0 * c; out[5] = -x1 * s + y1 * c; out[6] = -x2 * s + y2 * c; out[7] = 0;
  out[8] = p[8] ?? 0; out[9] = p[9] ?? 0; out[10] = p[10] ?? 0; out[11] = 0;
  out[12] = ox; out[13] = oy; out[14] = oz; out[15] = 1;
  return out;
};

/**
 * out = parent · T(tx, ty, tz) · Ry(yaw): a body turned about the vertical.
 * + yaw turns its forward (+X) toward +Z, as routeFrameMatrix's heading does.
 */
export const yawChild = (out: Mat4, parent: Mat4, tx: number, ty: number, tz: number, yaw: number): Mat4 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const p = parent;
  const ox = (p[0] ?? 0) * tx + (p[4] ?? 0) * ty + (p[8] ?? 0) * tz + (p[12] ?? 0);
  const oy = (p[1] ?? 0) * tx + (p[5] ?? 0) * ty + (p[9] ?? 0) * tz + (p[13] ?? 0);
  const oz = (p[2] ?? 0) * tx + (p[6] ?? 0) * ty + (p[10] ?? 0) * tz + (p[14] ?? 0);
  const x0 = p[0] ?? 0, x1 = p[1] ?? 0, x2 = p[2] ?? 0;
  const z0 = p[8] ?? 0, z1 = p[9] ?? 0, z2 = p[10] ?? 0;
  out[0] = x0 * c + z0 * s; out[1] = x1 * c + z1 * s; out[2] = x2 * c + z2 * s; out[3] = 0;
  out[4] = p[4] ?? 0; out[5] = p[5] ?? 0; out[6] = p[6] ?? 0; out[7] = 0;
  out[8] = -x0 * s + z0 * c; out[9] = -x1 * s + z1 * c; out[10] = -x2 * s + z2 * c; out[11] = 0;
  out[12] = ox; out[13] = oy; out[14] = oz; out[15] = 1;
  return out;
};

export class FigurePartPool {
  private readonly mats: Mat4[] = [];
  readonly lists = new Map<FigureKitId, Mat4[]>();
  private used = 0;
  constructor() {
    for (const id of Object.values(FIGURE_KIT_IDS)) this.lists.set(id, []);
  }
  reset(): void {
    this.used = 0;
    for (const l of this.lists.values()) l.length = 0;
  }
  /** A scratch matrix for this frame. */
  take(): Mat4 {
    let m = this.mats[this.used];
    if (!m) {
      m = mat4();
      this.mats.push(m);
    }
    this.used += 1;
    return m;
  }
  /** Draws kit `id` at joint frame `m` (metres): a copy scaled from the kit's millimetres. */
  emit(id: FigureKitId, m: Mat4): void {
    const list = this.lists.get(id);
    if (!list || list.length >= figureMeshCapacity(id)) return;
    const out = this.take();
    for (let i = 0; i < 16; i++) out[i] = (m[i] ?? 0) * (i < 12 && i % 4 !== 3 ? KIT_MM_TO_M : 1);
    list.push(out);
  }
  get parts(): number {
    let n = 0;
    for (const l of this.lists.values()) n += l.length;
    return n;
  }
}

/** Emits one posed figure's parts, from its root matrix on the ground. */
export const emitFigure = (pool: FigurePartPool, root: Mat4, kind: DrawnFigureKind, pose: FigurePose): void => {
  const cycling = kind === 'cyclist';
  if (cycling) pool.emit(FIGURE_KIT_IDS.bicycle, root);
  const pelvis = jointChild(pool.take(), root, cycling ? SADDLE[0] : 0, (cycling ? SADDLE[1] : LEG_M) + pose.bob, 0, 0);
  const torso = jointChild(pool.take(), pelvis, 0, 0, 0, -pose.lean);
  pool.emit(TORSO_OF[kind], torso);
  pool.emit(FIGURE_KIT_IDS.head, jointChild(pool.take(), torso, 0, NECK_M, 0, pose.lean * 0.6));
  const armL = jointChild(pool.take(), torso, 0, SHOULDER_Y, SHOULDER_Z, pose.shoulderL);
  pool.emit(FIGURE_KIT_IDS.arm, armL);
  // The coach's megaphone in the hand, its bell kept level and pointing the
  // way the coach faces (the arm's and the torso's pitch both undone).
  if (kind === 'coach') {
    pool.emit(FIGURE_KIT_IDS.megaphone, jointChild(pool.take(), armL, 0, -ARM_HAND_M, 0, pose.lean - pose.shoulderL));
  }
  pool.emit(FIGURE_KIT_IDS.arm, jointChild(pool.take(), torso, 0, SHOULDER_Y, -SHOULDER_Z, pose.shoulderR));
  const thighL = jointChild(pool.take(), pelvis, 0, 0, HIP_Z, pose.hipL);
  const thighR = jointChild(pool.take(), pelvis, 0, 0, -HIP_Z, pose.hipR);
  pool.emit(FIGURE_KIT_IDS.thigh, thighL);
  pool.emit(FIGURE_KIT_IDS.thigh, thighR);
  pool.emit(FIGURE_KIT_IDS.shin, jointChild(pool.take(), thighL, 0, -THIGH_M, 0, -pose.kneeL));
  pool.emit(FIGURE_KIT_IDS.shin, jointChild(pool.take(), thighR, 0, -THIGH_M, 0, -pose.kneeR));
  if (kind === 'carrier') pool.emit(FIGURE_KIT_IDS.scull, jointChild(pool.take(), pelvis, 0, SCULL_LIFT_M, 0, 0));
};

export interface FiguresSceneOptions {
  curve: RouteCurve;
  totalMetres: number;
  routeKey: string;
  /** The towpath at course metres, per bank (null: none). Omitted → no towpath figures. */
  towpathAt?: TowpathLookup | undefined;
  /** Puts a towpath figure on the bank. */
  placeOnBank: BankPlacement;
  /** The render tier: below medium nothing is drawn (FR3). */
  tier: string;
}

export const createFiguresScene = (opts: FiguresSceneOptions): FiguresScene => {
  const { curve, totalMetres, towpathAt, placeOnBank } = opts;
  // A path with no dry land to stand on is no path: nobody is planned on it,
  // and a walker turns back where it goes under the drawn water.
  const lookup: TowpathLookup = towpathAt
    ? (s, side) => {
      const path = towpathAt(s, side);
      return path && placeOnBank(s, side, path.offsetMeters) ? path : null;
    }
    : () => null;
  const cap = Math.min(FIGURE_MAX_DRAWN, isPerformanceMode(opts.tier) ? FIGURE_CAP_BY_TIER[opts.tier] : 0);
  const figures = cap > 0 && towpathAt ? planTowpathFigures(totalMetres, opts.routeKey, lookup) : [];
  const scratch: CurvePoint = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const pool = new FigurePartPool();
  const pose = figurePose('stand', 0);
  const telemetry: FiguresTelemetry = { total: figures.length, drawn: 0, parts: 0, near: [] };
  const drawable: TowpathFigure[] = [];
  const towpath: TowpathFigure[] = [];
  return {
    figures,
    telemetry,
    add(extra) {
      figures.push(...extra);
      telemetry.total = figures.length;
    },
    update(boatS, dt, riders) {
      stepTowpathFigures(figures, dt, totalMetres, lookup);
      pool.reset();
      telemetry.near.length = 0;
      drawable.length = 0;
      // The start venue's people (FR7, anchored) are drawn at every tier;
      // the towpath figures (FR3) at medium and above, under the tier's cap.
      let venue = 0;
      for (const f of figures) {
        const gap = f.s - boatS;
        if (gap > FIGURE_DRAW_AHEAD_M || gap < -FIGURE_DRAW_BEHIND_M) continue;
        if (f.anchor) {
          if (venue < VENUE_MAX_DRAWN) {
            drawable.push(f);
            venue += 1;
          }
        } else if (cap > 0) towpath.push(f);
      }
      // Nearest first, so the cap drops the far ones.
      towpath.sort((a, b) => Math.abs(a.s - boatS) - Math.abs(b.s - boatS));
      for (let i = 0; i < towpath.length && i < cap && drawable.length < FIGURE_MAX_DRAWN; i++) drawable.push(towpath[i]!);
      towpath.length = 0;
      for (const f of drawable) {
        let d: number;
        let y: number;
        if (f.anchor) {
          d = f.anchor.d;
          y = f.anchor.y;
        } else {
          const path = lookup(f.s, f.side);
          const placed = path ? placeOnBank(f.s, f.side, path.offsetMeters + f.lane) : null;
          if (!placed) continue;
          d = placed.d;
          y = placed.y;
        }
        const root = routeFrameMatrix(pool.take(), curve, totalMetres, f.s, d, f.direction === 1 ? 0 : Math.PI, y, scratch, 1);
        emitFigure(pool, root, f.kind, figurePose(GAIT_OF[f.kind], f.phase, pose));
        telemetry.near.push({ kind: f.kind, s: f.s, d, phase: f.phase, gapM: Math.hypot(f.s - boatS, d) });
      }
      // #1324 — riders, at every tier, outside the towpath cap.
      if (riders) {
        for (let i = 0; i < riders.length && i < FIGURE_MAX_RIDERS; i++) {
          const r = riders[i]!;
          emitFigure(pool, r.root, r.kind, r.pose);
        }
      }
      telemetry.drawn = telemetry.near.length;
      telemetry.parts = pool.parts;
      return pool.lists;
    },
  };
};
