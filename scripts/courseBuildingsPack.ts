// `seen-buildings` — the buildings file of a course, held to its budget.
// The bake writes it; the app only reads it (src/lib/adapters/courseBuildings.ts).
import type { BuiltFootprint } from '../src/lib/types/landscape';
import {
  CORNER_STEP_M,
  COURSE_BUILDINGS_SCHEMA_VERSION,
  FACT_KEYS,
  HEIGHT_STEP_M,
  SHORE_BEARING_STEP_DEG,
  type CourseBuildingsFile,
  type CourseBuildingsHead,
  type CourseBuildingStretches,
} from '../src/lib/types/courseBuildings';
import { gzBytes, serializeBundleFile } from './landscapeBundlePack';
import { STRETCH_M } from './seenStretchRuns';

/** Buildings are listed along strips this deep, so each corner is a small step from the last. */
const STRIP_M = 120;

const alongStrips = (a: BuiltFootprint, b: BuiltFootprint): number => {
  const [ax, az] = a.points[0]!;
  const [bx, bz] = b.points[0]!;
  return Math.floor(az / STRIP_M) - Math.floor(bz / STRIP_M) || ax - bx;
};

const packCorners = (footprints: readonly BuiltFootprint[]): number[] => {
  const xy: number[] = [];
  let [lastX, lastZ] = [0, 0];
  for (const [px, pz] of footprints.flatMap((f) => f.points)) {
    const [x, z] = [Math.round(px / CORNER_STEP_M), Math.round(pz / CORNER_STEP_M)];
    xy.push(x - lastX, z - lastZ);
    [lastX, lastZ] = [x, z];
  }
  return xy;
};

const packFacts = (footprints: readonly BuiltFootprint[]): CourseBuildingsFile['facts'] =>
  Object.fromEntries(
    FACT_KEYS.flatMap((key) => {
      const having = footprints.flatMap((f, i) => (f[key] === undefined ? [] : [[i, f[key]] as const]));
      return having.length === 0 ? [] : [[key, [having.map(([i]) => i), having.map(([, value]) => value)]]];
    }),
  );

const packHeight = ({ heightM, heightGuessed }: BuiltFootprint): number => {
  const steps = Math.round((heightM ?? 0) / HEIGHT_STEP_M);
  return heightGuessed && steps > 0 ? -steps : steps;
};

const packStretches = (listed: readonly BuiltFootprint[], courseM: number | undefined, stretchM: number): { stretches?: CourseBuildingStretches } => {
  if (courseM === undefined || !listed.some((f) => f.seenStretches)) return {};
  const first: number[] = [];
  const length: number[] = [];
  const runs = listed.map(({ seenStretches = [] }) => {
    let end = 0;
    for (const [from, count] of seenStretches) {
      first.push(from - end);
      length.push(count);
      end = from + count;
    }
    return seenStretches.length;
  });
  return { stretches: { stretchM, courseM, runs, first, length } };
};

/**
 * `buildings` (scene metres from `head.origin`) as the file keeps them; one
 * without corners is left out. Their stretches are `stretchM` long.
 */
export const packCourseBuildings = (
  buildings: readonly BuiltFootprint[],
  { courseM, ...head }: CourseBuildingsHead,
  stretchM: number = STRETCH_M,
): CourseBuildingsFile => {
  const listed = buildings.filter((f) => f.points.length > 0).sort(alongStrips);
  const kinds = [...new Set(listed.map((f) => f.kind))].sort();
  const at = new Map(kinds.map((kind, i) => [kind, i]));
  return {
    schemaVersion: COURSE_BUILDINGS_SCHEMA_VERSION,
    ...head,
    kinds,
    kind: listed.map((f) => at.get(f.kind) ?? 0),
    height: listed.map(packHeight),
    seen: listed.map((f) => f.seenDeg2 ?? 0),
    shore: listed.map((f) => f.shoreM ?? -1),
    shoreBearing: listed.map((f) => Math.round((f.shoreBearing ?? 0) / SHORE_BEARING_STEP_DEG)),
    corners: listed.map((f) => f.points.length),
    xy: packCorners(listed),
    facts: packFacts(listed),
    ...packStretches(listed, courseM, stretchM),
  };
};


/** The most one course's buildings file may take on the wire, gzipped. Hamburg's 7,005 buildings take 153 kB. */
export const COURSE_BUILDINGS_BUDGET_GZ_BYTES = 200 * 1024;

/** The file with as many of `buildings` as the budget holds, the least visible left out first. */
export const courseBuildingsWithin = (
  buildings: readonly BuiltFootprint[],
  head: CourseBuildingsHead,
  budget: number = COURSE_BUILDINGS_BUDGET_GZ_BYTES,
): { file: CourseBuildingsFile; trimmed: number } => {
  const ranked = [...buildings].sort((a, b) => (b.seenDeg2 ?? 0) - (a.seenDeg2 ?? 0));
  const fits = (count: number): boolean => gzBytes(serializeBundleFile(packCourseBuildings(ranked.slice(0, count), head))) <= budget;
  let most = ranked.length;
  if (!fits(most)) {
    let least = 0;
    while (most - least > 1) {
      const half = (least + most) >> 1;
      if (fits(half)) least = half;
      else most = half;
    }
    most = least;
  }
  return { file: packCourseBuildings(ranked.slice(0, most), head), trimmed: ranked.length - most };
};
