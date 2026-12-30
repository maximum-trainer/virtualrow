/**
 * The ground's made surfaces as oriented boxes: terraces, drives, paths,
 * lanes, car parks and trodden trails (`groundPlan.ts` lays them out,
 * `renderer/plan/groundPatchGrid.ts` packs them for the bank shader).
 *
 * A box has an axis from `a` to `b` and a half width across it. Everything is
 * painted into the ground the bank pass already draws, so a path costs no
 * triangles and never fights the grass for depth. Pure, scene metres (x, z).
 */

import type { LaidSurface } from './streetStyles';

/** Painted in this order, each over the ones before it. */
export const PATCH_KINDS = ['bed', 'trail', 'gravel', 'paving', 'path', 'walk', 'asphalt', 'lot', 'road'] as const;
/** `walk` is the pavement a street's own box is painted over, this wide on each side, metres. */
export const WALK_M = 1.7;
export type PatchKind = (typeof PATCH_KINDS)[number];

export interface GroundPatch {
  readonly kind: PatchKind;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly half: number;
  /** What it is laid in; its kind's own look when omitted. */
  readonly surface?: LaidSurface;
}

export type Point = readonly [number, number];

/** A box by its centre, axis angle (the axis is (cos yaw, sin yaw) in x, z) and half sizes. */
export interface Box {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly halfAlong: number;
  readonly halfAcross: number;
}

/** Signed metres from (x, z) to the box's edge: negative inside. */
export const boxDistance = (box: Box, x: number, z: number): number => {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const dx = x - box.x;
  const dz = z - box.z;
  const u = Math.abs(dx * c + dz * s) - box.halfAlong;
  const v = Math.abs(-dx * s + dz * c) - box.halfAcross;
  return Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(Math.max(u, v), 0);
};

export const patchBox = (p: GroundPatch): Box => ({
  x: (p.ax + p.bx) / 2,
  z: (p.az + p.bz) / 2,
  yaw: Math.atan2(p.bz - p.az, p.bx - p.ax),
  halfAlong: Math.hypot(p.bx - p.ax, p.bz - p.az) / 2,
  halfAcross: p.half,
});

export const boxPatch = (kind: PatchKind, box: Box): GroundPatch => {
  const dx = Math.cos(box.yaw) * box.halfAlong;
  const dz = Math.sin(box.yaw) * box.halfAlong;
  return { kind, ax: box.x - dx, az: box.z - dz, bx: box.x + dx, bz: box.z + dz, half: box.halfAcross };
};

/**
 * A line of ground `half` wide each side. Each piece runs on past its ends by
 * its half width, so two that meet at an angle leave no notch between them.
 */
/** The patches laid in `surface`; as they were without one. */
export const surfaced = (patches: readonly GroundPatch[], surface: LaidSurface | undefined): readonly GroundPatch[] =>
  surface === undefined ? patches : patches.map((p) => ({ ...p, surface }));

export const linePatches = (kind: PatchKind, points: readonly Point[], half: number): GroundPatch[] =>
  points.flatMap(([bx, bz], i): GroundPatch[] => {
    const from = points[i - 1];
    if (!from) return [];
    const [ax, az] = from;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) return [];
    const ex = ((bx - ax) / len) * half * 0.8;
    const ez = ((bz - az) / len) * half * 0.8;
    return [{ kind, ax: ax - ex, az: az - ez, bx: bx + ex, bz: bz + ez, half }];
  });

/** Things filed by the square cells their box covers. */
export const boxIndex = <T>(cell = 24) => {
  const cells = new Map<string, { box: Box; item: T }[]>();
  return {
    add: (box: Box, item: T): void => {
      const reach = Math.hypot(box.halfAlong, box.halfAcross);
      const entry = { box, item };
      for (let i = Math.floor((box.x - reach) / cell); i <= Math.floor((box.x + reach) / cell); i += 1) {
        for (let j = Math.floor((box.z - reach) / cell); j <= Math.floor((box.z + reach) / cell); j += 1) {
          const list = cells.get(`${i},${j}`);
          if (list) list.push(entry);
          else cells.set(`${i},${j}`, [entry]);
        }
      }
    },
    /** The first thing whose box comes within `margin` metres of (x, z), or null. `margin` up to a cell. */
    hit: (x: number, z: number, margin: number, except?: T): T | null => {
      for (let i = Math.floor((x - margin) / cell); i <= Math.floor((x + margin) / cell); i += 1) {
        for (let j = Math.floor((z - margin) / cell); j <= Math.floor((z + margin) / cell); j += 1) {
          for (const { box, item } of cells.get(`${i},${j}`) ?? []) {
            if (item !== except && boxDistance(box, x, z) < margin) return item;
          }
        }
      }
      return null;
    },
  };
};
export type BoxIndex<T> = ReturnType<typeof boxIndex<T>>;
