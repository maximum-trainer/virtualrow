/**
 * `life-lod` — the bank's figures and the birds are placed every frame, so
 * they never reach the static cull grid that hands a kit model its LOD1
 * (`sceneryMesh`'s cell split) and drew their full model at any distance: a
 * figure is ~7,700 triangles in its parts (reports/gfx/tri5). Each frame
 * their instances split by ground distance from the boat, and the far ones
 * draw from the model's LOD1, registered beside it.
 */
import type { Mat4 } from '../math/mat4';
import { LOD1_NEAREST_METRES } from './sceneryLod';

/** Where a figure part or a bird takes its LOD1: where small kit models do (`lod-by-size`). */
export const LIFE_LOD1_METRES = LOD1_NEAREST_METRES;

/** The suffix of the id an LOD1 is registered under. */
export const LIFE_LOD1_SUFFIX = '.lod1';
/** The id an LOD1 is registered under, beside its model's. */
export const lifeLodId = (id: string): string => id + LIFE_LOD1_SUFFIX;

/**
 * Fills `near` and `far` (emptied first) with `mats` by their translation's
 * ground distance from (x, z): within `metres` near, past it far. Pure but
 * for the two lists, which the caller keeps from frame to frame.
 */
export const splitByDistance = (mats: readonly Mat4[], x: number, z: number, metres: number, near: Mat4[], far: Mat4[]): void => {
  near.length = 0;
  far.length = 0;
  const limit = metres * metres;
  for (const m of mats) {
    const dx = (m[12] ?? 0) - x;
    const dz = (m[14] ?? 0) - z;
    if (dx * dx + dz * dz > limit) far.push(m);
    else near.push(m);
  }
};
