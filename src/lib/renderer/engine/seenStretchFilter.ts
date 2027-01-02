/**
 * `seen-stretches` — draw a building of the course's buildings file only
 * while the boat is on a stretch of the course it is seen from, or the
 * stretch next to one (`scenery/seenStretches.ts`).
 *
 * The drawn set changes only when the boat enters another stretch, every
 * 100 m of course: 20-40 s at rowing speed. Then each model with a building
 * that comes or goes is named once, and the streaming uploads its instances
 * again (`assetStreaming.ts`), the cells rebuilt as for any other change. No
 * per-frame test, no shader change. A building comes in at least a stretch
 * before the first place the bake found it seen from, so none pops in view.
 */
import type { Mat4 } from '../math/mat4';
import type { SceneryInstance } from '../passes/sceneryMesh';
import { seenAtStretch, stretchAt, type StretchCourse, type StretchRun } from '../../scenery/seenStretches';

export interface SeenStretchFilter {
  /** `instances` of model `id` without those not seen from the boat's stretch; all of them until the boat is placed. */
  filter(id: string, instances: readonly SceneryInstance[]): SceneryInstance[];
  /** The boat is at `progress` (0 start, 1 finish): the models whose drawn instances changed. */
  step(progress: number, loop: boolean): readonly string[];
}

const NONE: readonly string[] = [];

const matrixOf = (instance: SceneryInstance): Mat4 => ('model' in instance ? instance.model : instance);

/**
 * The filter for the instances in `instanceMats` (model id to its matrices)
 * that `runsOf` gives runs of stretches; every other instance is always drawn.
 */
export const createSeenStretchFilter = (
  course: StretchCourse,
  runsOf: ReadonlyMap<Mat4, readonly StretchRun[]>,
  instanceMats: ReadonlyMap<string, readonly Mat4[]>,
): SeenStretchFilter => {
  // Only the models with a building that has runs are ever asked.
  const runsById = new Map<string, Array<readonly StretchRun[]>>();
  for (const [id, mats] of instanceMats) {
    const runs = mats.flatMap((m) => runsOf.get(m) ?? []);
    if (runs.length > 0) runsById.set(id, mats.map((m) => runsOf.get(m) ?? []));
  }
  let at: { stretch: number; loop: boolean } | null = null;
  const shown = (runs: readonly StretchRun[], where: { stretch: number; loop: boolean } | null): boolean =>
    where === null || seenAtStretch(runs, where.stretch, course, where.loop);

  return {
    filter(id, instances) {
      const where = at;
      if (where === null || !runsById.has(id)) return [...instances];
      return instances.filter((instance) => shown(runsOf.get(matrixOf(instance)) ?? [], where));
    },
    step(progress, loop) {
      const next = { stretch: stretchAt(progress, course), loop };
      const before = at;
      if (before && before.stretch === next.stretch && before.loop === next.loop) return NONE;
      at = next;
      const changed: string[] = [];
      for (const [id, runs] of runsById) {
        if (runs.some((r) => shown(r, before) !== shown(r, next))) changed.push(id);
      }
      return changed;
    },
  };
};
